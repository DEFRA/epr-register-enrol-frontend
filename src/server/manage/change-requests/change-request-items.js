import {
  ACTIVE_ITEM_STATUSES,
  CHANGE_TYPES,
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
    selected: item.selected === true,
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

// RA-659: RA-681's labels. An update's and a new ORS's say whether the ORS is
// approved or only registered, from the item's selected flag (missing reads
// as registered); the others are fixed.
const TYPE_LABEL_KEYS = {
  [CHANGE_TYPES.addOverseasSite]: () => 'addOverseasSite',
  [CHANGE_TYPES.updateOverseasSite]: (selected) =>
    selected ? 'updateApprovedOrs' : 'updateRegisteredOrs',
  [CHANGE_TYPES.addNewOverseasSite]: (selected) =>
    selected ? 'newApprovedOrs' : 'newRegisteredOrs',
  [CHANGE_TYPES.upgradeTonnageBand]: () => 'upgradeTonnageBand'
}

// Later journeys (such as removing an ORS) add types the pages may not know
// yet; they still get a row.
export function changeTypeLabel(changeType, t, selected = false) {
  const key = Object.hasOwn(TYPE_LABEL_KEYS, changeType)
    ? TYPE_LABEL_KEYS[changeType](selected === true)
    : 'other'
  return t(`pages.manageChangeRequests.types.${key}`)
}

/**
 * RA-659: the label of a type with no item to hand (a filter option, a
 * dashboard row). Only an approved ORS's details can be changed in an
 * accreditation's update, so an accredited operator's updates are approved
 * ORSs' and a registration-only operator's are registered ORSs'.
 */
export function changeTypeLabelFor(changeType, t, { isRegistrationOnly }) {
  return changeTypeLabel(
    changeType,
    t,
    changeType === CHANGE_TYPES.updateOverseasSite && !isRegistrationOnly
  )
}

const FILTER_KEYS = 'pages.manageChangeRequests.filters'
const TYPE_ORDER = Object.values(CHANGE_TYPES)
const FILTER_STATUSES = new Set(ITEM_STATUS_ORDER)

/**
 * RA-697: a registration-only operator, with no accreditation, can only have
 * ORS updates. RA-659: and new ORSs.
 */
export function changeTypesFor({ isRegistrationOnly }) {
  return isRegistrationOnly
    ? [CHANGE_TYPES.updateOverseasSite, CHANGE_TYPES.addNewOverseasSite]
    : TYPE_ORDER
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
// RA-659: `operator` ({ isRegistrationOnly }) picks the update type's label.
export function filterOptions(
  { status, type },
  t,
  types = TYPE_ORDER,
  operator = { isRegistrationOnly: false }
) {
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
      (value) => changeTypeLabelFor(value, t, operator)
    )
  }
}

const typeRank = rankIn(TYPE_ORDER)

// RA-697: the dashboard shows only work in progress, so final items count for
// nothing, and a type with only final items gets no entry.
export function summariseByType(rows) {
  const byType = new Map()
  for (const row of rows) {
    if (!ACTIVE_ITEM_STATUSES.has(row.status)) {
      continue
    }
    const current = byType.get(row.changeType)
    if (!current || statusRank(row.status) < statusRank(current)) {
      byType.set(row.changeType, row.status)
    }
  }
  return [...byType]
    .map(([changeType, status]) => ({ changeType, status }))
    .sort((a, b) => typeRank(a.changeType) - typeRank(b.changeType))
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
