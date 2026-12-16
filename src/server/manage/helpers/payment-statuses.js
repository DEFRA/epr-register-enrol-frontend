import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'

/**
 * RA-600 / RA-875: the payment status of each of the accreditation's in-year
 * change applications, or null, having logged why, when they can't be read,
 * so a page can tell an outage from nothing charged. Only an accreditation's
 * applications are ever charged: RA-497, a reprocessor's tonnage band upgrade
 * as well as an exporter's.
 */
export async function fetchPaymentStatuses(request, context) {
  if (context.isRegistrationOnly) {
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
