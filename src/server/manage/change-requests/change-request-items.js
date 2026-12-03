import {
  ACTIVE_ITEM_STATUSES,
  CHANGE_TYPES,
  ITEM_STATUSES,
  ITEM_STATUS_ORDER
} from '../../common/constants/changeRequests.js'
import { isItemForSite } from '../../common/helpers/changeRequestSite.js'
import { orsAddressLine } from '../../common/helpers/orsAddress.js'

// RA-697: screens read each item's own type and status, never the request's,
// because one request's ORS items are decided separately.

function rowFor(request, item, site) {
  return {
    itemId: item.itemId,
    changeType: item.changeType,
    status: item.status,
    ...site,
    submittedAt: request.submittedAt ?? null,
    submittedBy: request.submittedBy ?? null,
    updatedAt: request.updatedAt,
    reference: item.caseManagementReference ?? null
  }
}

const TONNAGE_ROW_SITE = {
  isTonnage: true,
  siteId: null,
  siteName: null,
  siteAddress: null
}

/**
 * ORS rows take their address from the accreditation's sites (`view.sites`)
 * because the items don't copy it.
 */
export function flattenItems(requests, accreditationSites = []) {
  const orsRowSite = (item) => {
    const site = accreditationSites.find((entry) =>
      isItemForSite(item, entry)
    )?.site
    return {
      isTonnage: false,
      siteId: item.siteId,
      siteName: item.siteName,
      siteAddress: (site && orsAddressLine(site)) || null
    }
  }
  return requests.flatMap((request) => [
    ...(request.sites ?? []).map((item) =>
      rowFor(request, item, orsRowSite(item))
    ),
    ...(request.tonnageBandUpgrade
      ? [rowFor(request, request.tonnageBandUpgrade, TONNAGE_ROW_SITE)]
      : [])
  ])
}

// An unknown value sorts last rather than first, so it never pushes a
// status needing attention, or a known type, down the list.
const rankIn = (order) => (value) => {
  const rank = order.indexOf(value)
  return rank === -1 ? order.length : rank
}

const statusRank = rankIn(ITEM_STATUS_ORDER)

// In progress items have never been submitted, so they go by last updated.
const sortTime = (row) => Date.parse(row.submittedAt ?? row.updatedAt) || 0

export function sortItems(rows) {
  return [...rows].sort(
    (a, b) =>
      statusRank(a.status) - statusRank(b.status) || sortTime(b) - sortTime(a)
  )
}

const TYPE_LABEL_KEYS = {
  [CHANGE_TYPES.addOverseasSite]: 'addOverseasSite',
  [CHANGE_TYPES.updateOverseasSite]: 'updateOverseasSite',
  [CHANGE_TYPES.withdrawOverseasSite]: 'withdrawOverseasSite',
  [CHANGE_TYPES.upgradeTonnageBand]: 'upgradeTonnageBand'
}

// Later journeys (such as removing an ORS) add types the pages may not know
// yet; they still get a row.
export function changeTypeLabel(changeType, t) {
  const key = Object.hasOwn(TYPE_LABEL_KEYS, changeType)
    ? TYPE_LABEL_KEYS[changeType]
    : 'other'
  return t(`pages.manageChangeRequests.types.${key}`)
}

const FILTER_KEYS = 'pages.manageChangeRequests.filters'
const TYPE_ORDER = Object.values(CHANGE_TYPES)
const FILTER_STATUSES = new Set(ITEM_STATUS_ORDER)

/**
 * RA-697: a registration-only operator, with no accreditation, can only have
 * ORS updates.
 */
export function changeTypesFor({ isRegistrationOnly }) {
  return isRegistrationOnly ? [CHANGE_TYPES.updateOverseasSite] : TYPE_ORDER
}

const knownOrNull = (value, known) =>
  typeof value === 'string' && known.has(value) ? value : null

// `?status=` and `?type=` aren't validated by the route, so an unknown value,
// or the placeholder's empty one, just means no filter.
export function readFilters(query = {}, types = TYPE_ORDER) {
  return {
    status: knownOrNull(query.status, FILTER_STATUSES),
    type: knownOrNull(query.type, new Set(types))
  }
}

export function filterItems(rows, { status, type }) {
  return rows.filter(
    (row) =>
      (!status || row.status === status) && (!type || row.changeType === type)
  )
}

const optionsFor = (values, selected, placeholder, labelFor) => [
  { value: '', text: placeholder, selected: !selected },
  ...values.map((value) => ({
    value,
    text: labelFor(value),
    selected: value === selected
  }))
]

// Status options are sentence case, as in Figma, not the upper-case tag labels.
export function filterOptions({ status, type }, t, types = TYPE_ORDER) {
  return {
    status: optionsFor(
      ITEM_STATUS_ORDER,
      status,
      t(`${FILTER_KEYS}.statusPlaceholder`),
      (value) => t(`${FILTER_KEYS}.statuses.${value}`)
    ),
    type: optionsFor(
      types,
      type,
      t(`${FILTER_KEYS}.typePlaceholder`),
      (value) => changeTypeLabel(value, t)
    )
  }
}

const typeRank = rankIn(TYPE_ORDER)

/**
 * RA-600 (Figma: Returning to pay later): one row per in year change
 * application with anything still active, with the types it holds (in the
 * usual order), its most urgent active status and its charge. Most urgent
 * first, then the most recent.
 */
export function summariseByApplication(requests) {
  return requests
    .map((request) => {
      const active = flattenItems([request]).filter((row) =>
        ACTIVE_ITEM_STATUSES.has(row.status)
      )
      if (!active.length) {
        return null
      }
      const status = active.reduce((best, row) =>
        statusRank(row.status) < statusRank(best.status) ? row : best
      ).status
      return {
        requestId: request.requestId,
        submitted: request.status === ITEM_STATUSES.submitted,
        hasSites: (request.sites ?? []).length > 0,
        charged: (request.charge?.chargeableSites ?? 0) > 0,
        changeTypes: [...new Set(active.map((row) => row.changeType))].sort(
          (a, b) => typeRank(a) - typeRank(b)
        ),
        status,
        chargePence: request.charge?.totalPence ?? null,
        time: sortTime(active[0])
      }
    })
    .filter(Boolean)
    .sort(
      (a, b) => statusRank(a.status) - statusRank(b.status) || b.time - a.time
    )
}

/**
 * RA-697: the item with `itemId` (in any case) and the request holding it,
 * or null. `requests` must be the current-year accreditation's only, so a
 * previous year's item is never found.
 */
export function findItem(requests, itemId) {
  const wanted = String(itemId).toLowerCase()
  const matches = (item) => String(item?.itemId).toLowerCase() === wanted
  for (const request of requests) {
    const site = (request.sites ?? []).find(matches)
    if (site) {
      return { request, item: site, isTonnage: false }
    }
    if (matches(request.tonnageBandUpgrade)) {
      return { request, item: request.tonnageBandUpgrade, isTonnage: true }
    }
  }
  return null
}
