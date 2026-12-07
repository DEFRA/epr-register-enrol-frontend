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
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { NEW_SITE_STEPS, newSiteStepUrl } from '../helpers/manage-urls.js'
import { stepHandler, stepUrl } from './controller.js'

// RA-667: a new approved ORS's BES evidence, uploaded as RA-492's add uploads
// it (the same page, checks and CDP route), to the new ORS's item. The step
// is only open while the site needs evidence.

const VIEW = 'accreditation/upload-bes-evidence/index'
const STEP = NEW_SITE_STEPS.besEvidence

const registrationKey = ({ context }) => [
  context.reExOrganisationId,
  context.registrationId,
  context.materialType
]

// A grant puts the files on the accreditation, so its files count towards
// the cap and the unique names, as on RA-492.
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
