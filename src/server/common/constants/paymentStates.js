// RA-777: the backend's payment states for an in year change request.
export const PAYMENT_STATES = {
  notCharged: 'NotCharged',
  outstanding: 'Outstanding',
  inProgress: 'InProgress',
  paid: 'Paid',
  payingByBankTransfer: 'PayingByBankTransfer',
  unknown: 'Unknown'
}
