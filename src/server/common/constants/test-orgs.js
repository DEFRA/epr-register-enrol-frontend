import { yearSuffix } from '../helpers/currentYear.js'

// RA-425: organisations the test-only operator page links to, shared with the
// stub API that serves them locally.

// The frontend stub's Delta Green accreditation is glass; the backend's dev
// seeds (DevAccreditationHistorySeedService) approve it for plastic.
export const DELTA_GREEN_ORG_ID = 50003
export const DELTA_GREEN_REGISTRATION_ID = 'aaa000000000000000050003'

// The backend's DevExporterOrg (DevSeed/DevExporterOrg.cs) defines the same
// orgs, with the exporter registration and (RA-697) org 50018's reprocessor
// registration, and the fe-tests fixtures (test/fixtures/manage-exporter-org.js
// and in-year-change-org.js) use the same ids: keep all three in step. The
// other registrations are stub-only.
export const MANAGE_EXPORTER_ORG = {
  orgId: 50018,
  orgName: 'Manage Accreditation Test Ltd',
  registrationId: 'aaa000000000000000050018',
  material: 'plastic'
}
// The same org's reprocessor registration.
export const MANAGE_EXPORTER_ORG_REPROCESSOR = {
  ...MANAGE_EXPORTER_ORG,
  registrationId: 'bbb000000000000000050018',
  material: 'glass'
}
// Error paths: Approved current-year accreditations whose registration is
// Created, or has no registration record at all.
export const MANAGE_EXPORTER_ORG_CREATED_REGISTRATION_ID =
  'ccc000000000000000050018'
export const MANAGE_EXPORTER_ORG_MISSING_REGISTRATION_ID =
  'ddd000000000000000050018'

// RA-492: the in-year "add a registered ORS" journey's own exporter, so
// RA-425's org above keeps its data. The backend's dev seed defines the same
// org and registration: keep the two in step.
export const IN_YEAR_CHANGE_ORG = {
  orgId: 50019,
  orgName: 'In-Year Change Exports Ltd',
  registrationId: 'aaa000000000000000050019',
  material: 'plastic'
}

// RA-697: an Approved exporter with no in-year change requests, for the
// change request pages' empty states.
export const NO_CHANGE_REQUESTS_ORG = {
  orgId: 50020,
  orgName: 'No Change Requests Ltd',
  registrationId: 'aaa000000000000000050020',
  material: 'plastic'
}

// RA-697: an Approved exporter registration with no accreditation in any year,
// for the registration-only manage pages. Same material as org 50020.
export const REGISTRATION_ONLY_ORG = {
  orgId: 50021,
  orgName: 'Registration Only Exports Ltd',
  registrationId: 'aaa000000000000000050021',
  material: 'plastic'
}

// RA-697: registered with no accreditation and no registered ORSs, for the
// overseas-sites page's empty state.
export const NO_OVERSEAS_SITES_ORG = {
  orgId: 50022,
  orgName: 'No Overseas Sites Exports Ltd',
  registrationId: 'aaa000000000000000050022',
  material: 'plastic'
}

// RA-682: the in-year ORS update journey's exporter. The backend's
// DevExporterOrg.InYearUpdate and the fe-tests fixture define the same org.
export const IN_YEAR_UPDATE_ORG = {
  orgId: 50025,
  orgName: 'In-Year Update Exports Ltd',
  registrationId: 'aaa000000000000000050025',
  material: 'plastic'
}

const REGISTRATION_ORG_ID_DIGITS = 21

// RA-765: one exporter for each case of the manage page's apply banner. Each
// application's year is an offset from the clock's (Y), as the backend's
// DevExporterOrg.Applications are. The fe-tests fixture
// test/fixtures/reapply-orgs.js uses the same orgs: keep all three in step.
const reapplyOrg = (org) => ({
  ...org,
  registrationId: `aaa${String(org.orgId).padStart(REGISTRATION_ORG_ID_DIGITS, '0')}`,
  material: 'plastic'
})

// Approved Y-1: the banner offers Y.
export const REAPPLY_CURRENT_YEAR_ORG = reapplyOrg({
  orgId: 50026,
  orgName: 'Reapply Current Year Ltd',
  postcode: 'IP3 0AA',
  applications: [{ yearOffset: -1, status: 'Approved' }]
})

// Approved Y, Submitted Y+1: no banner.
export const APPLIED_NEXT_YEAR_ORG = reapplyOrg({
  orgId: 50027,
  orgName: 'Applied Next Year Ltd',
  postcode: 'IP3 0AB',
  applications: [
    { yearOffset: 0, status: 'Approved' },
    { yearOffset: 1, status: 'Submitted' }
  ]
})

