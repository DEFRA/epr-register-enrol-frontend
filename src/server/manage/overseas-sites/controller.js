import { activeInterimSites } from '../../common/helpers/interimSites.js'
import { reExBackLinkUrl } from '../../common/helpers/accreditationUrls.js'
import { enterAccreditationSession } from '../../common/helpers/accreditationSession.js'
import {
  approvedSiteActions,
  changeRequestsSummary,
  registeredSiteActions
} from '../../accreditation/manage-overseas-sites/view-model.js'
import { fetchChangeRequestsView } from '../helpers/change-requests-view.js'
import {
  owedRequestIds,
  readPaymentStatuses
} from '../helpers/payment-statuses.js'
import {
  loadManagePage,
  manageCaption,
  serviceProblem
} from '../helpers/manage-page.js'
import {
  changeApplicationUrl,
  manageUrl,
  newSiteUrl,
  overseasSitesUrl,
  submittedApplicationUrl,
  UPDATE_ORS_STEPS,
  updateRegisteredOrsStepUrl,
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
// template need not list every action a later flow adds. RA-659: the pending
// and inProgress tags are in the Status cell, so they do not count.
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
// requests view or an accreditation the row has no change tag or action.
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
      changeRequests.pendingRequestStatus(site.siteId),
      changeRequests.isInDraftRequest(site.siteId),
      changeRequests.isWithdrawalInDraft(site.siteId)
    )
  )
}

// RA-492: where a registered ORS stands in the in-year change requests.
// RA-697: applicationId is null for registration only.
// RA-683: Change opens the ORS's details page, while no change holds it (the
// link goes while it is in the draft or submitted); a draft change to its
// details is Ready to submit, with View on its check your answers.
function registeredSiteView(site, applicationId, changeRequests, orsUrls) {
  const view = toOrsView(site, false)
  if (!changeRequests) {
    return view
  }
  // RA-698: an open query holds only the queried ORS, which is pending.
  const actions = registeredSiteActions(
    applicationId,
    site.siteId,
    changeRequests.pendingRequestStatus(site.siteId),
    changeRequests.isInDraftRequest(site.siteId)
  )
  const canChange = site.orsId && orsUrls
  const free = !actions.pending && !actions.inProgress
  const updating =
    canChange &&
    actions.inProgress &&
    changeRequests.isRegisteredUpdateInDraft(site.siteId)
  return withActions(view, {
    ...actions,
    changeUrl: canChange && free ? orsUrls.details(site.orsId) : null,
    ownViewUrl: updating ? orsUrls.checkYourAnswers(site.orsId) : null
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
// accreditation"; one in the draft request shows "Ready to submit" and View, and
// one in a submitted request shows "Submitted" and no action (AC09). It stays
// Registered until the regulator approves it. RA-682: each approved ORS offers
// Change, or shows "Submitted", or "Ready to submit" and View, for its own update.
// Without the change requests the rows are RA-425's alone.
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
  const view = await fetchChangeRequestsView(request, context)
  // Set either way: the RA-492 pages handle their own errors.
  enterAccreditationSession(request, context)
  const changeRequests = view && changeRequestsSummary(view)
  return {
    view,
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
async function registrationOnlyList(request, context, orsUrls) {
  const view = await fetchChangeRequestsView(request, context)
  if (!Array.isArray(view?.sites)) {
    return null
  }
  const changeRequests = changeRequestsSummary(view)
  return {
    view,
    changeRequests,
    sites: view.sites
      .map((entry) => entry.site)
      .sort(byOrsId)
      .map((site) => registeredSiteView(site, null, changeRequests, orsUrls))
  }
}

/**
 * RA-659: the new ORSs the operator's requests are adding, after the existing
 * ORSs, each with RA-814's tag in its Status cell: "Ready to submit" while in
 * the draft, "Submitted" once submitted. Its View, like every Ready to submit
 * row's, goes to the change application (set by the handler). It has no
 * Approved or Registered status yet, and no ORS ID until submitted.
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
 * RA-659: a Submitted row whose application still owes its charge links to
 * RA-600's application page to pay, in place of RA-777's banner (see the
 * RA-777 comment on the change). Without the payment statuses no row links
 * to pay.
 */
async function withPayLinks(request, context, view, sites, currentLocale) {
  if (!sites.some((site) => site.pending)) {
    return sites
  }
  const owed = owedRequestIds(await readPaymentStatuses(request, context))
  return sites.map((site) => {
    if (!site.pending) {
      return site
    }
    const requestId = site.requestId ?? pendingRequestId(view, site)
    return owed.has(requestId)
      ? {
          ...site,
          payUrl: submittedApplicationUrl(
            request.params,
            requestId,
            currentLocale
          ),
          hasActions: true
        }
      : site
  })
}

// RA-683: why a registered ORS's change could not be made, shown here after
// the update pages send the operator back.
export const FLASH_ORS_PROBLEM = 'registeredOrsProblem'

// RA-683: where a registered ORS's Change and View go.
const updateOrsUrls = (params, locale) => ({
  details: (orsId) => updateRegisteredOrsUrl(params, orsId, locale),
  checkYourAnswers: (orsId) =>
    updateRegisteredOrsStepUrl(
      params,
      orsId,
      UPDATE_ORS_STEPS.checkYourAnswers,
      locale
    )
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
    // RA-659: a Ready to submit row's View goes where the requests
    // banner's link does, the change application, for every kind of change.
    const sites = await withPayLinks(
      request,
      context,
      list.view,
      [...list.sites, ...newSiteRows(list.view)].map((site) => {
        if (!site.inProgress) {
          return site
        }
        return {
          ...site,
          viewUrl: site.ownViewUrl ?? requestsUrl,
          hasActions: true
        }
      }),
      currentLocale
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
      // RA-425: "home" is the Re/Ex material page.
      homeUrl: reExBackLinkUrl(
        context.reExOrganisationId,
        context.registrationId
      ),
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
