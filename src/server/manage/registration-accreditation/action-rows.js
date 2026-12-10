import {
  ITEM_STATUSES,
  isChargeableItem
} from '../../common/constants/changeRequests.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import { formatCurrency } from '../../../config/nunjucks/filters/format-currency.js'
import { SUBMISSION_STATES } from '../helpers/submission-states.js'
import {
  APPLICATION_ORIGINS,
  changeApplicationUrl,
  changeRequestItemUrl,
  submittedApplicationUrlFrom
} from '../helpers/manage-urls.js'
import {
  changeTypeLabel,
  flattenItems,
  itemStatusTag
} from '../change-requests/change-request-items.js'

const TEXT = 'pages.manageRegistrationAccreditation.changeRequests'

// RA-875 (Figma): this table's Submitted and Queried tags are blue and
// yellow, not the shared status tags' green and orange.
const tag = (status, classes, t) => ({
  text: t(`common.applicationStatuses.${status}`),
  classes
})

const charge = (pence) =>
  pence == null ? '-' : formatCurrency(pence / PENCE_PER_POUND)

// A request with nothing to charge shows "-", as an item with no charge.
const totalOf = (request) => request.charge?.totalPence || null

// A request holds either ORS changes or a tonnage band upgrade.
const submissionType = (request, t) =>
  t(
    `${TEXT}.types.${request.sites?.length || !request.tonnageBandUpgrade ? 'overseasSites' : 'tonnageBand'}`
  )

const newestSubmittedFirst = (a, b) =>
  (Date.parse(b.submittedAt) || 0) - (Date.parse(a.submittedAt) || 0)

function draftRow(request, { t, params, currentLocale }) {
  return {
    key: 'draft',
    application: { text: t(`${TEXT}.notSubmitted`) },
    typeLabel: submissionType(request, t),
    charge: charge(totalOf(request)),
    statusTag: itemStatusTag(ITEM_STATUSES.inProgress, t),
    action: {
      text: t(`${TEXT}.continue`),
      href: changeApplicationUrl(params, currentLocale)
    }
  }
}

function unpaidRow(request, { t, params, currentLocale }) {
  const reference = request.submissionReference
  return {
    key: `submission-${request.requestId}`,
    application: { reference },
    typeLabel: submissionType(request, t),
    charge: charge(totalOf(request)),
    statusTag: tag(ITEM_STATUSES.submitted, 'govuk-tag--blue', t),
    action: {
      text: t(`${TEXT}.viewAndPay`),
      hiddenText: reference,
      href: submittedApplicationUrlFrom(
        params,
        request.requestId,
        APPLICATION_ORIGINS.manage,
        currentLocale
      )
    }
  }
}

function queriedRows(
  request,
  accreditationSites,
  { t, params, currentLocale }
) {
  const queried = (request.sites ?? []).filter(
    (item) => item.status === ITEM_STATUSES.queried
  )
  const rows = flattenItems(
    [{ ...request, sites: queried, tonnageBandUpgrade: null }],
    accreditationSites
  )
  return rows.map((row, index) => {
    const typeLabel = changeTypeLabel(row.changeType, t, row.selected)
    return {
      key: `query-${row.itemId}`,
      application: {
        name: row.orsId ? `${row.siteName} (${row.orsId})` : row.siteName,
        address: row.siteAddress
      },
      typeLabel,
      charge: charge(
        isChargeableItem(queried[index])
          ? (request.charge?.chargePerSitePence ?? null)
          : null
      ),
      statusTag: tag(ITEM_STATUSES.queried, 'govuk-tag--yellow', t),
      action: {
        text: t('pages.manageChangeRequests.view'),
        hiddenText: t('pages.manageChangeRequests.viewHidden', {
          type: typeLabel,
          site: row.siteName
        }),
        href: changeRequestItemUrl(params, row.itemId, currentLocale)
      }
    }
  })
}

/**
 * RA-875: the manage page's in-year change rows: the draft, then each
 * submission still to pay for (newest first), then each queried ORS of any
 * submission, paid or not.
 *
 * @param {{ view: object, submissions: Map }} states - loadSubmissionStates'
 */
export function actionRows({ view, submissions }, links) {
  const entries = [...submissions.values()]
  const withState = (state) =>
    entries
      .filter((entry) => entry.state === state)
      .map(({ request }) => request)
  const submitted = entries
    .filter((entry) => entry.state !== SUBMISSION_STATES.draft)
    .map(({ request }) => request)
    .sort(newestSubmittedFirst)
  return [
    ...withState(SUBMISSION_STATES.draft).map((request) =>
      draftRow(request, links)
    ),
    ...withState(SUBMISSION_STATES.submittedUnpaid)
      .sort(newestSubmittedFirst)
      .map((request) => unpaidRow(request, links)),
    ...submitted.flatMap((request) =>
      queriedRows(request, view.sites ?? [], links)
    )
  ]
}
