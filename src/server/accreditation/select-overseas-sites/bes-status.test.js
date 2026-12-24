import { describe, test, expect } from 'vitest'
import { besEvidenceErrors, flagBesEvidence } from './bes-status.js'

const t = (key) => `${key} {siteName}`
const needs = { siteId: 1, siteName: 'Site A', isEu: false, isOecd: false }
const done = {
  siteId: 2,
  siteName: 'Site B',
  isEu: false,
  isOecd: false,
  besEvidence: {
    besEvidenceUploads: [
      {
        filename: 'b.pdf',
        scanStatus: 'Clean',
        besEvidenceValidFromDate: '2026-01-02T00:00:00Z',
        besEvidenceExpiryDate: '2027-01-02T00:00:00Z'
      }
    ]
  }
}
const eu = { siteId: 3, siteName: 'Site C', isEu: true }
const sections = (extra = {}) => ({
  accredited: [needs, done],
  newSites: [eu],
  registeredSitesAdded: [],
  registered: [],
  ...extra
})

describe('#flagBesEvidence', () => {
  test('flags the sites that still need evidence', () => {
    const flagged = flagBesEvidence(sections(), {
      applicationStatus: 'Draft'
    })
    expect(flagged.accredited.map((s) => s.besNeeded)).toEqual([true, false])
    expect(flagged.accredited[0].besRequired).toBe(true)
    expect(flagged.newSites[0]).toMatchObject({
      besNeeded: false,
      besRequired: false
    })
  })

  test('lists the files with their dates and whether they were rejected', () => {
    const infected = {
      ...done,
      besEvidence: { besEvidenceUploads: [{ scanStatus: 'Infected' }] }
    }
    const flagged = flagBesEvidence(
      sections({ accredited: [done, infected] }),
      {
        applicationStatus: 'Submitted'
      }
    )
    expect(flagged.accredited[0].besFiles).toEqual([
      {
        filename: 'b.pdf',
        startDate: '02/01/2026',
        endDate: '02/01/2027',
        rejected: false
      }
    ])
    expect(flagged.accredited[1].besFiles[0].rejected).toBe(true)
    expect(flagged.accredited[1].besNeeded).toBe(true)
  })

  test.each([
    ['the sites', { overseasSites: { sectionStatus: 'Queried' } }],
    ['the BES evidence', { besEvidence: { sectionStatus: 'Queried' } }]
  ])('asks for evidence when %s were queried', (_, queried) => {
    const flagged = flagBesEvidence(sections(), {
      applicationStatus: 'Queried',
      ...queried
    })
    expect(flagged.accredited.map((s) => s.besNeeded)).toEqual([true, false])
    expect(flagged.accredited[1].besFiles).toHaveLength(1)
  })

  test('lists the files but does not ask for evidence when another section is queried', () => {
    const flagged = flagBesEvidence(sections(), {
      applicationStatus: 'Queried',
      overseasSites: { sectionStatus: 'Completed' },
      besEvidence: { sectionStatus: 'Completed' },
      prns: { sectionStatus: 'Queried' }
    })
    expect(flagged.accredited.map((s) => s.besNeeded)).toEqual([false, false])
    expect(flagged.accredited[1].besFiles).toHaveLength(1)
  })
})

describe('#besEvidenceErrors', () => {
  test('names each site missing evidence and links to its Change page', () => {
    const flagged = flagBesEvidence(sections(), { applicationStatus: 'Draft' })
    const errors = besEvidenceErrors(
      t,
      'app-1',
      flagged,
      (appId, siteId) => `/edit/${appId}/${siteId}`
    )
    expect(errors).toEqual([
      {
        message: 'pages.selectOverseasSites.validation.missingEvidence Site A',
        href: '/edit/app-1/1'
      }
    ])
  })

  test('gives one entry per site missing evidence, each naming its own site', () => {
    const second = { siteId: 4, siteName: 'Site D', isEu: false, isOecd: false }
    const flagged = flagBesEvidence(sections({ newSites: [eu, second] }), {
      applicationStatus: 'Draft'
    })
    const errors = besEvidenceErrors(
      t,
      'app-1',
      flagged,
      (appId, siteId) => `/edit/${appId}/${siteId}`
    )
    expect(errors.map((e) => e.message)).toEqual([
      'pages.selectOverseasSites.validation.missingEvidence Site A',
      'pages.selectOverseasSites.validation.missingEvidence Site D'
    ])
    expect(errors.map((e) => e.href)).toEqual([
      '/edit/app-1/1',
      '/edit/app-1/4'
    ])
  })
})
