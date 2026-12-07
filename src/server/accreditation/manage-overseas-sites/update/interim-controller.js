import { accreditationChangesService } from '../../../common/helpers/accreditationChangesService.js'
import { INTERIM_ACTIONS, interimSitePage } from '../interim-site-page.js'
import { updateUrl, updatedUrl } from '../urls.js'
import { loadUpdate, refusedOnDetails, saveChange } from './shared.js'
import { INTERIM_SITES_UPDATED } from './steps.js'
import { interimAddition, interimFields } from './view-model.js'

// RA-682 AC04: an accredited ORS's interim sites, keyed by its siteId.
export const updateInterimSitePage = interimSitePage({
  resolver: {
    load: (request, h) => loadUpdate(request, h, { editable: true }),
    existing: ({ update }, interimSiteId) =>
      interimFields(update, interimSiteId),
    addition: ({ update }, changeId) =>
      interimAddition(update, changeId)?.proposed ?? null,
    save: (request, h, { update }, call) => saveChange(request, h, update, call)
  },
  calls: {
    add: ({ organisationId, params }, body) =>
      accreditationChangesService.addInterimSite(
        organisationId,
        params.applicationId,
        params.siteId,
        body
      ),
    change: ({ organisationId, params }, interimSiteId, body) =>
      accreditationChangesService.changeInterimSite(
        organisationId,
        params.applicationId,
        params.siteId,
        interimSiteId,
        body
      ),
    remove: ({ organisationId, params }, interimSiteId) =>
      accreditationChangesService.removeInterimSite(
        organisationId,
        params.applicationId,
        params.siteId,
        interimSiteId
      ),
    changeAddition: ({ organisationId, params }, changeId, body) =>
      accreditationChangesService.changeInterimSiteAddition(
        organisationId,
        params.applicationId,
        params.siteId,
        changeId,
        body
      ),
    // Taking an addition out and undoing a change or removal all drop the
    // draft entry.
    removeAddition: ({ organisationId, params }, changeId) =>
      accreditationChangesService.undoInterimSiteChange(
        organisationId,
        params.applicationId,
        params.siteId,
        changeId
      ),
    undo: ({ organisationId, params }, changeId) =>
      accreditationChangesService.undoInterimSiteChange(
        organisationId,
        params.applicationId,
        params.siteId,
        changeId
      )
  },
  urls: {
    back: ({ applicationId, siteId }) => updateUrl(applicationId, siteId),
    saved: ({ applicationId, siteId }) =>
      updatedUrl(applicationId, siteId, INTERIM_SITES_UPDATED)
  },
  actions: Object.values(INTERIM_ACTIONS),
  refusedOnParent: refusedOnDetails
})
