import { applicationStatusTag } from '../../common/constants/applicationStatusTags.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { applicationUrl } from '../../accreditation/manage-overseas-sites/urls.js'
import { PAYMENT_STATES } from '../../common/constants/paymentStates.js'
import { enterAccreditationSession } from '../../common/helpers/accreditationSession.js'
import { reExBackLinkUrl } from '../../common/helpers/accreditationUrls.js'
import { endOfYear } from '../../common/helpers/currentYear.js'
import { fetchChangeRequestsView } from '../helpers/change-requests-view.js'
import { loadManagePage, manageCaption } from '../helpers/manage-page.js'
import { changeRequestsUrl, overseasSitesUrl } from '../helpers/manage-urls.js'
import {
  changeTypeLabel,
  flattenItems,
  summariseByType
} from '../change-requests/change-request-items.js'

// RA-697: null leaves the section out. Following RA-492's overseas-sites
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
    // RA-698: while a query is open on an accreditation's ORS change, no ORS
    // can be added. A registration-only operator has nothing to add to.
    hasOpenQuery: !context.isRegistrationOnly && Boolean(view.hasOpenQuery),
    rows: summariseByType(flattenItems(view.requests ?? [])).map(
      ({ changeType, status }) => ({
        changeType,
        typeLabel: changeTypeLabel(changeType, t),
        statusTag: applicationStatusTag(status, t),
        viewUrl: `${listUrl}?${new URLSearchParams({ type: changeType })}`
      })
    )
  }
}

// RA-777 AC01: the in year change applications that still owe a charge, each
// with the way back to paying it. That includes an open card attempt, which
// may have been abandoned: the operator must always find the way back. Empty
// (no banner) when the statuses can't be read: a payment status outage never
// takes the dashboard down.
const OWED_STATES = new Set([
  PAYMENT_STATES.outstanding,
  PAYMENT_STATES.inProgress,
  PAYMENT_STATES.unknown
])

async function readOutstandingPayments(request, context) {
  if (!context.isExporter || context.isRegistrationOnly) {
    return []
  }
  const { applicationId } = context.application
  try {
    const statuses = await accreditationChangesService.getPaymentStatuses(
      context.reExOrganisationId,
      applicationId
    )
    return statuses
      .filter((status) => OWED_STATES.has(status.state))
      .map((status) => ({
        submissionReference: status.submissionReference,
        url: applicationUrl(applicationId, status.requestId)
      }))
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

export const manageRegistrationAccreditationController = {
  async handler(request, h) {
    const { context, t, currentLocale, response } = await loadManagePage(
      request,
      h,
      { allowRegistrationOnly: true }
    )
    if (response) {
      return response
    }

    const heading = t('pages.manageRegistrationAccreditation.heading')
    const outstandingPayments = await readOutstandingPayments(request, context)
    // The in-year change pages each banner links to read the accreditation
    // from the session, as they do when entered from the overseas-sites page.
    if (outstandingPayments.length) {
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
      changeRequests: await changeRequestsSection(
        request,
        context,
        t,
        currentLocale
      ),
      notification: request.yar.flash('notification')[0] ?? null,
      outstandingPayments,
      overseasSitesUrl: overseasSitesUrl(request.params, currentLocale)
    })
  }
}
