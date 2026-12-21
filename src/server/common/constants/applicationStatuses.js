export const APPROVED_STATUS = 'Approved'
export const REJECTED_STATUS = 'Rejected'
export const WITHDRAWN_STATUS = 'Withdrawn'

// RA-357 / RA-765: a withdrawn or refused (Rejected) application no longer
// counts as the application for its year, so the operator can start a new one.
// Mirrors ApplicationStatusExtensions.NotLive in epr-register-enrol-backend,
// which the seed endpoint uses to decide whether to create.
export const NOT_LIVE_STATUSES = new Set([WITHDRAWN_STATUS, REJECTED_STATUS])

export function isLiveApplication(application) {
  return !NOT_LIVE_STATUSES.has(application.applicationStatus)
}
