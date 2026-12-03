import { materialDisplayName } from '../../common/helpers/materialDisplayName.js'
import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import {
  isOrsUpdate,
  isOrsWithdrawal
} from '../../common/constants/changeRequests.js'
import { orsAddressLine } from '../../common/helpers/orsAddress.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import { besRefusalErrors } from './bes-refusals.js'
import {
  chargeFor,
  isCharged,
  loadView,
  redirectToManageSites
} from './controller.js'
import { findSite, manageSitesText } from './view-model.js'
import {
  addToAccreditationUrl,
  cancelUpdateUrl,
  declarationUrl,
  manageSitesUrl,
  updateUrl,
  withdrawUrl
} from './urls.js'

const REQUESTS_VIEW = 'accreditation/manage-overseas-sites/requests'

function itemUrl(applicationId, site) {
  if (isOrsWithdrawal(site)) {
    return withdrawUrl(applicationId, site.siteId)
  }
  return isOrsUpdate(site)
    ? updateUrl(applicationId, site.siteId)
    : addToAccreditationUrl(applicationId, site.siteId)
}

// RA-676: what the requests page calls each type of item.
function typeKeyFor(site) {
  if (isOrsWithdrawal(site)) {
    return 'pages.manageChangeRequests.types.withdrawOverseasSite'
  }
  return isOrsUpdate(site)
    ? 'pages.manageChangeRequests.types.updateOverseasSite'
    : 'pages.manageOverseasSites.requests.newOrs'
}

function renderRequests(
  h,
  { t, currentLocale },
  { applicationId, view, errors }
) {
  const sites = view.activeRequest?.sites ?? []
  const perSitePence = view.activeRequest?.charge?.chargePerSitePence ?? 0
  const manageUrl = manageSitesUrl(view, currentLocale)
  return h.view(REQUESTS_VIEW, {
    pageTitle: manageSitesText(t, 'requests.title'),
    heading: manageSitesText(t, 'requests.title'),
    backLink: manageUrl,
    cancelUrl: manageUrl,
    // AC10, RA-814: "Add another request" goes to the combined ORS table.
    addAnotherUrl: manageUrl,
    requests: sites.map((site) => {
      const entry = findSite(view, site.siteId)
      // An update or a withdrawal is taken back out of the draft by its own
      // remove; an add leaves through its summary page's Cancel, and only an
      // add is charged.
      const isAdd = !isOrsUpdate(site) && !isOrsWithdrawal(site)
      return {
        siteId: site.siteId,
        orsId: site.orsId,
        siteName: site.siteName,
        address: orsAddressLine(entry.site),
        typeKey: typeKeyFor(site),
        // RA-682 AC05: only adding an ORS is charged. Each row shows its own
        // charge, so the count below isn't read as counting the updates
        // (2 Dec 2026 review).
        charge: isAdd ? perSitePence / PENCE_PER_POUND : 0,
        viewUrl: itemUrl(applicationId, site),
        removeUrl: isAdd ? null : cancelUpdateUrl(applicationId, site.siteId)
      }
    }),
    // RA-682 AC05: only adding an ORS is charged.
    charge: isCharged(view.activeRequest)
      ? chargeFor(view.activeRequest.charge)
      : null,
    accreditation: {
      year: view.year,
      material: materialDisplayName(view, t).toLowerCase(),
      number: view.accreditationReference
    },
    errors: errors ?? []
  })
}

export const requestsGetController = {
  async handler(request, h) {
    const locale = getLocaleAndTranslator(request)
    const { applicationId } = request.params
    const view = await loadView(request)
    return renderRequests(h, locale, {
      applicationId,
      view,
      errors: besRefusalErrors(locale.t, applicationId, view, request.query)
    })
  }
}

export const requestsPostController = {
  async handler(request, h) {
    const locale = getLocaleAndTranslator(request)
    const { t } = locale
    const { applicationId } = request.params
    const view = await loadView(request)
    const sites = view.activeRequest?.sites ?? []
    if (sites.length === 0) {
      return redirectToManageSites(request, h, view)
    }
    const incomplete = sites.filter((site) => site.isComplete === false)
    if (incomplete.length > 0) {
      const errors = incomplete.map((site) => ({
        href: itemUrl(applicationId, site),
        testId: `error-request-${site.orsId}`,
        text: manageSitesText(t, 'requests.incomplete', {
          site: site.siteName,
          orsId: site.orsId
        })
      }))
      return renderRequests(h, locale, { applicationId, view, errors }).code(
        statusCodes.badRequest
      )
    }
    return h.redirect(declarationUrl(applicationId))
  }
}
