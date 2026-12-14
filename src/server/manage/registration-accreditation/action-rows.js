import { applicationStatusTag } from '../../common/constants/applicationStatusTags.js'
import { ITEM_STATUSES } from '../../common/constants/changeRequests.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import { formatCurrency } from '../../../config/nunjucks/filters/format-currency.js'
import { SUBMISSION_STATES } from '../helpers/submission-states.js'
import {
  APPLICATION_ORIGINS,
  UPGRADE_TONNAGE_STEPS,
  changeApplicationUrl,
  changeRequestItemUrl,
  submittedApplicationUrlFrom,
  upgradeTonnageStepUrl
} from '../helpers/manage-urls.js'
import {
  changeTypeLabel,
  flattenItems,
  itemStatusTag,
  newestSubmittedFirst
} from '../change-requests/change-request-items.js'

const TEXT = 'pages.manageRegistrationAccreditation.changeRequests'

const charge = (pence) =>
  pence == null ? '-' : formatCurrency(pence / PENCE_PER_POUND)

// A request with nothing to charge shows "-", as an item with no charge.
const totalOf = (request) => request.charge?.totalPence || null

// A request holds either ORS changes or a tonnage band upgrade.
const submissionType = (request, t) =>
  t(
    `${TEXT}.types.${request.sites?.length || !request.tonnageBandUpgrade ? 'overseasSites' : 'tonnageBand'}`
  )

// RA-497: a tonnage band upgrade draft sits beside the ORS draft, and is
// resumed on its own review page.
function draftRow(request, { t, params, currentLocale }) {
  const isTonnage = Boolean(request.tonnageBandUpgrade)
  return {
    key: isTonnage ? 'tonnage-draft' : 'draft',
    application: { text: t(`${TEXT}.notSubmitted`) },
    typeLabel: submissionType(request, t),
    charge: charge(totalOf(request)),
    statusTag: itemStatusTag(ITEM_STATUSES.inProgress, t),
    action: {
      text: t(`${TEXT}.continue`),
      href: isTonnage
        ? upgradeTonnageStepUrl(
            params,
            UPGRADE_TONNAGE_STEPS.review,
            currentLocale
          )
        : changeApplicationUrl(params, currentLocale)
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
    statusTag: applicationStatusTag(ITEM_STATUSES.submitted, t),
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
  return rows.map((row) => {
    const typeLabel = changeTypeLabel(row.changeType, t, row.selected)
    return {
      key: `query-${row.itemId}`,
      application: {
        name: row.orsId ? `${row.siteName} (${row.orsId})` : row.siteName,
        address: row.siteAddress
      },
      typeLabel,
      charge: charge(row.chargePence),
      statusTag: applicationStatusTag(ITEM_STATUSES.queried, t),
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
export function actionRows({ view, submissions }, rowContext) {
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
      draftRow(request, rowContext)
    ),
    ...withState(SUBMISSION_STATES.submittedUnpaid)
      .sort(newestSubmittedFirst)
      .map((request) => unpaidRow(request, rowContext)),
    ...submitted.flatMap((request) =>
      queriedRows(request, view.sites ?? [], rowContext)
    )
  ]
}
