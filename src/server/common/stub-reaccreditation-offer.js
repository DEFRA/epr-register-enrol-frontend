import {
  APPROVED_STATUS,
  isLiveApplication
} from './constants/applicationStatuses.js'

const UNSUBMITTED_STATUSES = new Set(['Saved', 'Started'])

const yearOf = (application) =>
  Number.parseInt(application.yearlyMetrics?.year ?? application.year, 10)

const descendingBy = (field) => (a, b) =>
  String(b[field] ?? '').localeCompare(String(a[field] ?? ''))

// As the backend's GetLatestPreviousApprovalAsync: year, then DateLastEdited.
const latestApprovalFirst = (a, b) =>
  yearOf(b) - yearOf(a) || descendingBy('dateLastEdited')(a, b)

// As the backend's GetLiveByRegistrationAsync: CreatedAt.
const newestCreatedFirst = descendingBy('createdAt')

function actionFor(applications, year) {
  const [live] = applications
    .filter(
      (application) =>
        yearOf(application) === year && isLiveApplication(application)
    )
    .sort(newestCreatedFirst)
  if (live) {
    return UNSUBMITTED_STATUSES.has(live.applicationStatus) ? 'Continue' : null
  }
  const latestApproved = applications
    .filter(
      (application) =>
        yearOf(application) < year &&
        application.applicationStatus === APPROVED_STATUS
    )
    .sort(latestApprovalFirst)[0]
  return latestApproved?.accreditationReference ? 'Start' : null
}

/**
 * RA-928: the backend's re-accreditation offer, from the stub's raw
 * applications: this year, then next. As the backend, a year's newest live
 * application is looked up first: Continue when it is a draft, no offer when
 * it has any other status. With no live application, Start only when the
 * latest earlier Approved application has an accreditation number. With the
 * year it judged by.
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
      return { offer: { year, action }, thisYear }
    }
  }
  return { offer: null, thisYear }
}
