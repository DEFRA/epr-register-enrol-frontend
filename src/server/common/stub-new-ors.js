// The stub accreditation-changes API's view of a new ORS (an
// add-new-overseas-site item), as the backend's ChangeRequestRules.ToView and
// NewOverseasSiteRules give it. Display only: the stub serves no new-ORS
// writes, queries or submit, so querying is always tested through a real
// submission and Case Management's real cases. Every seeded new ORS has
// answered "add it to an existing accreditation?", so addToAccreditation is
// never missing here.

import { hasValue } from './helpers/hasValue.js'
import { requiresConditionsOfExport } from './helpers/overseasSiteAnswerValidation.js'

// The backend's Effective with no ORS behind it: the answers alone.
const EFFECTIVE_FIELDS = [
  'country',
  'coordinates',
  'operationCodes',
  'conditionsOfExport',
  'baselCodes',
  'siteName',
  'addressLine1',
  'addressLine2',
  'townOrCity',
  'stateOrRegion',
  'postcode',
  'contactName',
  'contactEmail',
  'contactPhone',
  'rejectedLoadsArrangements'
]

const DETAIL_FIELDS = [
  'addressLine1',
  'townOrCity',
  'country',
  'coordinates',
  'contactName',
  'contactEmail',
  'operationCodes'
]

const isSelected = (entry) => entry.selected === true

// The backend classifies the country itself; the stub's seeded new ORSs carry
// the flags, as its ORS records do.
function besEvidenceRequired(entry, materialType) {
  const { country, conditionsOfExport } = entry.answers
  const conditionsMet =
    requiresConditionsOfExport(materialType) && conditionsOfExport === true
  return (
    isSelected(entry) &&
    hasValue(country) &&
    !entry.isEu &&
    !entry.isOecd &&
    !conditionsMet
  )
}

function missingFields(entry, materialType, besRequired) {
  const { answers } = entry
  const selected = isSelected(entry)
  return [
    ['siteName', !hasValue(entry.siteName)],
    ...DETAIL_FIELDS.map((field) => [field, !hasValue(answers[field])]),
    ['baselCodes', selected && !hasValue(answers.baselCodes)],
    [
      'rejectedLoadsArrangements',
      selected && !hasValue(answers.rejectedLoadsArrangements)
    ],
    [
      'conditionsOfExport',
      selected &&
        requiresConditionsOfExport(materialType) &&
        answers.conditionsOfExport == null
    ],
    ['besEvidence', besRequired && entry.besEvidenceUploads.length === 0]
  ]
    .filter(([, missing]) => missing)
    .map(([field]) => field)
}

export function newOrsItemView(entry, materialType) {
  const besRequired = besEvidenceRequired(entry, materialType)
  const missing = missingFields(entry, materialType, besRequired)
  return {
    siteId: entry.siteId,
    orsId: entry.orsId ?? null,
    siteName: entry.siteName,
    answers: entry.answers,
    effective: Object.fromEntries(
      EFFECTIVE_FIELDS.map((field) => [field, entry.answers[field] ?? null])
    ),
    besEvidenceRequired: besRequired,
    // RA-902: as the backend's, offered to a new ORS added to the accreditation.
    besEvidenceOffered: isSelected(entry),
    besEvidence: { besEvidenceUploads: entry.besEvidenceUploads },
    missingFields: missing,
    isComplete: missing.length === 0,
    itemId: entry.itemId,
    changeType: entry.changeType,
    status: entry.status,
    validFrom: entry.validFrom,
    withdrawnAt: entry.withdrawnAt,
    caseManagementReference: entry.caseManagementReference ?? null,
    previous: null,
    proposed: null,
    interimSiteChanges: entry.interimSiteChanges ?? [],
    query: null,
    selected: isSelected(entry),
    accreditationAnswered:
      entry.accreditationAnswered === true || isSelected(entry)
  }
}
