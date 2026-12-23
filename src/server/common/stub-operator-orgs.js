import {
  IN_YEAR_CHANGE_ORG,
  MANAGE_EXPORTER_ORG,
  NO_CHANGE_REQUESTS_ORG,
  NO_OVERSEAS_SITES_ORG,
  REAPPLY_ORGS,
  REGISTRATION_ONLY_ORG,
  IN_YEAR_UPDATE_ORG,
  IN_YEAR_MIXED_ORG,
  OVER_CARD_LIMIT_ORG,
  PAYMENT_JOURNEYS_ORG,
  PAYMENT_SCENARIO_ORGS,
  RESUME_PAY_SCOTLAND_ORG,
  STEEL_MISSING_ANSWERS_ORG,
  WITHDRAWN_ORS_ORG
} from './constants/test-orgs.js'

/**
 * Single source of truth for the stub operator's organisations.
 *
 * Each entry pairs a ReEx (URL) organisation id with the linked Defra
 * organisation id ReEx reports for it, plus a display name. Everything the stub
 * needs to authorise the operator is derived from this one array, so there is
 * no separate map to keep in sync:
 *   - STUB_DEFRA_LINKS — the /defra-link response used when the real backend is
 *     unreachable (src/server/common/persistentStubApiClient.js)
 *   - STUB_OPERATOR_RELATIONSHIPS — the operator's Defra ID relationships
 *     (src/server/auth/stub/controller.js)
 * The operator page (src/server/operator/index.njk) links to these orgs; a
 * drift-guard test asserts every org id it links to appears here.
 *
 * Numeric orgs link to themselves (ReEx id == Defra id); the ObjectId-shaped
 * test org links to a distinct UUID, mirroring the real ReEx-vs-Defra id split.
 */
// RA-512: 200 perftest orgs (60001-60100 reprocessors, 61001-61100 exporters),
// generated rather than hand-written — mirrors the fixtures generated in
// FakeOrganisationPersistence.cs's AddPerfTestReprocessors/AddPerfTestExporters.
const PERF_TEST_ORG_COUNT = 100
const PERF_TEST_REPROCESSOR_BASE_ORG_ID = 60001
const PERF_TEST_EXPORTER_BASE_ORG_ID = 61001
const PERF_TEST_NAME_PAD_WIDTH = 3

const PERF_TEST_STUB_ORGS = [
  ...Array.from({ length: PERF_TEST_ORG_COUNT }, (_, i) => {
    const orgId = PERF_TEST_REPROCESSOR_BASE_ORG_ID + i
    const name = `PerfTest Reprocessor ${String(i + 1).padStart(PERF_TEST_NAME_PAD_WIDTH, '0')}`
    return { reExOrgId: `${orgId}`, defraOrgId: `${orgId}`, name }
  }),
  ...Array.from({ length: PERF_TEST_ORG_COUNT }, (_, i) => {
    const orgId = PERF_TEST_EXPORTER_BASE_ORG_ID + i
    const name = `PerfTest Exporter ${String(i + 1).padStart(PERF_TEST_NAME_PAD_WIDTH, '0')}`
    return { reExOrgId: `${orgId}`, defraOrgId: `${orgId}`, name }
  })
]

