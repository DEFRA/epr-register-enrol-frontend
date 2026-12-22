import { activeInterimSites } from '../../common/helpers/interimSites.js'
import { enterAccreditationSession } from '../../common/helpers/accreditationSession.js'
import {
  approvedSiteActions,
  changeRequestsSummary,
  registeredSiteActions
} from '../../accreditation/manage-overseas-sites/view-model.js'
import {
  SUBMISSION_STATES,
  loadSubmissionStates
} from '../helpers/submission-states.js'
import {
  loadManagePage,
  manageCaption,
  serviceProblem
} from '../helpers/manage-page.js'
import {
  APPLICATION_ORIGINS,
  changeApplicationUrl,
  changeRequestsByReferenceUrl,
  changeRequestsUrl,
  manageUrl,
  newSiteUrl,
  overseasSitesUrl,
  submittedApplicationUrlFrom,
  updateRegisteredOrsUrl
} from '../helpers/manage-urls.js'
import {
  ACTIVE_ITEM_STATUSES,
  ITEM_STATUSES,
  REQUEST_STATUSES,
  isNewOrs
} from '../../common/constants/changeRequests.js'
import { orsAddressLine } from '../../common/helpers/orsAddress.js'
import { isItemForSite } from '../../common/helpers/changeRequestSite.js'
import {
  buildPagination,
  countText,
  paginate
} from '../../common/helpers/pagination.js'

// RA-425: withdrawn interim sites are filtered per ORS, so withdrawing a
// shared interim site from one ORS leaves it showing under the others.
// RA-495 (user, 2026-11-20): registered ORSs show their interim sites too.
// Active ones only, as for approved ORSs: a withdrawal leaves an ORS's
// interim sites alone, and only an operator's Remove sets removedAt.
// RA-814: approved (on the accreditation) or registered; a change request
// never changes it.
function toOrsView(site, isApproved) {
  return {
    siteId: site.siteId,
    orsId: site.orsId,
    siteName: site.siteName,
    address: orsAddressLine(site),
    interimSites: activeInterimSites(site),
    isApproved
  }
}

// RA-814: hasActions says whether the Actions cell has any link in it, so the
// template need not list every action a later flow adds. pending and
// inProgress say where the ORS's change stands, so they do not count.
function withActions(view, { pending, inProgress, ...links }) {
  return {
    ...view,
    pending,
    inProgress,
    ...links,
    hasActions: Object.values(links).some(Boolean)
  }
}

// RA-682: where an approved ORS's change stands. Without the change
// requests view or an accreditation the row has no change action.
function approvedSiteView(site, applicationId, changeRequests) {
  const view = toOrsView(site, true)
  if (!changeRequests || !applicationId) {
    return view
  }
  return withActions(
    view,
    approvedSiteActions(
      applicationId,
      site.siteId,
      changeRequests.pendingRequestStatus(site.siteId)
    )
  )
}

// RA-492: where a registered ORS stands in the in-year change requests.
// RA-697: applicationId is null for registration only.
// RA-683: Change opens the ORS's details page, while no change holds it (the
// link goes while it is in the draft or submitted).
function registeredSiteView(site, applicationId, changeRequests, orsUrls) {
  const view = toOrsView(site, false)
  if (!changeRequests) {
    return view
  }
  // RA-698: an open query holds only the queried ORS, which is pending.
  const actions = registeredSiteActions(
    applicationId,
    site.siteId,
    changeRequests.pendingRequestStatus(site.siteId)
  )
  const canChange = site.orsId && orsUrls
  const free = !actions.pending && !actions.inProgress
  return withActions(view, {
    ...actions,
    changeUrl: canChange && free ? orsUrls.details(site.orsId) : null
  })
}

// RA-814: by ORS ID as a number, so "010" follows "9". A blank or
// non-numeric ORS ID has no place in that order, so those go last, by site ID.
const numericOrsId = (site) =>
  /^\d+$/.test(String(site.orsId ?? '').trim()) ? Number(site.orsId) : null

function byOrsId(a, b) {
  const [left, right] = [numericOrsId(a), numericOrsId(b)]
  if (left !== right) {
    if (left === null) {
      return 1
    }
    if (right === null) {
      return -1
    }
    return left - right
  }
  return a.siteId - b.siteId
}

