import { applicationStatusTag } from '../../common/constants/applicationStatusTags.js'
import {
  naturalNumberLandingUrl,
  reExBackLinkUrl
} from '../../common/helpers/accreditationUrls.js'
import { currentYear, endOfYear } from '../../common/helpers/currentYear.js'
import { loadSubmissionStates } from '../helpers/submission-states.js'
import { loadManagePage, manageCaption } from '../helpers/manage-page.js'
import {
  changeRequestsUrl,
  overseasSitesUrl,
  upgradeTonnageUrl
} from '../helpers/manage-urls.js'
import {
  applicationDeadlineYear,
  applicationOffer
} from '../helpers/application-offer.js'
import { actionRows } from './action-rows.js'

// RA-697: null leaves the section out. Following RA-492's overseas-sites
// page, an outage never takes the dashboard down, and an empty state then
// would wrongly say nothing is in flight. RA-875: the rows are what the
// operator must act on, so they need the payment statuses too.
async function changeRequestsSection(request, context, t, currentLocale) {
  const states = await loadSubmissionStates(request, context)
  if (!states.view || states.paymentStatusesFailed) {
    return null
  }
  const { params } = request
  return {
    listUrl: changeRequestsUrl(params, currentLocale),
    rows: actionRows(states, { t, params, currentLocale })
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
    const changeRequests = await changeRequestsSection(
      request,
      context,
      t,
      currentLocale
    )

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
      overseasSitesUrl: overseasSitesUrl(request.params, currentLocale),
      upgradeTonnageUrl: upgradeTonnageUrl(request.params, currentLocale)
    })
  }
}
