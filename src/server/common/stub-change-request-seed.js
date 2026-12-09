// RA-697: the change requests the backend's dev seed (DevChangeRequestSeedService)
// gives org 50018's current-year accreditations, which the change-request stub
// starts with: every item status and type for the exporter, and tonnage band
// upgrades only for the reprocessor. Same ids, references and dates as the
// backend's, so the pages read the same in stub mode; keep the two in step.
// Org 50019 (RA-492's) and org 50020 (the empty states') have none. Org 50021
// (registration only) has five registration-only ORS updates on its registered
// ORSs, one item each and none In progress. Org 50018's exporter registration
// also has one registration-only ORS update, which its accreditation's view
// merges in. Org 50018's exporter also has new ORSs, which the
// backend's seed does not: see NEW_ORS_REQUESTS.

import { CHANGE_TYPES, ITEM_STATUSES } from './constants/changeRequests.js'
import { yearSuffix } from './helpers/currentYear.js'
import {
  MANAGE_EXPORTER_ORG,
  REGISTRATION_ONLY_ORG,
  seededApplicationId
} from './constants/test-orgs.js'

const {
  addOverseasSite: ADD,
  addNewOverseasSite: NEW_ORS,
  updateOverseasSite: UPDATE,
  withdrawOverseasSite: WITHDRAW,
  upgradeTonnageBand: TONNAGE
} = CHANGE_TYPES
const {
  queried: QUERIED,
  inProgress: IN_PROGRESS,
  submitted: SUBMITTED,
  updated: UPDATED,
  dulyMade: DULY_MADE,
  approved: APPROVED,
  rejected: REJECTED,
  withdrawn: WITHDRAWN
} = ITEM_STATUSES

const SUBMITTED_HOURS_AFTER_CREATION = 2
const MS_PER_HOUR = 3_600_000
const ID_ORG_DIGITS = 6
const ID_REQUEST_DIGITS = 6
const ID_ITEM_DIGITS = 4
const REFERENCE_REQUEST_DIGITS = 3

const QUERY_NOTE =
  'Please confirm the site contact details and upload evidence of broadly equivalent standards.'

const SUBMITTER = {
  fullName: 'Sam Patel',
  jobTitle: 'Director',
  email: 'sam.patel@example.com'
}

const ors = (orsId, status, validFrom = null, withdrawnAt = null) => ({
  orsId,
  status,
  validFrom,
  withdrawnAt
})

const band = (requestedBand, status, validFrom = null) => ({
  requestedBand,
  status,
  validFrom,
  withdrawnAt: null
})

// Stub only, as the backend's dev seed has no new ORSs, so stub
// mode shows a New approved ORS and a New registered ORS both Submitted and In
// progress (display only: see stub-new-ors.js). A new ORS is on no ORS record
// until it is granted, so its details are its answers, its siteId the
// backend's negative placeholder (NextNewSiteId), and its ORS id given at
// submit, after the registration's 001 to 004. isEu and isOecd stand in for
// the backend's country classification.
const NEW_APPROVED_ORS_SITE_ID = -1
const NEW_REGISTERED_ORS_SITE_ID = -2

const newOrs = (status, siteId, details) => ({
  status,
  siteId,
  newOrs: details
})

function newOrsAnswers(siteName, answers) {
  return {
    siteName,
    addressLine2: null,
    stateOrRegion: null,
    postcode: null,
    contactPhone: null,
    operationCodes: ['R3'],
    baselCodes: null,
    rejectedLoadsArrangements: null,
    conditionsOfExport: null,
    ...answers
  }
}

// selected: a New approved ORS; not: a New registered ORS, answered No.
function newOrsDetails(siteName, { orsId = null, selected, flags, answers }) {
  return () => ({
    orsId,
    siteName,
    selected,
    accreditationAnswered: true,
    ...flags,
    answers: newOrsAnswers(siteName, answers),
    besEvidenceUploads: [],
    interimSiteChanges: []
  })
}

const OUTSIDE_EU_AND_OECD = { isEu: false, isOecd: false }
const IN_EU_AND_OECD = { isEu: true, isOecd: true }

// A New approved ORS outside the EU and OECD: BES evidence and an interim site.
function newApprovedOrs(siteName, { orsId, answers, besFile, interimSite }) {
  const details = newOrsDetails(siteName, {
    orsId,
    selected: true,
    flags: OUTSIDE_EU_AND_OECD,
    answers: {
      baselCodes: ['B3011'],
      rejectedLoadsArrangements: "Returned to the UK at the exporter's cost.",
      ...answers
    }
  })
  return ({ on, id, year }) => ({
    ...details(),
    besEvidenceUploads: [
      {
        fileId: id('b'),
        filename: besFile,
        scanStatus: 'Clean',
        besEvidenceValidFromDate: on('01-15'),
        besEvidenceExpiryDate: new Date(
          `${year + 1}-01-14T09:00:00Z`
        ).toISOString()
      }
    ],
    interimSiteChanges: [
      {
        changeId: id('c'),
        action: 'add',
        interimSiteId: null,
        previous: null,
        proposed: {
          addressLine2: null,
          stateOrRegion: null,
          postcode: null,
          operationCodes: ['R13'],
          ...interimSite
        }
      }
    ]
  })
}

