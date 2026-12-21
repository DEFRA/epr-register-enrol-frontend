import {
  APPROVED_STATUS,
  REJECTED_STATUS,
  WITHDRAWN_STATUS
} from './constants/applicationStatuses.js'

const NOT_LIVE_STATUSES = new Set([WITHDRAWN_STATUS, REJECTED_STATUS])
const UNSUBMITTED_STATUSES = new Set(['Saved', 'Started'])

const yearOf = (application) =>
  Number.parseInt(application.yearlyMetrics?.year ?? application.year, 10)

const newestFirst = (a, b) =>
  yearOf(b) - yearOf(a) ||
  String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))

function actionFor(applications, year) {
  const latestApproved = applications
    .filter(
      (application) =>
        yearOf(application) < year &&
        application.applicationStatus === APPROVED_STATUS
    )
    .sort(newestFirst)[0]
  if (!latestApproved?.accreditationReference) {
    return null
  }
  const [live] = applications
    .filter(
      (application) =>
        yearOf(application) === year &&
        !NOT_LIVE_STATUSES.has(application.applicationStatus)
    )
    .sort(newestFirst)
  if (!live) {
    return 'Start'
  }
  return UNSUBMITTED_STATUSES.has(live.applicationStatus) ? 'Continue' : null
}

/**
 * RA-928: the backend's re-accreditation offer, from the stub's raw
 * applications: this year, then next, once the latest earlier Approved
 * application has an accreditation number; Start when the year has no live
 * application, Continue when it is a draft.
 *
 * @param {object[]} applications - the organisation's raw stub applications
 * @param {{ registrationId: string, materialType: string, thisYear: number }} query
 */
export function stubReaccreditationOffer(
  applications,
  { registrationId, materialType, thisYear }
) {
  const registrationApplications = applications.filter(
    (application) =>
      application.registrationId === registrationId &&
      String(application.material ?? application.materialType).toLowerCase() ===
        materialType.toLowerCase()
  )
  for (const year of [thisYear, thisYear + 1]) {
    const action = actionFor(registrationApplications, year)
    if (action) {
      return { offer: { year, action } }
    }
  }
  return { offer: null }
}
