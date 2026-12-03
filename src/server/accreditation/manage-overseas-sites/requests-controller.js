import { materialDisplayName } from '../../common/helpers/materialDisplayName.js'
import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { isOrsUpdate } from '../../common/constants/changeRequests.js'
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
  updateUrl
} from './urls.js'

const REQUESTS_VIEW = 'accreditation/manage-overseas-sites/requests'

function itemUrl(applicationId, site) {
  return isOrsUpdate(site)
    ? updateUrl(applicationId, site.siteId)
    : addToAccreditationUrl(applicationId, site.siteId)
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
      const isUpdate = isOrsUpdate(site)
      return {
        siteId: site.siteId,
        orsId: site.orsId,
        siteName: site.siteName,
        address: orsAddressLine(entry.site),
        typeKey: isUpdate
          ? 'pages.manageChangeRequests.types.updateOverseasSite'
          : 'pages.manageOverseasSites.requests.newOrs',
        // RA-682 AC05: only adding an ORS is charged. Each row shows its own
        // charge, so the count below isn't read as counting the updates
        // (2 Dec 2026 review).
        charge: isUpdate ? 0 : perSitePence / PENCE_PER_POUND,
        viewUrl: itemUrl(applicationId, site),
        removeUrl: isUpdate ? cancelUpdateUrl(applicationId, site.siteId) : null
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