const SUBMITTED_NEW_APPROVED_ORS = newApprovedOrs(
  'Klang Polymer Recovery Sdn Bhd',
  {
    orsId: '005',
    answers: {
      addressLine1: '22 Jalan Perusahaan',
      townOrCity: 'Port Klang',
      stateOrRegion: 'Selangor',
      postcode: '42000',
      country: 'Malaysia',
      coordinates: '3.000000, 101.390000',
      contactName: 'Mei Ling Tan',
      contactEmail: 'meiling.tan@example.com',
      contactPhone: '+60 4 123 4567'
    },
    besFile: 'klang-bes-evidence.pdf',
    interimSite: {
      siteName: 'Singapore Transfer Terminal',
      country: 'Singapore',
      addressLine1: '3 Pasir Panjang Road',
      townOrCity: 'Singapore',
      contactName: 'Wei Jie Lim',
      contactEmail: 'weijie.lim@example.com',
      contactPhone: '+65 6123 4567'
    }
  }
)

const SUBMITTED_NEW_REGISTERED_ORS = newOrsDetails('Bordeaux Plastiques SAS', {
  orsId: '006',
  selected: false,
  flags: IN_EU_AND_OECD,
  answers: {
    addressLine1: '30 Quai de Bacalan',
    townOrCity: 'Bordeaux',
    postcode: '33300',
    country: 'France',
    coordinates: '44.860000, -0.550000',
    contactName: 'Claire Martin',
    contactEmail: 'claire.martin@example.com'
  }
})

const IN_PROGRESS_NEW_APPROVED_ORS = newApprovedOrs(
  'Surabaya Plastic Recovery PT',
  {
    answers: {
      addressLine1: '7 Jalan Rungkut Industri',
      townOrCity: 'Surabaya',
      stateOrRegion: 'East Java',
      country: 'Indonesia',
      coordinates: '-7.330000, 112.770000',
      contactName: 'Budi Santoso',
      contactEmail: 'budi.santoso@example.com'
    },
    besFile: 'surabaya-bes-evidence.pdf',
    interimSite: {
      siteName: 'Jakarta Port Storage',
      country: 'Indonesia',
      addressLine1: '12 Jalan Pelabuhan',
      townOrCity: 'Jakarta',
      contactName: 'Siti Rahma',
      contactEmail: 'siti.rahma@example.com',
      contactPhone: '+62 21 123 4567'
    }
  }
)

const IN_PROGRESS_NEW_REGISTERED_ORS = newOrsDetails('Valencia Reciclaje SL', {
  selected: false,
  flags: IN_EU_AND_OECD,
  answers: {
    addressLine1: '15 Calle del Puerto',
    townOrCity: 'Valencia',
    country: 'Spain',
    coordinates: '39.450000, -0.320000',
    contactName: 'Lucia Garcia',
    contactEmail: 'lucia.garcia@example.com'
  }
})

// Numbered after the refused withdrawal, so no seeded id moves.
const NEW_ORS_REQUESTS = [
  [
    NEW_ORS,
    '09-12',
    [
      newOrs(SUBMITTED, NEW_APPROVED_ORS_SITE_ID, SUBMITTED_NEW_APPROVED_ORS),
      newOrs(
        SUBMITTED,
        NEW_REGISTERED_ORS_SITE_ID,
        SUBMITTED_NEW_REGISTERED_ORS
      )
    ]
  ]
]

