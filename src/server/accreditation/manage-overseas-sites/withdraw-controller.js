import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import {
  CHANGE_TYPES,
  ITEM_STATUSES,
  SITE_ACCREDITATION_STATUSES,
  isOrsWithdrawal
} from '../../common/constants/changeRequests.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { activeInterimSites } from '../../common/helpers/interimSites.js'
import {
  NOTHING_TO_DO,
  loadView,
  organisationIdFrom,
  redirectToManageSites
} from './controller.js'
import { manageSitesUrl, requestsUrl, withdrawUrl } from './urls.js'
import { findRequestSite, findSite, manageSitesText } from './view-model.js'

// RA-676: withdrawing an approved ORS from the accreditation. One page confirms
// it (AC01, AC02); confirming adds the withdrawal to the draft request, and the
// regulator decides it once the request is submitted.

const VIEW = 'accreditation/manage-overseas-sites/withdraw'

/**
 * The approved ORS that can be withdrawn, or null (the caller goes back to
 * Manage ORS) when the site is not approved on this accreditation, or an active
 * change already holds it: one in a submitted request, or another in the draft
 * (RA-676 Q8). The ORS's own withdrawal already in the draft may be seen again.
 */
export function resolveWithdrawal(view, siteId) {
  const entry = findSite(view, siteId)
  if (entry?.accreditationStatus !== SITE_ACCREDITATION_STATUSES.accredited) {
    return null
  }
  const inDraft = isOrsWithdrawal(findRequestSite(view, siteId))
  const held =
    entry.pendingRequestStatus === ITEM_STATUSES.submitted ||
    (entry.pendingRequestStatus === ITEM_STATUSES.inProgress && !inDraft)
  return held ? null : { entry, inDraft }
}

export const withdrawGetController = {
  async handler(request, h) {
    const { t, currentLocale } = getLocaleAndTranslator(request)
    const { applicationId, siteId } = request.params
    const view = await loadView(request)
    const withdrawal = resolveWithdrawal(view, siteId)
    if (!withdrawal) {
      return redirectToManageSites(request, h, view)
    }
    const { entry } = withdrawal
    const heading = manageSitesText(t, 'withdraw.title', {
      siteName: entry.site.siteName,
      orsId: entry.orsId
    })
    const manageUrl = manageSitesUrl(view, currentLocale)
    return h.view(VIEW, {
      pageTitle: heading,
      heading,
      backLink: manageUrl,
      cancelUrl: manageUrl,
      formAction: withdrawUrl(applicationId, entry.siteId),
      interimSites: activeInterimSites(entry.site).map((interim) => ({
        siteId: interim.siteId,
        siteName: interim.siteName
      }))
    })
  }
}

// "Withdraw site": a crumb-protected POST, because it creates or changes the
// draft request. Posting it again for the ORS already in the draft changes
// nothing.
export const withdrawPostController = {
  async handler(request, h) {
    const { applicationId, siteId } = request.params
    const view = await loadView(request)
    const withdrawal = resolveWithdrawal(view, siteId)
    if (!withdrawal) {
      return redirectToManageSites(request, h, view)
    }
    try {
      await accreditationChangesService.addSite(
        organisationIdFrom(request),
        applicationId,
        withdrawal.entry.siteId,
        CHANGE_TYPES.deaccreditOverseasSite
      )
    } catch (err) {
      // 404 unknown site, 409 not approved or held by another change, or the
      // draft's sites are fixed by an earlier send to the regulator: nothing
      // to withdraw, so back to the list that offered it.
      if (NOTHING_TO_DO.has(err.status)) {
        return redirectToManageSites(request, h, view)
      }
      throw err
    }
    return h.redirect(requestsUrl(applicationId))
  }
}
