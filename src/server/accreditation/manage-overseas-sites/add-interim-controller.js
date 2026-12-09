import { statusCodes } from '../../common/constants/status-codes.js'
import {
  loadView,
  redirectToManageSites,
  renderSummary,
  resolveDraftSite
} from './controller.js'
import { INTERIM_ACTIONS, interimSitePage } from './interim-site-page.js'
import { addToAccreditationUrl } from './urls.js'
import {
  refusedStatus,
  savedOrRefused,
  siteInterimCalls
} from './update/shared.js'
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
function save(request, h, _loaded, call) {
  const { applicationId, siteId } = request.params
  return savedOrRefused(h, call, {
    redirectOn: [statusCodes.notFound],
    redirectUrl: addToAccreditationUrl(applicationId, siteId)
  })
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

// Adding a registered ORS to the accreditation manages its
// interim sites as an approved ORS update does, through the same backend routes,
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
  calls: siteInterimCalls,
  urls: {
    back: ({ applicationId, siteId }) =>
      addToAccreditationUrl(applicationId, siteId),
    saved: ({ applicationId, siteId }) =>
      addToAccreditationUrl(applicationId, siteId)
  },
  actions: Object.values(INTERIM_ACTIONS),
  refusedOnParent: refusedOnSummary
})