// Approved: selected on the accreditation. Registered: every other existing
// ORS. A new site that was never selected is not listed. Unlike the
// application journey, an ORS with no selected value is not approved: on an
// issued accreditation only an explicit selection counts.
// RA-492: with the change requests, each registered ORS offers "Add to
// accreditation", and RA-682 each approved ORS Change, while no change holds
// it. It stays Registered until the regulator approves it. RA-876: one a
// change holds has only that change's action (see changeAction). Without the
// change requests the rows are RA-425's alone.
function accreditationSites(sites, applicationId, changeRequests, orsUrls) {
  return sites
    .filter((site) => site.selected === true || !site.isNewSite)
    .sort(byOrsId)
    .map((site) =>
      site.selected === true
        ? approvedSiteView(site, applicationId, changeRequests)
        : registeredSiteView(site, applicationId, changeRequests, orsUrls)
    )
}

// RA-492: without the change requests the page shows RA-425's view without
// RA-492's actions, tags or banners, so an outage of the change requests
// never takes down the list of sites.
async function accreditationList(request, context, orsUrls) {
  const { application } = context
  // The backend always sends overseasSites for an Approved exporter
  // accreditation, so without it the data is incomplete, and an empty list
  // would pass that off as a complete one.
  if (!Array.isArray(application.overseasSites?.sites)) {
    request.logger.warn(
      { applicationId: application.applicationId },
      'Current accreditation has no overseas sites'
    )
    return null
  }
  const states = await loadSubmissionStates(request, context)
  // Set either way: the RA-492 pages handle their own errors.
  enterAccreditationSession(request, context)
  const { view } = states
  const changeRequests = view && changeRequestsSummary(view)
  return {
    view,
    submissions: states.submissions,
    changeRequests,
    sites: accreditationSites(
      application.overseasSites.sites,
      application.applicationId,
      changeRequests,
      orsUrls
    )
  }
}

// RA-697: the registration view holds the sites as well as the change
// requests, so without it there is no list to show. Every ORS in it is
// registered, and none approved. With no accreditation there is no
// accreditation session for RA-492's pages.
// RA-938: a registration not yet imported has nothing to manage, so its list
// is empty, with no change requests and so no actions or banners.
async function registrationOnlyList(request, context, orsUrls) {
  const { view, submissions, notImported } = await loadSubmissionStates(
    request,
    context
  )
  if (notImported) {
    return { view: null, submissions, changeRequests: null, sites: [] }
  }
  if (!Array.isArray(view?.sites)) {
    return null
  }
  const changeRequests = changeRequestsSummary(view)
  return {
    view,
    submissions,
    changeRequests,
    sites: view.sites
      .map((entry) => entry.site)
      .sort(byOrsId)
      .map((site) => registeredSiteView(site, null, changeRequests, orsUrls))
  }
}

/**
 * RA-659: the new ORSs the operator's requests are adding, after the existing
 * ORSs. It has no Approved or Registered status yet (RA-876: "-"), and no ORS
 * ID until submitted. Its action is its change's, as any other row's.
 */
function newSiteRows(view) {
  return (view?.requests ?? [])
    .flatMap((changeRequest) =>
      (changeRequest.sites ?? []).map((item) => ({
        item,
        requestId: changeRequest.requestId
      }))
    )
    .filter(
      ({ item }) => isNewOrs(item) && ACTIVE_ITEM_STATUSES.has(item.status)
    )
    .map(({ item, requestId }) => {
      const inProgress = item.status === ITEM_STATUSES.inProgress
      return {
        siteId: `new-${item.itemId}`,
        orsId: item.orsId ?? '',
        siteName: item.siteName,
        address: orsAddressLine(item.effective ?? item.answers ?? {}),
        interimSites: [],
        isNew: true,
        requestId,
        ...withActions(
          {},
          {
            pending: !inProgress,
            inProgress
          }
        )
      }
    })
}

// RA-659: the submitted request holding an existing ORS's pending change.
function pendingRequestId(view, site) {
  const holdsSite = (item) =>
    !isNewOrs(item) &&
    ACTIVE_ITEM_STATUSES.has(item.status) &&
    item.status !== ITEM_STATUSES.inProgress &&
    isItemForSite(item, site)
  return (
    (view?.requests ?? []).find(
      (changeRequest) =>
        changeRequest.status !== REQUEST_STATUSES.inProgress &&
        (changeRequest.sites ?? []).some(holdsSite)
    )?.requestId ?? null
  )
}

