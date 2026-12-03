import { applicationStatusTag } from '../../common/constants/applicationStatusTags.js'
import {
  naturalNumberLandingUrl,
  reExBackLinkUrl
} from '../../common/helpers/accreditationUrls.js'
import { currentYear, endOfYear } from '../../common/helpers/currentYear.js'
import { fetchChangeRequestsView } from '../helpers/change-requests-view.js'
import {
  owedApplication,
  readPaymentStatuses
} from '../helpers/payment-statuses.js'
import { loadManagePage, manageCaption } from '../helpers/manage-page.js'
import {
  changeRequestsUrl,
  overseasSitesUrl,
  submittedApplicationUrl
} from '../helpers/manage-urls.js'
import {
  applicationDeadlineYear,
  applicationOffer
} from '../helpers/application-offer.js'
import {
  changeKindLabel,
  flattenItems,
  summariseByKind
} from '../change-requests/change-request-items.js'

function payUrlFor(request, changeRequests, statuses, currentLocale) {
  const owed = changeRequests ? owedApplication(statuses) : null
  return owed
    ? submittedApplicationUrl(request.params, owed.requestId, currentLocale)
    : null
}

// RA-697: null leaves the section out.
// RA-659: one row per kind of change, with no charge (user, 2026-12-03,
// over RA-600's one row per application). Following RA-492's overseas-sites
// page, an outage of the change requests never takes the dashboard down, and
// an empty state then would wrongly say nothing is in flight.
async function changeRequestsSection(request, context, t, currentLocale) {
  const view = await fetchChangeRequestsView(request, context)
  if (!view) {
    return null
  }

  const listUrl = changeRequestsUrl(request.params, currentLocale)
  return {
    listUrl,
    rows: summariseByKind(flattenItems(view.requests ?? [])).map(
      ({ kind, status }) => ({
        kind,
        typeLabel: changeKindLabel(kind, t),
        statusTag: applicationStatusTag(status, t),
        viewUrl: `${listUrl}?${new URLSearchParams({ type: kind })}`
      })
    )
  }
}

// RA-697: a registration-only operator has no accreditation number or expiry
// date, so their status is the registration's.
function statusSummary(context, t) {
  const { application } = context
  if (context.isRegistrationOnly) {
    return { statusTag: applicationStatusTag(context.registrationStatus, t) }
  }
  return {
    statusTag: applicationStatusTag(application.applicationStatus, t),
    accreditationNumber: application.accreditationNumber,
    expiryDate: endOfYear(application.year)
  }
}

// RA-765: the URL's own material segment keeps a glass operator's recycling
// process, and its numbers are the ones the apply page's natural-number URL
// takes.
function applyBanner(request, registrationApplications, currentLocale) {
  const offer = applicationOffer(registrationApplications, currentYear())
  if (offer === null) {
    return null
  }
  const { year, hasDraft } = offer
  const { organisationId, registrationNumber, materialType } = request.params
  return {
    year,
    hasDraft,
    deadlineYear: applicationDeadlineYear(year, new Date()),
    url: naturalNumberLandingUrl(
      {
        organisationNumber: organisationId,
        registrationNumber,
        materialType,
        year
      },
      currentLocale
    )
  }
}

export const manageRegistrationAccreditationController = {
  async handler(request, h) {
    const { context, registrationApplications, t, currentLocale, response } =
      await loadManagePage(request, h, { allowRegistrationOnly: true })
    if (response) {
      return response
    }

    const heading = t('pages.manageRegistrationAccreditation.heading')
    const statuses = await readPaymentStatuses(request, context)
    const changeRequests = await changeRequestsSection(
      request,
      context,
      t,
      currentLocale
    )

    return h.view('manage/registration-accreditation/index', {
      pageTitle: heading,
      heading,
      caption: manageCaption(context, t),
      // RA-425: back to the Re/Ex material page that links here.
      backLink: reExBackLinkUrl(
        context.reExOrganisationId,
        context.registrationId
      ),
      isRegistrationOnly: context.isRegistrationOnly,
      isExporter: context.isExporter,
      siteAddress: context.siteAddress,
      registrationNumber: context.registrationNumber,
      ...statusSummary(context, t),
      applyBanner: applyBanner(
        request,
        registrationApplications,
        currentLocale
      ),
      changeRequests,
      notification: request.yar.flash('notification')[0] ?? null,
      // RA-659: the RA-777 banner links to the owed application, as the
      // manage overseas sites page's does. It reads the table's change
      // requests, so it is left out when they couldn't be read.
      payUrl: payUrlFor(request, changeRequests, statuses, currentLocale),
      overseasSitesUrl: overseasSitesUrl(request.params, currentLocale)
    })
  }
}
