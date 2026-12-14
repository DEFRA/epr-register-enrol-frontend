import { reExBackLinkUrl } from '../../common/helpers/accreditationUrls.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import { formatCurrency } from '../../../config/nunjucks/filters/format-currency.js'
import {
  buildPagination,
  countText,
  paginate
} from '../../common/helpers/pagination.js'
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
  UPGRADE_TONNAGE_STEPS,
  changeApplicationUrl,
  changeRequestItemUrl,
  changeRequestsUrl,
  manageUrl,
  submittedApplicationUrlFrom,
  upgradeTonnageStepUrl
} from '../helpers/manage-urls.js'
import {
  changeTypeLabel,
  changeKindsFor,
  filterItems,
  filterOptions,
  flattenItems,
  itemStatusTag,
  readFilters,
  sortItems,
  submissionReferences
} from './change-request-items.js'

// RA-875: a draft's rows go back to the draft submission page, and every row
// of a submission still to pay for to its in-year change application page
// (for the whole submission, back to this list), in place of View, queried
// rows too. Otherwise, and when the payment statuses can't be read, View opens
// the item's details, which show its query when it's queried.
function rowAction(row, state, { t, params, currentLocale }) {
  // RA-497: a tonnage band upgrade draft resumes on its own review page.
  if (state === SUBMISSION_STATES.draft) {
    return {
      text: t('pages.manageChangeRequests.continue'),
      href: row.isTonnage
        ? upgradeTonnageStepUrl(
            params,
            UPGRADE_TONNAGE_STEPS.review,
            currentLocale
          )
        : changeApplicationUrl(params, currentLocale)
    }
  }
  if (state === SUBMISSION_STATES.submittedUnpaid) {
    return {
      text: t('pages.manageChangeRequests.viewAndPay'),
      href: submittedApplicationUrlFrom(
        params,
        row.requestId,
        APPLICATION_ORIGINS.changeRequests,
        currentLocale
      )
    }
  }
  return {
    text: t('pages.manageChangeRequests.view'),
    href: changeRequestItemUrl(params, row.itemId, currentLocale)
  }
}

function toRowView(row, state, rowContext) {
  const { t } = rowContext
  const typeLabel = changeTypeLabel(row.changeType, t, row.selected)
  return {
    itemId: row.itemId,
    isTonnage: row.isTonnage,
    siteName: row.siteName,
    // RA-659: the ORS ID in its own column, as on the manage ORS list (Figma
    // 800:37654 has "Name (007)"; design to be told). A new ORS has none until
    // submitted, nor does an older registered ORS: the column is then left empty.
    orsId: row.orsId ?? '',
    // RA-659: an empty value is "-", as a change with no charge.
    charge:
      row.chargePence == null
        ? '-'
        : formatCurrency(row.chargePence / PENCE_PER_POUND),
    siteAddress: row.siteAddress,
    typeLabel,
    statusTag: itemStatusTag(row.status, t),
    action: rowAction(row, state, rowContext),
    // A tonnage upgrade has no site, so its type alone names the row.
    actionHiddenText: row.isTonnage
      ? typeLabel
      : t('pages.manageChangeRequests.viewHidden', {
          type: typeLabel,
          site: row.siteName
        })
  }
}

export const manageChangeRequestsController = {
  async handler(request, h) {
    const { context, t, currentLocale, response } = await loadManagePage(
      request,
      h,
      { allowRegistrationOnly: true }
    )
    if (response) {
      return response
    }

    const { view, submissions } = await loadSubmissionStates(request, context)
    if (!view) {
      return serviceProblem(request, h, t)
    }

    const { params } = request
    const heading = t('pages.manageChangeRequests.heading')
    const listUrl = changeRequestsUrl(params, currentLocale)
    const kinds = changeKindsFor(context)
    const references = submissionReferences(view.requests ?? [])
    const filters = readFilters(request.query, kinds, references)
    const paged = paginate(
      filterItems(
        sortItems(flattenItems(view.requests ?? [], view.sites ?? [])),
        filters
      ),
      request.query.page
    )

    return h.view('manage/change-requests/index', {
      pageTitle: heading,
      heading,
      caption: manageCaption(context, t),
      backLink: manageUrl(params, currentLocale),
      // RA-425: "home" is the Re/Ex material page.
      homeUrl: reExBackLinkUrl(
        context.reExOrganisationId,
        context.registrationId
      ),
      listUrl,
      filterOptions: filterOptions(filters, t, kinds, references),
      rows: paged.rows.map((row) =>
        toRowView(row, submissions.get(row.requestId)?.state, {
          t,
          params,
          currentLocale
        })
      ),
      countText: countText(paged, t),
      pagination: buildPagination({
        page: paged.page,
        totalPages: paged.totalPages,
        baseUrl: listUrl,
        query: filters,
        t
      })
    })
  }
}
