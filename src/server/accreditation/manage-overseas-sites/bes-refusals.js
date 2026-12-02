import { validationErrors } from '../../common/helpers/accreditationChangesService.js'
import { addToAccreditationUrl } from './urls.js'

// 3bb.49: the backend's submit refusals for a site's BES files, by its
// ValidationProblem key suffix, as the requests page's query parameter (also
// the summary page's reason). The message is the BES upload page's own, as in
// the accreditation application journey (user, 2026-11-18).
const BES_SUBMIT_REFUSALS = [
  {
    key: 'besEvidenceMaxFiles',
    reason: 'maxFiles',
    text: 'pages.uploadBesEvidence.validation.maxFiles'
  },
  {
    key: 'besEvidenceDuplicateFilename',
    reason: 'duplicateFilename',
    text: 'pages.uploadBesEvidence.validation.duplicateFilename'
  }
]

const SITE_ERROR_KEY = /^sites\[(\d+)\]\.(\w+)$/

export function besRefusalQuery(err) {
  const siteIds = Object.keys(validationErrors(err))
    .map((key) => SITE_ERROR_KEY.exec(key))
    .filter(Boolean)
  const params = new URLSearchParams()
  for (const refusal of BES_SUBMIT_REFUSALS) {
    const ids = siteIds
      .filter(([, , suffix]) => suffix === refusal.key)
      .map(([, id]) => id)
    if (ids.length > 0) {
      params.set(refusal.reason, ids.join(','))
    }
  }
  return params.toString()
}

export function besRefusalErrors(t, applicationId, view, query) {
  const sites = view.activeRequest?.sites ?? []
  return BES_SUBMIT_REFUSALS.flatMap((refusal) => {
    const ids = new Set(String(query?.[refusal.reason] ?? '').split(','))
    return sites
      .filter((site) => ids.has(String(site.siteId)))
      .map((site) => ({
        href: `${addToAccreditationUrl(applicationId, site.siteId)}?reason=${refusal.reason}`,
        // A site refused for both reasons has two entries, so the reason keeps each id unique.
        testId: `error-request-${site.orsId}-${refusal.reason}`,
        text: t(refusal.text)
      }))
  })
}
