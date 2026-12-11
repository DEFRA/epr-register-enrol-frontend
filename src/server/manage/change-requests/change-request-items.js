import {
  ACTIVE_ITEM_STATUSES,
  CHANGE_TYPES,
  ITEM_STATUS_ORDER,
  isNewOrs
} from '../../common/constants/changeRequests.js'
import { applicationStatusTag } from '../../common/constants/applicationStatusTags.js'
import { proposedOf } from './proposed-details.js'
import { isItemForSite } from '../../common/helpers/changeRequestSite.js'
import { orsAddressLine } from '../../common/helpers/orsAddress.js'

// RA-697: screens read each item's own type and status, never the request's,
// because one request's ORS items are decided separately.

// RA-682 AC05: only adding a registered ORS to the accreditation is charged.
// The request's per-site price is the one submitted at, or today's while a
// draft.
function chargeOf(request, item) {
  return item.changeType === CHANGE_TYPES.addOverseasSite
    ? (request.charge?.chargePerSitePence ?? null)
    : null
}

function rowFor(request, item, site) {
  return {
    itemId: item.itemId,
    chargePence: chargeOf(request, item),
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
  orsId: null,
  siteName: null,
  siteAddress: null
}

/**
 * ORS rows take their address from the accreditation's sites (`view.sites`)
 * because the items don't copy it. A new ORS is on none of them until it is
 * granted (and never, once refused or withdrawn), so its row reads its own
 * answers, as the manage ORS page does.
 */
export function flattenItems(requests, accreditationSites = []) {
  const addressOf = (item) => {
    // A registered ORS's update is of the ORS's address as the operator proposed it.
    const proposed = proposedOf(item)
    if (proposed) {
      return orsAddressLine(proposed) || null
    }
    const site = accreditationSites.find((entry) =>
      isItemForSite(item, entry)
    )?.site
    if (site) {
      return orsAddressLine(site) || null
    }
    return isNewOrs(item)
      ? orsAddressLine(item.effective ?? item.answers ?? {}) || null
      : null
  }
  const orsRowSite = (item) => ({
    isTonnage: false,
    siteId: item.siteId,
    orsId: item.orsId ?? null,
    siteName: proposedOf(item)?.siteName ?? item.siteName,
    siteAddress: addressOf(item)
  })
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
// as registered), and each label is its own kind of change: the manage page
// has a row, and the list a filter option, per kind, never one for both
// (agreed with Rafa, 2026-12-03). Their order: new, added to the
// accreditation, updated, then withdrawn from the accreditation (RA-676),
// each registered before approved; the tonnage band last.
const CHANGE_KINDS = [
  {
    id: 'new-registered-ors',
    changeType: CHANGE_TYPES.addNewOverseasSite,
    selected: false,
    labelKey: 'newRegisteredOrs'
  },
  {
    id: 'new-approved-ors',
    changeType: CHANGE_TYPES.addNewOverseasSite,
    selected: true,
    labelKey: 'newApprovedOrs'
  },
  {
    id: 'add-overseas-site',
    changeType: CHANGE_TYPES.addOverseasSite,
    labelKey: 'addOverseasSite'
  },
  {
    id: 'update-registered-ors',
    changeType: CHANGE_TYPES.updateOverseasSite,
    selected: false,
    labelKey: 'updateRegisteredOrs'
  },
  {
    id: 'update-approved-ors',
    changeType: CHANGE_TYPES.updateOverseasSite,
    selected: true,
    labelKey: 'updateApprovedOrs'
  },
  {
    id: 'withdraw-overseas-site',
    changeType: CHANGE_TYPES.withdrawOverseasSite,
    labelKey: 'withdrawOverseasSite'
  },
  {
    id: 'upgrade-tonnage-band',
    changeType: CHANGE_TYPES.upgradeTonnageBand,
    labelKey: 'upgradeTonnageBand'
  }
]

const KIND_ORDER = CHANGE_KINDS.map(({ id }) => id)

// Later journeys (such as removing an ORS) add types the pages may not know
// yet; they still get a row, of their own kind.
function kindOf(changeType, selected) {
  return (
    CHANGE_KINDS.find(
      (kind) =>
        kind.changeType === changeType &&
        (kind.selected === undefined || kind.selected === (selected === true))
    ) ?? { id: changeType, labelKey: 'other' }
  )
}

const labelOf = (kind, t) =>
  t(`pages.manageChangeRequests.types.${kind.labelKey}`)

export function changeTypeLabel(changeType, t, selected = false) {
  return labelOf(kindOf(changeType, selected), t)
}

export function changeKindLabel(kindId, t) {
  const kind = CHANGE_KINDS.find(({ id }) => id === kindId) ?? {
    labelKey: 'other'
  }
  return labelOf(kind, t)
}

const kindIdOf = (row) => kindOf(row.changeType, row.selected).id

const FILTER_KEYS = 'pages.manageChangeRequests.filters'
const FILTER_STATUSES = new Set(ITEM_STATUS_ORDER)

/**
 * RA-697: a registration-only operator, with no accreditation, can only have
 * ORS updates. RA-659: and new ORSs. Neither is of an approved ORS.
 */
export function changeKindsFor({ isRegistrationOnly }) {
  return isRegistrationOnly
    ? ['new-registered-ors', 'update-registered-ors']
    : KIND_ORDER
}

const knownOrNull = (value, known) =>
  typeof value === 'string' && known.has(value) ? value : null

// `?status=` and `?type=` aren't validated by the route, so an unknown value,
// or the placeholder's empty one, just means no filter.
export function readFilters(query = {}, kinds = KIND_ORDER) {
  return {
    status: knownOrNull(query.status, FILTER_STATUSES),
    type: knownOrNull(query.type, new Set(kinds))
  }
}

export function filterItems(rows, { status, type }) {
  return rows.filter(
    (row) =>
      (!status || row.status === status) && (!type || kindIdOf(row) === type)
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
export function filterOptions({ status, type }, t, kinds = KIND_ORDER) {
  return {
    status: optionsFor(
      ITEM_STATUS_ORDER,
      status,
      t(`${FILTER_KEYS}.statusPlaceholder`),
      (value) => t(`${FILTER_KEYS}.statuses.${value}`)
    ),
    type: optionsFor(
      kinds,
      type,
      t(`${FILTER_KEYS}.typePlaceholder`),
      (value) => changeKindLabel(value, t)
    )
  }
}

const kindRank = rankIn(KIND_ORDER)

// RA-697: the dashboard shows only work in progress, so final items count for
// nothing, and a kind with only final items gets no entry.
export function summariseByKind(rows) {
  const byKind = new Map()
  for (const row of rows) {
    if (!ACTIVE_ITEM_STATUSES.has(row.status)) {
      continue
    }
    const kind = kindIdOf(row)
    const current = byKind.get(kind)
    if (!current || statusRank(row.status) < statusRank(current)) {
      byKind.set(kind, row.status)
    }
  }
  return [...byKind]
    .map(([kind, status]) => ({ kind, status }))
    .sort((a, b) => kindRank(a.kind) - kindRank(b.kind))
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

// RA-659: an In progress item is one the operator has yet to submit, so this
// list calls it Ready to submit, as the manage ORS list does. Other pages keep
// the shared In progress label.
export function itemStatusTag(status, t) {
  const tag = applicationStatusTag(status, t)
  return status === 'InProgress'
    ? { ...tag, text: t('pages.manageChangeRequests.readyToSubmitTag') }
    : tag
}
