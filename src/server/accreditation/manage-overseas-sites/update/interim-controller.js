import { INTERIM_ACTIONS, interimSitePage } from '../interim-site-page.js'
import { updateUrl, updatedUrl } from '../urls.js'
import {
  loadUpdate,
  refusedOnDetails,
  saveChange,
  siteInterimCalls
} from './shared.js'
import { INTERIM_SITES_UPDATED } from './steps.js'
import { interimAddition, interimFields } from './view-model.js'

export const updateInterimSitePage = interimSitePage({
  resolver: {
    load: (request, h) => loadUpdate(request, h, { editable: true }),
    existing: ({ update }, interimSiteId) =>
      interimFields(update, interimSiteId),
    addition: ({ update }, changeId) =>
      interimAddition(update, changeId)?.proposed ?? null,
    save: (request, h, { update }, call) => saveChange(request, h, update, call)
  },
  calls: siteInterimCalls,
  urls: {
    back: ({ applicationId, siteId }) => updateUrl(applicationId, siteId),
    saved: ({ applicationId, siteId }) =>
      updatedUrl(applicationId, siteId, INTERIM_SITES_UPDATED)
  },
  actions: Object.values(INTERIM_ACTIONS),
  refusedOnParent: refusedOnDetails
})
