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
import { load } from './controller.js'
import { newSiteCyaUrl } from './interim-section.js'

// RA-667: a new approved ORS's interim sites. It has none of its own yet, so
// it only adds them: an added one is changed or removed (its draft entry
// goes). The generalised RA-682 page, keyed by the new-site item.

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
async function save(request, h, loaded, call) {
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
    removeAddition: (context, changeId) =>
      service.removeNewSiteInterim(
        ...registrationKey(context),
        context.params.itemId,
        changeId
      )
  },
  urls: { back: cyaUrl, saved: cyaUrl },
  actions: [
    INTERIM_ACTIONS.add,
    INTERIM_ACTIONS.editAddition,
    INTERIM_ACTIONS.removeAddition
  ],
  // Only a draft the regulator may already hold refuses a remove: check your
  // answers then sends the operator on as it does for any held draft.
  refusedOnParent: (h, request) => h.redirect(cyaUrl(request.params))
})
