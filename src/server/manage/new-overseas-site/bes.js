import {
  uploadRejectionErrorFromQuery,
  buildViewData as buildBesViewData
} from '../../accreditation/upload-bes-evidence/controller.js'
import {
  besUploadStatusPre,
  completeBesUpload,
  postBesUpload
} from '../../accreditation/manage-overseas-sites/bes-upload.js'
import {
  besUploadsOf,
  grantedBesUploads
} from '../../accreditation/manage-overseas-sites/view-model.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import {
  accreditationChangesService,
  conflictMessage
} from '../../common/helpers/accreditationChangesService.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { NEW_SITE_STEPS, newSiteStepUrl } from '../helpers/manage-urls.js'
import {
  load,
  renderCheckYourAnswers,
  stepHandler,
  stepUrl
} from './controller.js'

// A new approved ORS's BES evidence, uploaded as a registered ORS's add
// uploads it (the same page, checks and CDP route), to the new ORS's item. The step
// is only open while the site needs evidence.

const VIEW = 'accreditation/upload-bes-evidence/index'
const STEP = NEW_SITE_STEPS.besEvidence

const registrationKey = ({ context }) => [
  context.reExOrganisationId,
  context.registrationId,
  context.materialType
]

// A grant puts the files on the accreditation, so its files count towards
// the cap and the unique names, as a registered ORS's add does.
function filesContext(ctx) {
  const { added } = grantedBesUploads(null, ctx.item)
  const accreditationFiles = (
    ctx.context.application?.overseasSites?.sites ?? []
  ).flatMap(besUploadsOf)
  const draftFiles = (ctx.draft?.sites ?? []).flatMap(besUploadsOf)
  return {
    granted: added,
    filenames: [...accreditationFiles, ...draftFiles].map(
      (file) => file?.filename
    )
  }
}

const cyaUrl = (ctx) => stepUrl(ctx, NEW_SITE_STEPS.checkYourAnswers)

function render(h, ctx, payload, errors) {
  return h.view(VIEW, {
    ...buildBesViewData(ctx.t, null, ctx.item.siteName, payload, errors),
    ...ctx.links,
    // "Save and come back later" returns to check your answers.
    taskListLink: cyaUrl(ctx)
  })
}

const statusUrl = (ctx) => `${stepUrl(ctx, STEP)}/status`

export const besEvidenceGetController = stepHandler(STEP, (ctx, h) =>
  render(
    h,
    ctx,
    {},
    { fileError: uploadRejectionErrorFromQuery(ctx.request, ctx.t) }
  )
)

export const besEvidencePostController = stepHandler(STEP, (ctx, h) =>
  postBesUpload(ctx.request, h, ctx.t, {
    files: filesContext(ctx),
    render: (payload, errors) => render(h, ctx, payload, errors),
    statusUrl: statusUrl(ctx),
    doneUrl: cyaUrl(ctx),
    target: {
      initiateUrl: accreditationChangesService.newSiteBesEvidenceInitiateUrl(
        ...registrationKey(ctx),
        ctx.item.itemId
      ),
      s3Path: `accreditation-changes/bes-evidence/${ctx.context.registrationId}/${ctx.item.itemId}`,
      key: ctx.request.params.itemId
    }
  })
)

export const besEvidenceStatusPre = besUploadStatusPre(
  (params) => newSiteStepUrl(params, params.itemId, STEP),
  (params) => params.itemId
)

// The file is attached to the route's new ORS only, while it still needs
// evidence (see stepHandler).
export const besEvidenceStatusController = stepHandler(STEP, (ctx, h) =>
  completeBesUpload(ctx.request, h, ctx.t, {
    uploadUrl: stepUrl(ctx, STEP),
    attach: async (body) => {
      await accreditationChangesService.addNewSiteBesFile(
        ...registrationKey(ctx),
        ctx.item.itemId,
        body
      )
      return null
    },
    doneUrl: cyaUrl(ctx)
  })
)

const refusedOnCya = (h, ctx, text) =>
  renderCheckYourAnswers(ctx, h, [{ row: 'bes-evidence', text }])

// Removes one of the new ORS's BES files from check your answers, as the add-to-accreditation
// summary does. A file already gone needs nothing more; a refusal (the
// regulator may hold the draft) or any other failure stays on check your
// answers, against the BES row.
export const besEvidenceFileDeleteController = {
  async handler(request, h) {
    const { ctx, response } = await load(request, h)
    if (response) {
      return response
    }
    const { fileId } = request.params
    try {
      await accreditationChangesService.deleteNewSiteBesFile(
        ...registrationKey(ctx),
        ctx.item.itemId,
        fileId
      )
    } catch (err) {
      if (err.status === statusCodes.conflict) {
        return refusedOnCya(
          h,
          ctx,
          conflictMessage(err) ?? ctx.t('pages.manageOverseasSites.saveRefused')
        ).code(statusCodes.conflict)
      }
      if (err.status !== statusCodes.notFound) {
        logStructuredError(
          request.logger,
          err,
          { itemId: ctx.item.itemId, fileId },
          'Error deleting a new ORS BES evidence file'
        )
        return refusedOnCya(
          h,
          ctx,
          ctx.t('pages.cyaEvidenceForSite.validation.deleteError')
        ).code(statusCodes.internalServerError)
      }
    }
    return h.redirect(cyaUrl(ctx))
  }
}
