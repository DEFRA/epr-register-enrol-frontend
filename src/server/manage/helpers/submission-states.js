import { REQUEST_STATUSES } from '../../common/constants/changeRequests.js'
import { PAYMENT_STATES } from '../../common/constants/paymentStates.js'
import { readChangeRequestsView } from './change-requests-view.js'
import { fetchPaymentStatuses } from './payment-statuses.js'

export const SUBMISSION_STATES = {
  draft: 'draft',
  submittedUnpaid: 'submitted-unpaid',
  submittedPaid: 'submitted-paid'
}

// RA-875: a bank transfer choice records no payment, so it stays Outstanding
// until the regulator marks it duly made. PayingByBankTransfer means some items
// are duly made and the backend refuses card payment, so nothing is left to pay
// online.
const UNPAID_STATES = new Set([
  PAYMENT_STATES.outstanding,
  PAYMENT_STATES.inProgress,
  PAYMENT_STATES.unknown
])

// A submitted request without payment statuses has no state: each page falls
// back as it did before RA-875. One missing from them was never charged.
function stateOf(changeRequest, paymentStates) {
  if (changeRequest.status === REQUEST_STATUSES.inProgress) {
    return SUBMISSION_STATES.draft
  }
  if (!paymentStates) {
    return null
  }
  return UNPAID_STATES.has(paymentStates.get(changeRequest.requestId))
    ? SUBMISSION_STATES.submittedUnpaid
    : SUBMISSION_STATES.submittedPaid
}

/**
 * RA-875 / RA-876: the change requests view, with each request and its state
 * keyed by request ID, so the manage page, the in-year change applications
 * list and the manage overseas reprocessing sites page agree on them. The view
 * is null when it cannot be read, and paymentStatusesFailed is set when the
 * payment statuses cannot. RA-938: notImported is set when the view is null
 * because a registration-only operator's registration is not imported.
 *
 * @param {object} context - loadManagePage's context
 */
export async function loadSubmissionStates(request, context) {
  const { view, notImported } = await readChangeRequestsView(request, context)
  const statuses = view ? await fetchPaymentStatuses(request, context) : []
  const paymentStates =
    statuses &&
    new Map(statuses.map((status) => [status.requestId, status.state]))
  const submissions = new Map(
    (view?.requests ?? []).map((changeRequest) => [
      changeRequest.requestId,
      {
        request: changeRequest,
        state: stateOf(changeRequest, paymentStates)
      }
    ])
  )
  return {
    view,
    submissions,
    paymentStatusesFailed: statuses === null,
    notImported
  }
}
