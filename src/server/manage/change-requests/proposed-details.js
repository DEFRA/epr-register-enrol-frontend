import { isRegisteredOrsUpdate } from '../../common/constants/changeRequests.js'

// A registered ORS's update keeps what the operator changed as the item's
// proposed details and leaves its answers empty, so its effective values are
// only the ORS's own. A cleared value is shown as cleared.
// RA-856: a response to a query on it is kept beside the proposal, as the
// item's answers, and is shown over it.
const PROPOSED_SITE_FIELDS = [
  'siteName',
  'addressLine1',
  'addressLine2',
  'townOrCity',
  'stateOrRegion',
  'postcode',
  'contactName',
  'contactEmail',
  'contactPhone',
  'repatriatedLoads'
]

const PROPOSED_EFFECTIVE_FIELDS = ['country', 'coordinates', 'operationCodes']

export const proposedOf = (item) =>
  isRegisteredOrsUpdate(item) ? (item.proposed ?? null) : null

export function withProposed({ site, effective }, item) {
  const proposed = proposedOf(item)
  if (!proposed) {
    return { site, effective }
  }
  const answers = item.answers ?? {}
  const proposedSite = { ...site }
  for (const field of PROPOSED_SITE_FIELDS) {
    proposedSite[field] = answers[field] ?? proposed[field] ?? null
  }
  const proposedEffective = { ...effective }
  for (const field of PROPOSED_EFFECTIVE_FIELDS) {
    proposedEffective[field] = proposed[field] ?? null
  }
  proposedEffective.rejectedLoadsArrangements =
    proposed.repatriatedLoads ?? null
  return {
    site: { ...proposedSite, country: proposedEffective.country },
    effective: proposedEffective
  }
}