// RA-580-2: the regression-guard test orgs (each dedicated to one spec, per
// its own comment in operator.page.js/FakeOrganisationPersistence.cs) all
// share the same reExOrgId === defraOrgId shape. Table-driven rather than
// one object literal per org, both to avoid SonarCloud's new-code
// duplication check (adding org 50017 the long-hand way pushed eight
// near-identical blocks over the threshold) and because it's the same
// pattern PERF_TEST_STUB_ORGS below already uses for the same reason.
const NUMBERED_TEST_ORGS = [
  ['50011', 'APPDEV RECYCLING LIMITED'],
  ['50012', 'Withdrawn Application Test Co'],
  ['50013', 'Interim Site Test Exports Ltd'],
  ['50014', 'ORS Fee Test Exports Ltd'],
  ['50015', 'Exporter Accreditation Test Exports Ltd'],
  ['50016', 'Section Lock Test Recycling Ltd'],
  ['50017', 'Coordinate Precision Test Exports Ltd'],
  [String(MANAGE_EXPORTER_ORG.orgId), MANAGE_EXPORTER_ORG.orgName],
  // RA-492: in-year add-ORS journey tests.
  [String(IN_YEAR_CHANGE_ORG.orgId), IN_YEAR_CHANGE_ORG.orgName],
  // RA-697: the in-year change request pages' empty states.
  [String(NO_CHANGE_REQUESTS_ORG.orgId), NO_CHANGE_REQUESTS_ORG.orgName],
  // RA-697: the registration-only manage pages.
  [String(REGISTRATION_ONLY_ORG.orgId), REGISTRATION_ONLY_ORG.orgName],
  // RA-697, RA-814: the overseas-sites page's empty state.
  [String(NO_OVERSEAS_SITES_ORG.orgId), NO_OVERSEAS_SITES_ORG.orgName],
  // RA-806: exporters whose registration status comes only from the stub
  // ReEx (approved and created), for the fe-tests' RA-806 spec. The backend's
  // FakeOrganisationPersistence defines the same orgs, and the fe-tests
  // fixture test/fixtures/reex-registration-status-orgs.js uses them: keep
  // all three in step.
  ['50023', 'RA-806 Approved Exporter Ltd'],
  ['50024', 'RA-806 Created Exporter Ltd'],
  // RA-682: the in-year ORS update journey.
  [String(IN_YEAR_UPDATE_ORG.orgId), IN_YEAR_UPDATE_ORG.orgName],
  // RA-600: a mixed in-year change, paid adds and free updates.
  [String(IN_YEAR_MIXED_ORG.orgId), IN_YEAR_MIXED_ORG.orgName],
  // RA-600, RA-934: more ORSs than the £50,000 card limit covers.
  [String(OVER_CARD_LIMIT_ORG.orgId), OVER_CARD_LIMIT_ORG.orgName],
  // RA-812: decided ORS withdrawals.
  [String(WITHDRAWN_ORS_ORG.orgId), WITHDRAWN_ORS_ORG.orgName],
  // RA-600: payment journeys, again and again.
  [String(PAYMENT_JOURNEYS_ORG.orgId), PAYMENT_JOURNEYS_ORG.orgName],
  // RA-932: resume-to-pay, Scotland (SEPA): no card payments.
  [String(RESUME_PAY_SCOTLAND_ORG.orgId), RESUME_PAY_SCOTLAND_ORG.orgName],
  // RA-935: approved ORSs lacking answers an update must add (steel).
  [String(STEEL_MISSING_ANSWERS_ORG.orgId), STEEL_MISSING_ANSWERS_ORG.orgName],
  // RA-600: one org per manual payment test scenario.
  ...PAYMENT_SCENARIO_ORGS.map(({ orgId, orgName }) => [
    String(orgId),
    orgName
  ]),
  // RA-765: the manage page's apply banner cases.
  ...REAPPLY_ORGS.map(({ orgId, orgName }) => [String(orgId), orgName])
].map(([id, name]) => ({ reExOrgId: id, defraOrgId: id, name }))

// defraOrgId is a Defra ID organisation id — a string (a UUID in production).
// The numeric-looking ids below are kept readable for the pure-stub orgs; the
// ObjectId-shaped org uses a real-shaped UUID to exercise the ReEx-id != Defra-id
// case. Both are strings, matching the backend's string contract.
export const STUB_OPERATOR_ORGS = [
  { reExOrgId: '50001', defraOrgId: '50001', name: 'NEWDEV RECYCLING LIMITED' },
  { reExOrgId: '50002', defraOrgId: '50002', name: 'Beta Recycling Co' },
  { reExOrgId: '50003', defraOrgId: '50003', name: 'Delta Green Ltd' },
  { reExOrgId: '50004', defraOrgId: '50004', name: 'Stub Org 50004' },
  { reExOrgId: '50005', defraOrgId: '50005', name: 'Stub Org 50005' },
  { reExOrgId: '50006', defraOrgId: '50006', name: 'Stub Org 50006' },
  { reExOrgId: '50007', defraOrgId: '50007', name: 'Stub Org 50007' },
  { reExOrgId: '50008', defraOrgId: '50009', name: 'Stub Org 50008' },
  ...NUMBERED_TEST_ORGS,
  {
    reExOrgId: '6a2fcd74e16883c137d01188',
    defraOrgId: '67b9e8fc-2235-431a-a7b9-80663c81b6ff',
    name: 'Bednar - Frami Limited xTklApuT'
  },
  {
    reExOrgId: '6a69d66bd38ef6a70dbbd4da',
    defraOrgId: '0e3eab83-7dcc-4496-81dd-d758de221aab',
    name: 'Prosacco, Goodwin-Effertz and Huel-Gutmann Limited sxURMuxt'
  },
  // RA-512: perftest stub orgs, generated (not hand-written).
  ...PERF_TEST_STUB_ORGS
]

// ReEx org id -> linked Defra org id.
export const STUB_DEFRA_LINKS = Object.fromEntries(
  STUB_OPERATOR_ORGS.map((org) => [org.reExOrgId, org.defraOrgId])
)

// Defra ID relationship strings: `relationshipId:organisationId:organisationName`.
export const STUB_OPERATOR_RELATIONSHIPS = STUB_OPERATOR_ORGS.map(
  (org) => `stub-rel-${org.defraOrgId}:${org.defraOrgId}:${org.name}`
)

// The relationship the stub operator is currently acting under (the first org).
export const STUB_OPERATOR_CURRENT_RELATIONSHIP_ID = `stub-rel-${STUB_OPERATOR_ORGS[0].defraOrgId}`