// Approved Y, Rejected Y+1: the banner offers Y+1, whose apply page shows the
// refused application with "start new".
export const REFUSED_NEXT_YEAR_ORG = reapplyOrg({
  orgId: 50028,
  orgName: 'Refused Next Year Ltd',
  postcode: 'IP3 0AD',
  applications: [
    { yearOffset: 0, status: 'Approved' },
    { yearOffset: 1, status: 'Rejected' }
  ]
})

// Approved Y-2 (lapsed): the banner offers Y.
export const LAPSED_ACCREDITATION_ORG = reapplyOrg({
  orgId: 50029,
  orgName: 'Lapsed Accreditation Ltd',
  postcode: 'IP3 0AE',
  applications: [{ yearOffset: -2, status: 'Approved' }]
})

export const REAPPLY_ORGS = [
  REAPPLY_CURRENT_YEAR_ORG,
  APPLIED_NEXT_YEAR_ORG,
  REFUSED_NEXT_YEAR_ORG,
  LAPSED_ACCREDITATION_ORG
]

// RA-600: a mixed in-year change, paid adds and free updates in one
// request. The backend's DevExporterOrg.InYearMixed defines the same org.
export const IN_YEAR_MIXED_ORG = {
  orgId: 50042,
  orgName: 'In-Year Mixed Exports Ltd',
  registrationId: 'aaa000000000000000050042',
  material: 'plastic'
}

// RA-812: decided ORS withdrawals, one granted (its ORS withdrawn from the
// accreditation) and one refused. The backend's DevExporterOrg.WithdrawnOrs
// and the fe-tests fixture define the same org; the stub has no accreditation
// for it.
export const WITHDRAWN_ORS_ORG = {
  orgId: 50050,
  orgName: 'Withdrawn Sites Exports Ltd',
  registrationId: 'aaa000000000000000050050',
  material: 'plastic'
}

// RA-600, RA-934: 153 registered ORSs (£50,184), more than the £50,000 card
// limit covers.
// The backend's DevExporterOrg.OverCardLimit defines the same org.
export const OVER_CARD_LIMIT_ORG = {
  orgId: 50043,
  orgName: 'Over Limit Exports Ltd',
  registrationId: 'aaa000000000000000050043',
  material: 'plastic'
}

// RA-600: twenty registered ORSs to run the payment journeys again and again,
// and (RA-934) a block of 153 more to take a change over the £50,000 card limit.
// The backend's DevExporterOrg.PaymentJourneys defines the same org.
export const PAYMENT_JOURNEYS_ORG = {
  orgId: 50044,
  orgName: 'Payment Journeys Exports Ltd',
  registrationId: 'aaa000000000000000050044',
  material: 'plastic'
}

// RA-932: a Scotland (SEPA) exporter for fe-tests' resume-to-pay spec: SEPA
// takes no card payments, so a resumed payment goes straight to bank
// transfer. The backend's DevExporterOrg.ResumePayScotland and the fe-tests
// fixture define the same org: keep all three in step. Not a payment
// scenario, so the payment test data script never resets it.
export const RESUME_PAY_SCOTLAND_ORG = {
  orgId: 50051,
  orgName: 'Resume Pay Scotland Ltd',
  registrationId: 'aaa000000000000000050051',
  material: 'plastic',
  agency: 'S'
}

// RA-935: the one steel exporter, whose approved ORSs lack answers an update
// must add (conditions of export; R-codes and Basel codes too), as a Re/Ex
// import leaves them. The backend's DevExporterOrg.SteelMissingAnswers and the
// fe-tests fixture define the same org: keep all three in step. Reached by URL
// (/manage/50052/R<YY>EX0500520001ST/Steel), not from the operator page.
export const STEEL_MISSING_ANSWERS_ORG = {
  orgId: 50052,
  orgName: 'Steel Missing Answers Exports Ltd',
  registrationId: 'aaa000000000000000050052',
  material: 'steel'
}

const EXPLORATORY =
  'exploratory: 5 accredited and 5 registered ORSs, nothing raised'

