import { describe, test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import {
  STUB_OPERATOR_ORGS,
  STUB_DEFRA_LINKS,
  STUB_OPERATOR_RELATIONSHIPS,
  STUB_OPERATOR_CURRENT_RELATIONSHIP_ID
} from './stub-operator-orgs.js'
import {
  IN_YEAR_CHANGE_ORG,
  MANAGE_EXPORTER_ORG,
  NO_CHANGE_REQUESTS_ORG,
  REAPPLY_ORGS,
  REGISTRATION_ONLY_ORG,
  RESUME_PAY_SCOTLAND_ORG,
  STEEL_MISSING_ANSWERS_ORG,
  exporterRegistrationNumber
} from './constants/test-orgs.js'

describe('STUB_DEFRA_LINKS', () => {
  test('maps each ReEx org id to its linked Defra org id', () => {
    expect(STUB_DEFRA_LINKS['50002']).toBe('50002')
    expect(STUB_DEFRA_LINKS['6a2fcd74e16883c137d01188']).toBe(
      '67b9e8fc-2235-431a-a7b9-80663c81b6ff'
    )
  })

  test('has one entry per org', () => {
    expect(Object.keys(STUB_DEFRA_LINKS)).toHaveLength(
      STUB_OPERATOR_ORGS.length
    )
  })
})

describe('STUB_OPERATOR_RELATIONSHIPS', () => {
  test('derives relationshipId:organisationId:organisationName per org', () => {
    expect(STUB_OPERATOR_RELATIONSHIPS).toContain(
      'stub-rel-50001:50001:NEWDEV RECYCLING LIMITED'
    )
    expect(STUB_OPERATOR_RELATIONSHIPS).toContain(
      'stub-rel-67b9e8fc-2235-431a-a7b9-80663c81b6ff:67b9e8fc-2235-431a-a7b9-80663c81b6ff:Bednar - Frami Limited xTklApuT'
    )
  })

  test('every relationship org id is authorised by the defra-link map', () => {
    // The org id is the middle segment; splitting on ':' keeps the UUID intact
    // because it has no colons.
    for (const relationship of STUB_OPERATOR_RELATIONSHIPS) {
      const orgId = relationship.split(':')[1]
      const linkedId = Object.values(STUB_DEFRA_LINKS).map(String)
      expect(linkedId).toContain(orgId)
    }
  })

  test("authorises RA-806's ReEx registration status orgs", () => {
    expect(STUB_OPERATOR_RELATIONSHIPS).toContain(
      'stub-rel-50023:50023:RA-806 Approved Exporter Ltd'
    )
    expect(STUB_OPERATOR_RELATIONSHIPS).toContain(
      'stub-rel-50024:50024:RA-806 Created Exporter Ltd'
    )
  })

  test("authorises RA-932's resume-to-pay Scotland org", () => {
    expect(STUB_OPERATOR_RELATIONSHIPS).toContain(
      'stub-rel-50051:50051:Resume Pay Scotland Ltd'
    )
    expect(STUB_DEFRA_LINKS['50051']).toBe('50051')
  })

  test("authorises RA-935's steel missing answers org", () => {
    expect(STUB_OPERATOR_RELATIONSHIPS).toContain(
      'stub-rel-50052:50052:Steel Missing Answers Exports Ltd'
    )
    expect(STUB_DEFRA_LINKS['50052']).toBe('50052')
  })

  test('current relationship id points at the first org', () => {
    expect(STUB_OPERATOR_CURRENT_RELATIONSHIP_ID).toBe('stub-rel-50001')
  })
})

describe('operator page drift guard', () => {
  test('every org id linked on the operator page has a fixture entry', () => {
    const njk = readFileSync(
      fileURLToPath(new URL('../operator/index.njk', import.meta.url)),
      'utf8'
    )

    const linkedOrgIds = [
      ...njk.matchAll(/\/operator-accreditation\/([^/]+)\//g)
    ].map((m) => m[1])

    expect(linkedOrgIds.length).toBeGreaterThan(0)

    for (const orgId of linkedOrgIds) {
      expect(
        STUB_DEFRA_LINKS,
        `operator page links to /operator-accreditation/${orgId}/… but there is no STUB_OPERATOR_ORGS entry for it — the stub operator would get a 403. Add it to src/server/common/stub-operator-orgs.js.`
      ).toHaveProperty(orgId)
    }
  })
})

// The operator page builds its manage links from these constants rather than
// the template, so the guard above can't see them.
describe('manage org drift guard', () => {
  test.each([
    MANAGE_EXPORTER_ORG.orgId,
    IN_YEAR_CHANGE_ORG.orgId,
    NO_CHANGE_REQUESTS_ORG.orgId,
    REGISTRATION_ONLY_ORG.orgId,
    // RA-765: the apply banner orgs.
    ...REAPPLY_ORGS.map((org) => org.orgId)
  ])('authorises the stub operator for manage org %s', (orgId) => {
    expect(STUB_DEFRA_LINKS).toHaveProperty(String(orgId))
  })
})

// RA-932: the backend's DevExporterOrg.ResumePayScotland seeds this org's
// registration and numbers: keep them in step.
describe('RESUME_PAY_SCOTLAND_ORG', () => {
  test('matches the backend seed', () => {
    expect(RESUME_PAY_SCOTLAND_ORG).toEqual({
      orgId: 50051,
      orgName: 'Resume Pay Scotland Ltd',
      registrationId: 'aaa000000000000000050051',
      material: 'plastic',
      agency: 'S'
    })
  })

  test("has SEPA's exporter registration number", () => {
    const { orgId, agency } = RESUME_PAY_SCOTLAND_ORG
    expect(exporterRegistrationNumber(2026, orgId, agency)).toBe(
      'R26SX0500510001PL'
    )
  })
})

// RA-935: the backend's DevExporterOrg.SteelMissingAnswers seeds this org's
// registration: keep them in step.
describe('STEEL_MISSING_ANSWERS_ORG', () => {
  test('matches the backend seed', () => {
    expect(STEEL_MISSING_ANSWERS_ORG).toEqual({
      orgId: 50052,
      orgName: 'Steel Missing Answers Exports Ltd',
      registrationId: 'aaa000000000000000050052',
      material: 'steel'
    })
  })
})