// [changeType, 'MM-DD' created, items], oldest first. Dates are 'MM-DD' in
// the accreditation's year, at 09:00 UTC. RA-697: Dragon's withdrawn New ORS
// accreditation has no validFrom, as its site is registered only.
const EXPORTER_REQUESTS = [
  [
    UPDATE,
    '02-03',
    [ors('001', APPROVED, '03-02'), ors('002', APPROVED, '03-02')]
  ],
  [ADD, '02-20', [ors('004', REJECTED)]],
  [TONNAGE, '03-10', [band('UpTo5000', APPROVED, '04-01')]],
  [ADD, '04-06', [ors('004', WITHDRAWN, null, '06-15')]],
  [UPDATE, '05-12', [ors('003', REJECTED)]],
  [UPDATE, '06-02', [ors('001', WITHDRAWN, '06-22', '07-10')]],
  [TONNAGE, '06-25', [band('Over10000', REJECTED)]],
  [UPDATE, '07-14', [ors('001', QUERIED), ors('002', SUBMITTED)]],
  [UPDATE, '08-20', [ors('003', UPDATED)]],
  [TONNAGE, '09-08', [band('UpTo10000', DULY_MADE)]],
  // The new ORSs are stub only; the backend's draft has 004's alone.
  [
    ADD,
    '10-01',
    [
      ors('004', IN_PROGRESS),
      newOrs(
        IN_PROGRESS,
        NEW_APPROVED_ORS_SITE_ID,
        IN_PROGRESS_NEW_APPROVED_ORS
      ),
      newOrs(
        IN_PROGRESS,
        NEW_REGISTERED_ORS_SITE_ID,
        IN_PROGRESS_NEW_REGISTERED_ORS
      )
    ]
  ]
]

const REPROCESSOR_REQUESTS = [
  [TONNAGE, '03-03', [band('UpTo5000', APPROVED, '04-01')]],
  [TONNAGE, '05-19', [band('Over10000', REJECTED)]],
  [TONNAGE, '08-04', [band('UpTo10000', SUBMITTED)]]
]

const REGISTRATION_ONLY_REQUESTS = [
  [UPDATE, '02-10', [ors('001', REJECTED)]],
  [UPDATE, '03-15', [ors('004', APPROVED, '04-20')]],
  [UPDATE, '05-06', [ors('003', DULY_MADE)]],
  [UPDATE, '06-18', [ors('002', QUERIED)]],
  [UPDATE, '08-25', [ors('001', SUBMITTED)]]
]

// RA-697 task 014: org 50018's exporter registration's, on Dragon (registered
// only). Keyed by the ORS id's integer value, as every registration-only item
// is, and Refused, as Dragon's draft is its one active item. Numbered after
// the exporter's requests.
const DRAGON = { siteId: 4, orsId: '004', siteName: 'Dragon Recyclers' }
const ACCREDITED_EXPORTER_REGISTRATION_ONLY_REQUESTS = [
  [UPDATE, '09-15', [ors('004', REJECTED)]]
]

// RA-676: the exporter accreditation's refused ORS withdrawal, on ORS 003. A
// refusal leaves the ORS approved. Numbered after the registration-only
// request above, so the ids of the requests before it don't move.
const ACCREDITED_EXPORTER_WITHDRAWAL_REQUESTS = [
  [WITHDRAW, '04-20', [ors('003', REJECTED)]]
]

const pad = (value, digits) => String(value).padStart(digits, '0')

// As the backend's FixedId, e.g. 00002026-0000-0001-a000-050018000001.
function fixedId(year, orgId, side, request, item) {
  return `0000${year}-0000-${pad(item, ID_ITEM_DIGITS)}-${side}000-${pad(orgId, ID_ORG_DIGITS)}${pad(request, ID_REQUEST_DIGITS)}`
}

function seedItem(item, index, { target, side, number, changeType, on }) {
  const { year, orgId } = target
  const fields = {
    itemId: fixedId(year, orgId, side, number, index + 1),
    changeType,
    status: item.status,
    validFrom: on(item.validFrom),
    withdrawnAt: on(item.withdrawnAt)
  }
  if (item.requestedBand) {
    return { ...fields, requestedBand: item.requestedBand }
  }
  if (item.newOrs) {
    const id = (kind) => fixedId(year, orgId, kind, number, index + 1)
    return {
      ...fields,
      changeType: NEW_ORS,
      siteId: item.siteId,
      ...item.newOrs({ on, id, year })
    }
  }
  const site = target.sites.find((candidate) => candidate.orsId === item.orsId)
  return {
    ...fields,
    siteId: site.siteId,
    orsId: site.orsId,
    siteName: site.siteName,
    // RA-659: as the backend's view: an update's ORS's own flag, which is
    // false on a registration's ORSs and true unless unselected on an
    // accreditation's.
    selected:
      changeType === UPDATE &&
      !target.registrationOnly &&
      site.selected !== false
  }
}

