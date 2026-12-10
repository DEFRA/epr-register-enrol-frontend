import { PAYMENT_STATES } from '../../common/constants/paymentStates.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'

// RA-777 AC01: an in-year change application that still owes a charge
// includes an open card attempt, which may have been abandoned.
const OWED_STATES = new Set([
  PAYMENT_STATES.outstanding,
  PAYMENT_STATES.inProgress,
  PAYMENT_STATES.unknown
])

/**
 * RA-600: the payment status of each of the accreditation's in-year change
 * applications. Empty when they can't be read: a payment status outage never
 * takes a manage page down. Only an accredited exporter's applications are
 * ever charged.
 */
export async function readPaymentStatuses(request, context) {
  return (await fetchPaymentStatuses(request, context)) ?? []
}

/**
 * RA-875: as readPaymentStatuses, but null, having logged why, when they
 * can't be read, so a page can tell an outage from nothing charged.
 */
export async function fetchPaymentStatuses(request, context) {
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
    return null
  }
}

/** The request IDs of the applications that still owe their charge. */
export function owedRequestIds(statuses) {
  return new Set(
    statuses
      .filter((status) => OWED_STATES.has(status.state))
      .map((status) => status.requestId)
  )
}
