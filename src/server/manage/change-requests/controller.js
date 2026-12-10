import { reExBackLinkUrl } from '../../common/helpers/accreditationUrls.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import { formatCurrency } from '../../../config/nunjucks/filters/format-currency.js'
import {
  buildPagination,
  countText,
  paginate
} from '../../common/helpers/pagination.js'
import { loadSubmissionStates } from '../helpers/submission-states.js'
import {
  loadManagePage,
  manageCaption,
  serviceProblem
} from '../helpers/manage-page.js'
import {
  changeRequestItemUrl,
  changeRequestsUrl,
  manageUrl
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

function toRowView(row, { t, params, currentLocale }) {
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
    viewUrl: changeRequestItemUrl(params, row.itemId, currentLocale),
    // A tonnage upgrade has no site, so its type alone names the row.
    viewHiddenText: row.isTonnage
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

    const { view } = await loadSubmissionStates(request, context)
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
        toRowView(row, { t, params, currentLocale })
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
