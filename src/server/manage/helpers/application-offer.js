import { APPROVED_STATUS } from '../../common/constants/applicationStatuses.js'
import { isLiveApplication } from '../../common/helpers/accreditationSelection.js'

// Drafts the operator hasn't submitted yet.
const UNSUBMITTED_STATUSES = new Set(['Saved', 'Started'])

// A suspended (or, for now, cancelled) accreditation keeps its Approved
// application, so it stays live and its year is never offered again.
const liveApplicationsFor = (applications, year) =>
  applications.filter(
    (application) => application.year === year && isLiveApplication(application)
  )

// Only a registration that has held an accreditation can re-apply: the apply
// page seeds the new application from the latest one granted.
const wasGrantedBefore = (applications, year) =>
  applications.some(
    (application) =>
      application.year < year &&
      application.applicationStatus === APPROVED_STATUS
  )

// Whether the year can be offered and, if so, whether its application is
// already started.
function offerFor(applications, year) {
  if (!wasGrantedBefore(applications, year)) {
    return null
  }
  const live = liveApplicationsFor(applications, year)
  if (live.length === 0) {
    return { year, hasDraft: false }
  }
  return live.every((application) =>
    UNSUBMITTED_STATUSES.has(application.applicationStatus)
  )
    ? { year, hasDraft: true }
    : null
}

/**
 * RA-765: the one accreditation year the operator may apply for, if any: this
 * year unless it has a submitted application, otherwise next year unless that
 * has one, either way only once an earlier year was granted. A year whose
 * application is started but not yet submitted is still offered, so the
 * operator can continue it. Offered all year round, as there is no
 * reapplication window.
 *
 * @param {object[]} registrationApplications - every year's application for
 *   one registration and material
 * @param {number} thisYear
 * @returns {{ year: number, hasDraft: boolean }|null}
 */
export function applicationOffer(registrationApplications, thisYear) {
  for (const year of [thisYear, thisYear + 1]) {
    const offer = offerFor(registrationApplications, year)
    if (offer) {
      return offer
    }
  }
  return null
}

const SEPTEMBER = 8 // Date months count from 0
const LAST_DAY_OF_SEPTEMBER = 30
const DEADLINE_END_UTC_HOUR = 23 // midnight in the UK, which is on BST

/**
 * RA-765: the year of the 30 September to apply by for the accreditation to
 * start on 1 January, or null once that day has ended in the UK. An operator
 * can still apply then, but the accreditation may start after 1 January.
 *
 * @param {number} year - the accreditation year offered
 * @param {Date} now
 * @returns {number|null}
 */
export function applicationDeadlineYear(year, now) {
  const deadlineYear = year - 1
  const deadlineEnd = Date.UTC(
    deadlineYear,
    SEPTEMBER,
    LAST_DAY_OF_SEPTEMBER,
    DEADLINE_END_UTC_HOUR
  )
  return now.getTime() < deadlineEnd ? deadlineYear : null
}
