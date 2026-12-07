import { buildInterimRows } from '../../accreditation/manage-overseas-sites/update/view-model.js'
import { NEW_SITE_STEPS, newSiteStepUrl } from '../helpers/manage-urls.js'

// RA-667: where a new approved ORS's interim sites are managed, from the
// route's params (its `language` keeps the Welsh path).

export const newSiteCyaUrl = (params) =>
  newSiteStepUrl(
    params,
    params.itemId,
    NEW_SITE_STEPS.checkYourAnswers,
    params.language
  )

const itemUrl = (params) =>
  newSiteCyaUrl(params).replace(/\/check-your-answers$/, '')

export const newSiteInterimUrls = (params) => ({
  new: `${itemUrl(params)}/interim-sites/new`,
  existing: () => null,
  addition: (changeId) =>
    `${itemUrl(params)}/interim-site-changes/${encodeURIComponent(changeId)}`
})

/**
 * Check your answers' interim section for a selected new ORS: each added
 * site with Change | Remove and no tag (every one is new), the empty state,
 * and the add button. Null for a registered-only one, which has none.
 */
export function newSiteInterimSection(t, item, params) {
  if (!item.selected) {
    return null
  }
  const urls = newSiteInterimUrls(params)
  const interimSites = buildInterimRows({
    t,
    update: { entry: { site: {} }, item, pending: false },
    urls
  }).map((row) => ({ ...row, tag: null }))
  return { interimSites, showNoInterimSites: true, addInterimSiteUrl: urls.new }
}
