import { statusCodes } from '../../common/constants/status-codes.js'
import {
  accreditationChangesService,
  conflictMessage,
  validationErrors
} from '../../common/helpers/accreditationChangesService.js'
import {
  INTERIM_ACTIONS,
  interimSitePage
} from '../../accreditation/manage-overseas-sites/interim-site-page.js'
import { refusedStatus } from '../../accreditation/manage-overseas-sites/update/shared.js'
import { load, renderCheckYourAnswers } from './controller.js'
import { newSiteCyaUrl } from './interim-section.js'

// A new approved ORS's interim sites. It has none of its own yet, so
// it only adds them: an added one is changed or removed (its draft entry
// goes). The generalised interim site page, keyed by the new-site item.

const cyaUrl = newSiteCyaUrl

async function loadNewSite(request, h) {
  const { ctx, response } = await load(request, h)
  if (response) {
    return { redirect: response }
  }
  if (!ctx.item.selected) {
    return { redirect: h.redirect(cyaUrl(request.params)) }
  }
  return { ctx }
}

// 404: the item or the addition has gone; 422: the item is no longer being
// added to the accreditation. Either way, back to check your answers.
async function save(request, h, _loaded, call) {
  try {
    await call()
    return null
  } catch (err) {
    if (err.status === statusCodes.badRequest) {
      return { errors: validationErrors(err) }
    }
    if (err.status === statusCodes.conflict) {
      return { message: conflictMessage(err) }
    }
    if (
      err.status === statusCodes.notFound ||
      err.status === statusCodes.unprocessableEntity
    ) {
      return { redirect: h.redirect(cyaUrl(request.params)) }
    }
    throw err
  }
}

// A refused remove is shown on check your answers, where it was taken, as
// the add-to-accreditation summary and the update details page show theirs.
function refusedOnCya(h, _request, locale, { ctx }, result) {
  return renderCheckYourAnswers(ctx, h, [
    {
      row: 'interim-sites',
      text: result.message ?? locale.t('pages.manageOverseasSites.saveRefused')
    }
  ]).code(refusedStatus(result))
}

const registrationKey = ({ loaded }) => [
  loaded.ctx.context.reExOrganisationId,
  loaded.ctx.context.registrationId,
  loaded.ctx.context.materialType
]

const service = accreditationChangesService

export const newSiteInterimPage = interimSitePage({
  resolver: {
    load: loadNewSite,
    existing: () => null,
    addition: ({ ctx }, changeId) =>
      ctx.item.interimSiteChanges?.find(
        (change) => change.changeId === changeId && change.action === 'add'
      )?.proposed ?? null,
    save
  },
  calls: {
    add: (context, body) =>
      service.addNewSiteInterim(
        ...registrationKey(context),
        context.params.itemId,
        body
      ),
    changeAddition: (context, changeId, body) =>
      service.changeNewSiteInterim(
        ...registrationKey(context),
        context.params.itemId,
        changeId,
        body
      ),
    // 422: the item is no longer being added to the accreditation, and its
    // interim sites went with that.
    removeAddition: async (context, changeId) => {
      try {
        await service.removeNewSiteInterim(
          ...registrationKey(context),
          context.params.itemId,
          changeId
        )
      } catch (err) {
        if (err.status !== statusCodes.unprocessableEntity) {
          throw err
        }
      }
    }
  },
  urls: { back: cyaUrl, saved: cyaUrl },
  actions: [
    INTERIM_ACTIONS.add,
    INTERIM_ACTIONS.editAddition,
    INTERIM_ACTIONS.removeAddition
  ],
  refusedOnParent: refusedOnCya
})