/**
 * RA-876: an ORS a change holds has one action, by where its submission
 * stands: the draft goes to the draft submission page, for every kind of
 * change; a submission still to pay for to its in-year change application
 * page, back to this page; any other to the In-year change applications list
 * filtered to its reference. When the payment statuses can't be read, or the
 * submission isn't found, the list is the safe place to send the operator.
 */
function changeAction(site, { view, submissions, params, currentLocale }) {
  if (site.inProgress) {
    return {
      kind: 'view',
      href: changeApplicationUrl(params, currentLocale)
    }
  }
  const requestId = site.requestId ?? pendingRequestId(view, site)
  const submission = submissions?.get(requestId)
  if (submission?.state === SUBMISSION_STATES.submittedUnpaid) {
    return {
      kind: 'pay',
      href: submittedApplicationUrlFrom(
        params,
        requestId,
        APPLICATION_ORIGINS.overseasSites,
        currentLocale
      )
    }
  }
  return {
    kind: 'view',
    href: submission?.request.submissionReference
      ? changeRequestsByReferenceUrl(
          params,
          submission.request.submissionReference,
          currentLocale
        )
      : changeRequestsUrl(params, currentLocale)
  }
}

function withChangeAction(site, rowContext) {
  if (!site.pending && !site.inProgress) {
    return site
  }
  return {
    ...site,
    changeAction: changeAction(site, rowContext),
    hasActions: true
  }
}

// RA-683: why a registered ORS's change could not be made, shown here after
// the update pages send the operator back.
export const FLASH_ORS_PROBLEM = 'registeredOrsProblem'

// RA-683: where a registered ORS's Change goes.
const updateOrsUrls = (params, locale) => ({
  details: (orsId) => updateRegisteredOrsUrl(params, orsId, locale)
})

export const manageOverseasSitesController = {
  async handler(request, h) {
    const { context, t, currentLocale, response } = await loadManagePage(
      request,
      h,
      { exportersOnly: true, allowRegistrationOnly: true }
    )
    if (response) {
      return response
    }

    const orsUrls = updateOrsUrls(request.params, currentLocale)
    const list = context.isRegistrationOnly
      ? await registrationOnlyList(request, context, orsUrls)
      : await accreditationList(request, context, orsUrls)
    if (!list) {
      return serviceProblem(request, h, t)
    }

    const heading = t('pages.manageOverseasSites.heading')
    const { changeRequests } = list
    const requestsUrl = changeApplicationUrl(request.params, currentLocale)
    const rowContext = {
      view: list.view,
      submissions: list.submissions,
      params: request.params,
      currentLocale
    }
    const sites = [...list.sites, ...newSiteRows(list.view)].map((site) =>
      withChangeAction(site, rowContext)
    )
    const readyForSubmissionCount = changeRequests?.readyForSubmissionCount ?? 0
    // RA-814: the list is ordered before it is paged, and the banners count
    // the whole list, so they read the same on every page. The pending count
    // takes approved sites' updates (RA-682) as well as registered sites'
    // additions.
    const pendingCount = sites.filter((site) => site.pending).length
    // RA-492: the pending banner gives way to the requests banner.
    const showPendingBanner = pendingCount > 0 && readyForSubmissionCount === 0
    const paged = paginate(sites, request.query.page)
    const pageUrl = overseasSitesUrl(request.params, currentLocale)

    return h.view('manage/overseas-sites/index', {
      pageTitle: heading,
      heading,
      caption: manageCaption(context, t),
      year: context.year,
      backLink: manageUrl(request.params, currentLocale),
      problem: request.yar.flash(FLASH_ORS_PROBLEM)[0] ?? null,
      homeUrl: manageUrl(request.params, currentLocale),
      sites: paged.rows,
      countText: countText(paged, t),
      pagination: buildPagination({
        page: paged.page,
        totalPages: paged.totalPages,
        baseUrl: pageUrl,
        testId: 'overseas-sites-pagination',
        t
      }),
      // RA-492 banners: AC09 pending change, AC10 requests to resume.
      pendingCount,
      showPendingBanner,
      isRegistrationOnly: context.isRegistrationOnly,
      readyForSubmissionCount,
      requestsUrl,
      // RA-659: any registered exporter can add a new ORS, given the change
      // requests. An open query (RA-698) stops only the queried ORS being
      // changed (AC05 hides adding one within the query response alone; user,
      // 2026-12-03).
      addNewSiteUrl: changeRequests
        ? newSiteUrl(request.params, currentLocale)
        : null
    })
  }
}
