import { applicationStatusTag } from '../../common/constants/applicationStatusTags.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { applicationUrl } from '../../accreditation/manage-overseas-sites/urls.js'
import { PAYMENT_STATES } from '../../common/constants/paymentStates.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import { enterAccreditationSession } from '../../common/helpers/accreditationSession.js'
import {
  naturalNumberLandingUrl,
  reExBackLinkUrl
} from '../../common/helpers/accreditationUrls.js'
import { currentYear, endOfYear } from '../../common/helpers/currentYear.js'
import { fetchChangeRequestsView } from '../helpers/change-requests-view.js'
import { loadManagePage, manageCaption } from '../helpers/manage-page.js'
import { changeRequestsUrl, overseasSitesUrl } from '../helpers/manage-urls.js'
import {
  applicationDeadlineYear,
  applicationOffer
} from '../helpers/application-offer.js'
import {
  changeKindLabel,
  summariseByApplication
} from '../change-requests/change-request-items.js'

// RA-697: null leaves the section out. Following RA-492's overseas-sites
// page, an outage of the change requests never takes the dashboard down, and
// an empty state then would wrongly say nothing is in flight.
// RA-600 (Figma: Returning to pay later): one row per application, with its
// charge; View on a charged, submitted ORS application opens it, where it is
// paid for. The application page only shows charged applications.
async function changeRequestsSection(
  request,
  context,
  { t, currentLocale, chargedPence }
) {
  const view = await fetchChangeRequestsView(request, context)
  if (!view) {
    return null
  }

  const listUrl = changeRequestsUrl(request.params, currentLocale)
  // A registration-only operator has no accreditation, so no application page.
  const applicationId = context.isRegistrationOnly
    ? null
    : context.application?.applicationId
  return {
    listUrl,
    // RA-698: while a query is open on an accreditation's ORS change, no ORS
    // can be added. A registration-only operator has nothing to add to.
    hasOpenQuery: !context.isRegistrationOnly && Boolean(view.hasOpenQuery),
    rows: summariseByApplication(view.requests ?? []).map((row) => {
      const opensApplication = Boolean(
        applicationId && row.submitted && row.hasSites && row.charged
      )
      // The amount the application page and GOV.UK Pay ask for, which leaves
      // out sites the regulator has refused or withdrawn.
      const pence = chargedPence.get(row.requestId) ?? row.chargePence
      return {
        requestId: row.requestId,
        // RA-659: each kind's own label (agreed with Rafa, 2026-12-03).
        typeLabel: row.kinds.map((kind) => changeKindLabel(kind, t)).join(', '),
        // The backend sends a £0 charge on an update-only application: no
        // charge to show, as on the application and requests pages.
        charge: row.charged && pence !== null ? pence / PENCE_PER_POUND : null,
        statusTag: applicationStatusTag(row.status, t),
        opensApplication,
        viewUrl: opensApplication
          ? applicationUrl(applicationId, row.requestId)
          : `${listUrl}?${new URLSearchParams({ type: row.kinds[0] })}`
      }
    })
  }
}

// RA-777 AC01: an in year change application that still owes a charge
// includes an open card attempt, which may have been abandoned. Empty when
// the statuses can't be read: a payment status outage never takes the
// dashboard down.
const OWED_STATES = new Set([
  PAYMENT_STATES.outstanding,
  PAYMENT_STATES.inProgress,
  PAYMENT_STATES.unknown
])

async function readPaymentStatuses(request, context) {
  if (!context.isExporter || context.isRegistrationOnly) {
    return []
  }
  const { applicationId } = context.application
  try {
    return await accreditationChangesService.getPaymentStatuses(
      context.reExOrganisationId,
      applicationId
    )
  } catch (error) {
    logStructuredError(
      request.logger,
      error,
      { applicationId },
      'Error fetching the in year change payment statuses'
    )
    return []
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
    const changeRequests = await changeRequestsSection(request, context, {
      t,
      currentLocale,
      chargedPence: new Map(
        statuses
          .filter((status) => status.chargedPence !== undefined)
          .map((status) => [status.requestId, status.chargedPence])
      )
    })
    // The in year change application pages the table opens read the
    // accreditation from the session, as when entered from the overseas-sites
    // page.
    if (changeRequests?.rows.some((row) => row.opensApplication)) {
      enterAccreditationSession(request, context)
    }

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
      // RA-777 AC01: the banner points at the applications table, the way
      // back to paying, so it is left out when the table couldn't be read.
      outstandingPayment:
        Boolean(changeRequests) &&
        statuses.some((status) => OWED_STATES.has(status.state)),
      overseasSitesUrl: overseasSitesUrl(request.params, currentLocale)
    })
  }
}