// RA-600: manual test orgs, one per payment scenario. The backend's
// DevExporterOrg.PaymentScenarios defines the same orgs.
export const PAYMENT_SCENARIO_ORGS = [
  {
    orgId: 50030,
    orgName: 'Pay Test A One Paid Card Ltd',
    scenario: 'A: 1 paid change, to pay by card'
  },
  {
    orgId: 50031,
    orgName: 'Pay Test B One Paid Bank Ltd',
    scenario: 'B: 1 paid change, to pay by bank transfer'
  },
  {
    orgId: 50032,
    orgName: 'Pay Test C One Free Ltd',
    scenario:
      'C: 1 free change, made but not submitted: submit it and see there is no payment step'
  },
  {
    orgId: 50033,
    orgName: 'Pay Test D Mixed Card Ltd',
    scenario: 'D: 5 paid and 3 free changes, to pay by card'
  },
  {
    orgId: 50034,
    orgName: 'Pay Test E Mixed Bank Ltd',
    scenario: 'E: 5 paid and 3 free changes, to pay by bank transfer'
  },
  {
    orgId: 50035,
    orgName: 'Pay Test F Over Limit Ltd',
    scenario: 'F: 153 paid changes, over the £50,000 card limit'
  },
  {
    orgId: 50036,
    orgName: 'Pay Test G Direct Card Ltd',
    scenario:
      'G: nothing raised yet, 5 accredited and 5 registered ORSs, to pay by card'
  },
  {
    orgId: 50037,
    orgName: 'Pay Test H Direct Bank Ltd',
    scenario:
      'H: nothing raised yet, 5 accredited and 5 registered ORSs, to pay by bank transfer'
  },
  // One per regulator: GOV.UK Pay takes cards for the EA and NRW only, so
  // SEPA and NIEA are bank transfer only.
  {
    orgId: 50038,
    orgName: 'Pay Test I England Ltd',
    scenario:
      'I: England (EA), 2 paid and 1 free change, card or bank transfer',
    agency: 'E'
  },
  {
    orgId: 50039,
    orgName: 'Pay Test J Wales Ltd',
    scenario: 'J: Wales (NRW), 2 paid and 1 free change, card or bank transfer',
    agency: 'W'
  },
  {
    orgId: 50040,
    orgName: 'Pay Test K Scotland Ltd',
    scenario:
      'K: Scotland (SEPA), 2 paid and 1 free change, bank transfer only',
    agency: 'S'
  },
  {
    orgId: 50041,
    orgName: 'Pay Test L Northern Ireland Ltd',
    scenario:
      'L: Northern Ireland (NIEA), 2 paid and 1 free change, bank transfer only',
    agency: 'N'
  },
  // Nothing raised: for general exploratory testing, across all four
  // regulators.
  {
    orgId: 50045,
    orgName: 'Explore Test M England Ltd',
    scenario: `M: England (EA), ${EXPLORATORY}`,
    agency: 'E'
  },
  {
    orgId: 50046,
    orgName: 'Explore Test N England Ltd',
    scenario: `N: England (EA), ${EXPLORATORY}`,
    agency: 'E'
  },
  {
    orgId: 50047,
    orgName: 'Explore Test O Wales Ltd',
    scenario: `O: Wales (NRW), ${EXPLORATORY}`,
    agency: 'W'
  },
  {
    orgId: 50048,
    orgName: 'Explore Test P Scotland Ltd',
    scenario: `P: Scotland (SEPA), ${EXPLORATORY}`,
    agency: 'S'
  },
  {
    orgId: 50049,
    orgName: 'Explore Test Q Northern Ireland Ltd',
    scenario: `Q: Northern Ireland (NIEA), ${EXPLORATORY}`,
    agency: 'N'
  }
].map((org) => ({
  agency: 'E',
  ...org,
  registrationId: `aaa0000000000000000${org.orgId}`,
  material: 'plastic'
}))

// The backend dev seed's accreditation application id for the year: "a" for
// an exporter or "b" for org 50018's reprocessor, the year, then the org id
// padded to 19 digits (DevExporterAccreditationSeedService.ApplicationIdFor).
const SEEDED_ORG_ID_DIGITS = 19

export function seededApplicationId(prefix, year, orgId) {
  return `${prefix}${year}${String(orgId).padStart(SEEDED_ORG_ID_DIGITS, '0')}`
}

// RA-739: the registration numbers in these orgs' /manage URLs. They follow
// the clock, as the backend's dev seed numbers (DevExporterOrg's
// RegistrationNumberFor) and the fe-tests fixtures do: keep the three in step.
// `agency` is the regulator's letter: E, W, S or N.
export function exporterRegistrationNumber(
  year,
  orgId = MANAGE_EXPORTER_ORG.orgId,
  agency = 'E'
) {
  return `R${yearSuffix(year)}${agency}X0${orgId}0001PL`
}

export function reprocessorRegistrationNumber(year) {
  return `R${yearSuffix(year)}ER0500180002GR`
}

export function createdRegistrationNumber(year) {
  return `R${yearSuffix(year)}ER0500180003WO`
}

export function missingRegistrationNumber(year) {
  return `R${yearSuffix(year)}ER0500180004WO`
}
