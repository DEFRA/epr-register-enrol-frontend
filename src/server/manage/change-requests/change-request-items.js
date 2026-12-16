import {
  CHANGE_TYPES,
  ITEM_STATUS_ORDER,
  isNewOrs
} from '../../common/constants/changeRequests.js'
import {
  APPLICATION_STATUS_TAGS,
  applicationStatusTag
} from '../../common/constants/applicationStatusTags.js'
import { proposedOf } from './proposed-details.js'
import { isItemForSite } from '../../common/helpers/changeRequestSite.js'
import { orsAddressLine } from '../../common/helpers/orsAddress.js'

// RA-697: screens read each item's own type and status, never the request's,
// because one request's ORS items are decided separately.

// RA-875: the item's own charge, as the backend works it out, so its pricing
// rules live there alone. A free item's is 0. RA-497: a tonnage band
// upgrade's is its charge's total.
const chargeOf = (item) => {
  const pence = item.chargePence ?? item.charge?.totalPence
  return pence > 0 ? pence : null
}

function rowFor(request, item, site) {
  return {
    itemId: item.itemId,
    requestId: request.requestId,
    submissionReference: request.submissionReference ?? null,
    chargePence: chargeOf(item),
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
    // RA-497: a tonnage band upgrade’s row names the band it asks for.
    ...(request.tonnageBandUpgrade
      ? [
          rowFor(request, request.tonnageBandUpgrade, {
            ...TONNAGE_ROW_SITE,
            requestedBand: request.tonnageBandUpgrade.requestedBand ?? null
          })
        ]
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

export const newestSubmittedFirst = (a, b) =>
  (Date.parse(b.submittedAt) || 0) - (Date.parse(a.submittedAt) || 0)

/**
 * RA-875: the submission reference of every submitted request, finished or
 * not, newest submitted first. A draft has none until it is submitted.
 */
export function submissionReferences(requests) {
  return [
    ...new Set(
      requests
        .filter((request) => request.submittedAt && request.submissionReference)
        .sort(newestSubmittedFirst)
        .map((request) => request.submissionReference)
    )
  ]
}

// `?status=`, `?type=` and `?reference=` aren't validated by the route, so an
// unknown value, or the placeholder's empty one, just means no filter.
export function readFilters(query = {}, kinds = KIND_ORDER, references = []) {
  return {
    status: knownOrNull(query.status, FILTER_STATUSES),
    type: knownOrNull(query.type, new Set(kinds)),
    reference: knownOrNull(query.reference, new Set(references))
  }
}

export function filterItems(rows, { status, type, reference }) {
  return rows.filter(
    (row) =>
      (!status || row.status === status) &&
      (!type || kindIdOf(row) === type) &&
      (!reference || row.submissionReference === reference)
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
export function filterOptions(
  { status, type, reference },
  t,
  kinds = KIND_ORDER,
  references = []
) {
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
    ),
    reference: optionsFor(
      references,
      reference,
      t(`${FILTER_KEYS}.referencePlaceholder`),
      (value) => value
    )
  }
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

// RA-659: an In progress item is one the operator has yet to submit. RA-875:
// Case Management calls that Draft, so every in-year change page does
// too. Other applications keep the shared In progress label.
export function itemStatusTag(status, t) {
  const tag = applicationStatusTag(status, t)
  return status === 'InProgress'
    ? {
        text: t('pages.manageChangeRequests.draftTag'),
        classes: APPLICATION_STATUS_TAGS.Draft.tagClass
      }
    : tag
}