function buildRequest(target, side, number, [changeType, created, items]) {
  const { year, orgId } = target
  const on = (date) =>
    date ? new Date(`${year}-${date}T09:00:00Z`).toISOString() : null
  const seeded = items.map((item, index) => {
    const built = seedItem(item, index, {
      target,
      side,
      number,
      changeType,
      on
    })
    // RA-698: a Queried item carries the regulator's note, as the backend's seed gives it.
    if (item.status === QUERIED) {
      built.query = { queryNote: QUERY_NOTE, raisedAt: on('08-01') }
    }
    return built
  })
  const draft = seeded.some((item) => item.status === IN_PROGRESS)
  // Mirrors the backend seed, so fe-tests find the same references either way.
  const submissionReference = draft
    ? null
    : `CR${yearSuffix(year)}${pad(orgId, ID_ORG_DIGITS)}${side.toUpperCase()}${pad(number, REFERENCE_REQUEST_DIGITS)}`
  for (const [index, item] of seeded.entries()) {
    item.caseManagementReference = submissionReference
      ? `${submissionReference}-${index + 1}`
      : null
  }
  const createdAt = on(created)
  const submittedAt = draft
    ? null
    : new Date(
        Date.parse(createdAt) + SUBMITTED_HOURS_AFTER_CREATION * MS_PER_HOUR
      ).toISOString()
  const updatedAt = [
    submittedAt,
    ...seeded.flatMap((item) => [item.validFrom, item.withdrawnAt])
  ]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
    .at(-1)
  return {
    requestId: fixedId(year, orgId, side, number, 0),
    status: draft ? IN_PROGRESS : SUBMITTED,
    createdAt,
    updatedAt: updatedAt ?? createdAt,
    submittedAt,
    submittedBy: draft ? null : SUBMITTER,
    submissionReference,
    sites: seeded.filter((item) => item.siteId),
    tonnageBandUpgrade: seeded.find((item) => item.requestedBand) ?? null
  }
}

/**
 * The seeded requests for `${orgId}/${appId}`, built from its stub
 * application, or none if it isn't one of org 50018's for that year.
 */
export function seededStubChangeRequests(orgId, appId, application) {
  if (String(orgId) !== String(MANAGE_EXPORTER_ORG.orgId)) {
    return []
  }
  const seeds = {
    [seededApplicationId('a', application.year, orgId)]: [
      'a',
      EXPORTER_REQUESTS,
      // After the registration-only request (also numbered after the
      // exporter's), as the backend's seed numbers them.
      {
        requests: ACCREDITED_EXPORTER_WITHDRAWAL_REQUESTS,
        firstNumber:
          EXPORTER_REQUESTS.length +
          ACCREDITED_EXPORTER_REGISTRATION_ONLY_REQUESTS.length +
          1
      }
    ],
    [seededApplicationId('b', application.year, orgId)]: [
      'b',
      REPROCESSOR_REQUESTS
    ]
  }[appId]
  if (!seeds) {
    return []
  }
  const [side, requests, later] = seeds
  const target = {
    year: application.year,
    orgId: MANAGE_EXPORTER_ORG.orgId,
    sites: application.overseasSites?.sites ?? []
  }
  return [
    ...requests.map((request, index) =>
      buildRequest(target, side, index + 1, request)
    ),
    ...(later?.requests ?? []).map((request, index) =>
      buildRequest(target, side, later.firstNumber + index, request)
    )
  ]
}

/**
 * RA-697: the seeded registration-only requests for org 50021's registration
 * in `year`, on its registered ORSs (`sites`), or (task 014) org 50018's
 * exporter registration, or none for any other.
 */
export function seededStubRegistrationChangeRequests(
  orgId,
  registrationId,
  sites,
  year
) {
  if (
    String(orgId) === String(MANAGE_EXPORTER_ORG.orgId) &&
    registrationId === MANAGE_EXPORTER_ORG.registrationId
  ) {
    const exporterTarget = {
      year,
      orgId: MANAGE_EXPORTER_ORG.orgId,
      sites: [DRAGON],
      registrationOnly: true
    }
    const newOrsFirstNumber =
      EXPORTER_REQUESTS.length +
      ACCREDITED_EXPORTER_REGISTRATION_ONLY_REQUESTS.length +
      ACCREDITED_EXPORTER_WITHDRAWAL_REQUESTS.length +
      1
    return [
      ...ACCREDITED_EXPORTER_REGISTRATION_ONLY_REQUESTS.map((request, index) =>
        buildRequest(
          exporterTarget,
          'a',
          EXPORTER_REQUESTS.length + index + 1,
          request
        )
      ),
      ...NEW_ORS_REQUESTS.map((request, index) =>
        buildRequest(exporterTarget, 'a', newOrsFirstNumber + index, request)
      )
    ]
  }
  if (
    String(orgId) !== String(REGISTRATION_ONLY_ORG.orgId) ||
    registrationId !== REGISTRATION_ONLY_ORG.registrationId
  ) {
    return []
  }
  const target = {
    year,
    orgId: REGISTRATION_ONLY_ORG.orgId,
    sites,
    registrationOnly: true
  }
  return REGISTRATION_ONLY_REQUESTS.map((request, index) =>
    buildRequest(target, 'a', index + 1, request)
  )
}
