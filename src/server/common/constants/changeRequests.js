// RA-697: the backend's in-year change request item types and statuses
// (AccreditationChangeRequest and ChangeItemStatus).
export const CHANGE_TYPES = {
  addOverseasSite: 'add-overseas-site',
  updateOverseasSite: 'update-overseas-site',
  // RA-676: withdrawing an ORS from the accreditation. Not the "Withdrawn"
  // item status, which means a cancelled item.
  withdrawOverseasSite: 'withdraw-overseas-site',
  upgradeTonnageBand: 'upgrade-tonnage-band',
  addNewOverseasSite: 'add-new-overseas-site'
}

// A site's accreditationStatus on the accreditation-changes view. A
// selected ORS is Approved, an unselected one Registered; never "Accredited".
export const SITE_ACCREDITATION_STATUSES = {
  approved: 'Approved',
  registered: 'Registered'
}

// A change request's own lifecycle status (AccreditationChangeRequest.Status).
export const REQUEST_STATUSES = {
  inProgress: 'InProgress',
  submitted: 'Submitted'
}

// An item's status (ChangeItemStatus).
export const ITEM_STATUSES = {
  queried: 'Queried',
  inProgress: 'InProgress',
  submitted: 'Submitted',
  updated: 'Updated',
  dulyMade: 'DulyMade',
  approved: 'Approved',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn'
}

// Not yet granted (Approved), refused (Rejected) or withdrawn: the item still
// holds its site, so the site is pending and cannot be added again.
export const ACTIVE_ITEM_STATUSES = new Set([
  ITEM_STATUSES.queried,
  ITEM_STATUSES.inProgress,
  ITEM_STATUSES.submitted,
  ITEM_STATUSES.updated,
  ITEM_STATUSES.dulyMade
])

// RA-697: most urgent first, so items needing the operator's input lead.
export const ITEM_STATUS_ORDER = [
  ITEM_STATUSES.queried,
  ITEM_STATUSES.inProgress,
  ITEM_STATUSES.submitted,
  ITEM_STATUSES.updated,
  ITEM_STATUSES.dulyMade,
  ITEM_STATUSES.approved,
  ITEM_STATUSES.rejected,
  ITEM_STATUSES.withdrawn
]

// RA-682: the details an update-overseas-site item proposes (the backend's
// OverseasSiteDetails), and the missing field of an update that changes
// nothing yet.
export const ORS_UPDATE_DETAIL_FIELDS = [
  'siteName',
  'addressLine1',
  'addressLine2',
  'townOrCity',
  'contactName',
  'contactEmail',
  'contactPhone',
  'repatriatedLoads'
]

export const MISSING_CHANGES = 'changes'

export function orsUpdateDetailsOf(site) {
  return Object.fromEntries(
    ORS_UPDATE_DETAIL_FIELDS.map((field) => [field, site?.[field] ?? null])
  )
}

// RA-935: an update item changes something once the backend no longer lists
// it as missing a change.
export function updateHasChanges(item) {
  return Boolean(item) && !(item.missingFields ?? []).includes(MISSING_CHANGES)
}

// RA-935: an update whose only problem is that it changes nothing.
export function onlyMissingChanges(item) {
  const missing = item?.missingFields ?? []
  return missing.length === 1 && missing[0] === MISSING_CHANGES
}

export function isOrsUpdate(item) {
  return item?.changeType === CHANGE_TYPES.updateOverseasSite
}

// RA-683: an update of a registered ORS's details, not an accredited one's.
export function isRegisteredOrsUpdate(item) {
  return isOrsUpdate(item) && item.selected !== true
}

export function isNewOrs(item) {
  return item?.changeType === CHANGE_TYPES.addNewOverseasSite
}

export function isTonnageRequest(changeRequest) {
  return Boolean(changeRequest?.tonnageBandUpgrade)
}

// RA-856: an item on the registration's draft rather than an accreditation's:
// a new ORS (approved or registered) and an update of a registered ORS. Its
// query is answered on the registration's item routes, which a
// registration-only operator can use too.
export function isRegistrationScopedOrs(item) {
  return isNewOrs(item) || isRegisteredOrsUpdate(item)
}

// AC02B (RA-856): the types whose ORS has interim sites to change in a
// response to a query: an Add registered ORS to the accreditation, and a New
// or Update approved ORS (selected). A registered-only ORS has none.
export function canChangeInterimSites(item) {
  return (
    item?.changeType === CHANGE_TYPES.addOverseasSite ||
    ((isOrsUpdate(item) || isNewOrs(item)) && item.selected === true)
  )
}

// Only adding an ORS to the accreditation is charged: a
// registered ORS or a new ORS added to it (selected, a "New
// approved ORS"). A new registered ORS is free. As the backend's IsChargeable.
export function isChargeableItem(item) {
  return (
    item?.changeType === CHANGE_TYPES.addOverseasSite ||
    (isNewOrs(item) && item.selected === true)
  )
}

// RA-676: an item withdrawing an accredited ORS, with its interim sites.
export function isOrsWithdrawal(item) {
  return item?.changeType === CHANGE_TYPES.withdrawOverseasSite
}
