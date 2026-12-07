import { statusCodes } from '../../common/constants/status-codes.js'
import {
  accreditationChangesService,
  conflictMessage,
  validationErrors
} from '../../common/helpers/accreditationChangesService.js'
import {
  loadView,
  redirectToManageSites,
  renderSummary,
  resolveDraftSite
} from './controller.js'
import { INTERIM_ACTIONS, interimSitePage } from './interim-site-page.js'
import { addToAccreditationUrl } from './urls.js'
import { refusedStatus } from './update/shared.js'
import { interimAddition, interimFields } from './update/view-model.js'

// The draft's add item for the registered ORS, in the update's shape the
// interim view model reads.
async function loadAdd(request, h) {
  const view = await loadView(request)
  const draft = resolveDraftSite(view, request.params.siteId)
  if (!draft) {
    return { redirect: await redirectToManageSites(request, h, view) }
  }
  return {
    view,
    draft,
    update: { entry: draft.entry, item: draft.requestSite, pending: false }
  }
}

// The add item is already in the draft, so the call is all there is to do.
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
    if (err.status === statusCodes.notFound) {
      const { applicationId, siteId } = request.params
      return {
        redirect: h.redirect(addToAccreditationUrl(applicationId, siteId))
      }
    }
    throw err
  }
}

function refusedOnSummary(h, request, locale, { view, draft }, result) {
  return renderSummary(h, locale, {
    view,
    applicationId: request.params.applicationId,
    ...draft,
    errors: [
      {
        row: 'interim-sites',
        text:
          result.message ?? locale.t('pages.manageOverseasSites.saveRefused')
      }
    ]
  }).code(refusedStatus(result))
}

const service = accreditationChangesService

// RA-667: adding a registered ORS to the accreditation (RA-492) manages its
// interim sites as RA-682's update does, through the same backend routes,
// keyed by the ORS's siteId.
export const addInterimSitePage = interimSitePage({
  resolver: {
    load: loadAdd,
    existing: ({ update }, interimSiteId) =>
      interimFields(update, interimSiteId),
    addition: ({ update }, changeId) =>
      interimAddition(update, changeId)?.proposed ?? null,
    save
  },
  calls: {
    add: ({ organisationId, params }, body) =>
      service.addInterimSite(
        organisationId,
        params.applicationId,
        params.siteId,
        body
      ),
    change: ({ organisationId, params }, interimSiteId, body) =>
      service.changeInterimSite(
        organisationId,
        params.applicationId,
        params.siteId,
        interimSiteId,
        body
      ),
    remove: ({ organisationId, params }, interimSiteId) =>
      service.removeInterimSite(
        organisationId,
        params.applicationId,
        params.siteId,
        interimSiteId
      ),
    changeAddition: ({ organisationId, params }, changeId, body) =>
      service.changeInterimSiteAddition(
        organisationId,
        params.applicationId,
        params.siteId,
        changeId,
        body
      ),
    removeAddition: ({ organisationId, params }, changeId) =>
      service.undoInterimSiteChange(
        organisationId,
        params.applicationId,
        params.siteId,
        changeId
      ),
    undo: ({ organisationId, params }, changeId) =>
      service.undoInterimSiteChange(
        organisationId,
        params.applicationId,
        params.siteId,
        changeId
      )
  },
  urls: {
    back: ({ applicationId, siteId }) =>
      addToAccreditationUrl(applicationId, siteId),
    saved: ({ applicationId, siteId }) =>
      addToAccreditationUrl(applicationId, siteId)
  },
  actions: Object.values(INTERIM_ACTIONS),
  refusedOnParent: refusedOnSummary
})
