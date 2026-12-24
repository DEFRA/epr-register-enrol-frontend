import { describe, test, expect, vi } from 'vitest'
import {
  redirectIfBesEvidenceMissing,
  redirectIfSitesIncomplete
} from './incompleteSitesGate.js'
import {
  INCOMPLETE_SITES_FLASH,
  MISSING_BES_FLASH
} from './overseasSiteCompleteness.js'

const APPLICATION_ID = 'app-gate-001'
const LIST_URL = `/accreditation/select-overseas-sites/${APPLICATION_ID}`
const t = (key) => key

const COMPLETE_SITE = {
  siteId: 1,
  siteName: 'Complete',
  country: 'Germany',
  addressLine1: '1 Hafenstrasse',
  townOrCity: 'Hamburg',
  coordinates: '53.5511, 9.9937',
  contactName: 'Greta Schmidt',
  contactEmail: 'greta@example.com',
  operationCodes: ['R3'],
  code1: 'A1181',
  repatriatedLoads: 'Returned within 30 days',
  selected: true
}
const BARE_SITE = {
  siteId: 2,
  siteName: 'Bare',
  country: 'France',
  selected: true
}

function run(application, check = 'submit') {
  const request = { yar: { flash: vi.fn() }, logger: { info: vi.fn() } }
  const h = { redirect: vi.fn((url) => ({ redirectedTo: url })) }
  const result = redirectIfSitesIncomplete({
    request,
    h,
    t,
    application,
    applicationId: APPLICATION_ID,
    check
  })
  return { result, request, h }
}

const application = (overrides = {}) => ({
  applicationStatus: 'Started',
  materialType: 'Plastic',
  overseasSites: { sectionStatus: 'Completed', sites: [COMPLETE_SITE] },
  ...overrides
})

describe('#redirectIfSitesIncomplete', () => {
  test('lets the operator through when every site in the application is complete', () => {
    const { result, request } = run(application())

    expect(result).toBeNull()
    expect(request.yar.flash).not.toHaveBeenCalled()
  })

  // RA-914/RA-917: saved values that used to be refused.
  test('lets through a site with over-long coordinates and a punctuated town', () => {
    const { result } = run(
      application({
        overseasSites: {
          sectionStatus: 'Completed',
          sites: [
            {
              ...COMPLETE_SITE,
              townOrCity: 'Frankfurt (Oder)',
              coordinates: '52.34229999999999, 14.55059999999999'
            }
          ]
        }
      })
    )

    expect(result).toBeNull()
  })

  test('turns the operator back to the site list when one is not, and leaves a note for the list', () => {
    const { result, request } = run(
      application({
        overseasSites: {
          sectionStatus: 'Completed',
          sites: [COMPLETE_SITE, BARE_SITE]
        }
      })
    )

    expect(result).toEqual({ redirectedTo: LIST_URL })
    expect(request.yar.flash).toHaveBeenCalledWith(INCOMPLETE_SITES_FLASH, true)
  })

  test('has nothing to check for an application with no overseas sites', () => {
    expect(run(application({ overseasSites: undefined })).result).toBeNull()
    expect(
      run(application({ overseasSites: { sites: undefined } })).result
    ).toBeNull()
  })

  test('uses the application material, so a Steel site must answer conditions of export', () => {
    const steelSite = { ...COMPLETE_SITE, operationCodes: ['R4'] }

    expect(
      run(
        application({
          materialType: 'Steel',
          overseasSites: { sectionStatus: 'Completed', sites: [steelSite] }
        })
      ).result
    ).toEqual({ redirectedTo: LIST_URL })
    expect(
      run(
        application({
          materialType: 'Steel',
          overseasSites: {
            sectionStatus: 'Completed',
            sites: [{ ...steelSite, conditionsOfExport: false }]
          }
        })
      ).result
    ).toBeNull()
  })

  describe('when the operator cannot edit the sites, so turning them back would strand them', () => {
    const withBareSite = (overrides) =>
      application({
        overseasSites: { sectionStatus: 'Completed', sites: [BARE_SITE] },
        ...overrides
      })

    test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
      'a locked application (%s) is left alone',
      (applicationStatus) => {
        const { result, request } = run(withBareSite({ applicationStatus }))

        expect(result).toBeNull()
        expect(request.yar.flash).not.toHaveBeenCalled()
      }
    )

    test('a query about some other section leaves the sites read-only, so it is left alone', () => {
      expect(
        run(withBareSite({ applicationStatus: 'Queried' })).result
      ).toBeNull()
    })

    test('but a query about the sites themselves is checked', () => {
      expect(
        run(
          withBareSite({
            applicationStatus: 'Queried',
            overseasSites: { sectionStatus: 'Queried', sites: [BARE_SITE] }
          })
        ).result
      ).toEqual({ redirectedTo: LIST_URL })
    })

    test('and so is the section of a locked application that is still outstanding', () => {
      expect(
        run(
          withBareSite({
            applicationStatus: 'Updated',
            overseasSites: { sectionStatus: 'Queried', sites: [BARE_SITE] }
          })
        ).result
      ).toEqual({ redirectedTo: LIST_URL })
    })
  })

  describe('the log line for a site list the operator was sent back to', () => {
    const withBareSites = application({
      organisationId: 'org-50006',
      overseasSites: {
        sectionStatus: 'Completed',
        sites: [
          COMPLETE_SITE,
          {
            ...BARE_SITE,
            siteName: 'Secret Name Ltd',
            contactEmail: 'x@secret.example'
          },
          { ...BARE_SITE, siteId: 3 }
        ]
      }
    })

    test.each(['confirm-sites', 'query-response', 'submit'])(
      'logs once at info with check=%s, the organisation, the application and each site with the fields it is missing',
      (check) => {
        const { request } = run(withBareSites, check)

        expect(request.logger.info).toHaveBeenCalledTimes(1)
        const [fields, message] = request.logger.info.mock.calls[0]
        expect(fields).toEqual({
          event: {
            category: 'incomplete-overseas-sites',
            action: check,
            outcome: 'blocked',
            reason: expect.stringMatching(
              /^2:[a-z-]+:\w+(,[a-z-]+:\w+)*;3:[a-z-]+:\w+(,[a-z-]+:\w+)*$/
            ),
            reference: APPLICATION_ID
          }
        })
        expect(message).toContain('Incomplete overseas sites: operator stopped')
        expect(message).toContain(`check=${check}`)
        expect(message).toContain('organisationId=org-50006')
        expect(message).toContain(`applicationId=${APPLICATION_ID}`)
      }
    )

    test('names no site, address or contact value', () => {
      const { request } = run(withBareSites)

      const logged = JSON.stringify(request.logger.info.mock.calls[0])
      expect(logged).not.toContain('Secret Name Ltd')
      expect(logged).not.toContain('secret.example')
      expect(logged).not.toContain('Hafenstrasse')
    })

    test('lists each field and rule once per site', () => {
      const { request } = run(withBareSites)

      const [{ event }] = request.logger.info.mock.calls[0]
      for (const site of event.reason.split(';')) {
        const rows = site.slice(site.indexOf(':') + 1).split(',')
        expect(rows).toEqual([...new Set(rows)])
      }
    })

    test('says whether a value is missing or merely invalid', () => {
      const sitesFor = (coordinates) =>
        run(
          application({
            overseasSites: {
              sectionStatus: 'Completed',
              sites: [{ ...COMPLETE_SITE, coordinates }]
            }
          })
        ).request.logger.info.mock.calls[0][0].event.reason

      const missing = sitesFor('')
      const invalid = sitesFor('53.55, 9.99')
      expect(missing).toMatch(/^1:coordinates:\w+$/)
      expect(invalid).toMatch(/^1:coordinates:\w+$/)
      expect(invalid).not.toBe(missing)
      expect(invalid).not.toContain('53.55')
    })

    test('does not log when every site is complete', () => {
      const { request } = run(application())

      expect(request.logger.info).not.toHaveBeenCalled()
    })

    test('does not log when the sites are read-only', () => {
      const { request } = run(
        application({
          applicationStatus: 'Submitted',
          overseasSites: { sectionStatus: 'Completed', sites: [BARE_SITE] }
        })
      )

      expect(request.logger.info).not.toHaveBeenCalled()
    })
  })

  test('a query about the BES evidence alone also lets the sites be checked, because the pair is answered together', () => {
    expect(
      run(
        application({
          applicationStatus: 'Queried',
          overseasSites: { sectionStatus: 'Completed', sites: [BARE_SITE] },
          besEvidence: { sectionStatus: 'Queried' }
        })
      ).result
    ).toEqual({ redirectedTo: LIST_URL })
  })
})

describe('#redirectIfBesEvidenceMissing', () => {
  const clean = {
    siteId: 1,
    isEu: false,
    isOecd: false,
    besEvidence: { besEvidenceUploads: [{ scanStatus: 'Clean' }] }
  }
  const missing = { siteId: 2, isEu: false, isOecd: false }
  const pending = {
    siteId: 3,
    isEu: false,
    isOecd: false,
    besEvidence: { besEvidenceUploads: [{ scanStatus: 'Pending' }] }
  }
  const infected = {
    siteId: 4,
    isEu: false,
    isOecd: false,
    besEvidence: {
      besEvidenceUploads: [{ scanStatus: 'Clean' }, { scanStatus: 'Infected' }]
    }
  }

  const applicationWith = (sites, overrides = {}) => ({
    organisationId: 'org-1',
    applicationStatus: 'Started',
    overseasSites: { sectionStatus: 'Completed', sites },
    besEvidence: { sectionStatus: 'Completed' },
    ...overrides
  })

  function runBes(sites, { overrides, check, pass = false } = {}) {
    const request = { yar: { flash: vi.fn() }, logger: { info: vi.fn() } }
    const h = { redirect: vi.fn((url) => ({ redirectedTo: url })) }
    const result = redirectIfBesEvidenceMissing({
      request,
      h,
      application: applicationWith(sites, overrides),
      applicationId: APPLICATION_ID,
      ...(pass ? { sites } : {}),
      ...(check ? { check } : {})
    })
    return { result, request }
  }

  test('lets the operator through when every site has clean evidence', () => {
    const { result, request } = runBes([clean, { siteId: 3, isEu: true }])

    expect(result).toBeNull()
    expect(request.yar.flash).not.toHaveBeenCalled()
  })

  test('turns the operator back to the site list, with a note and a log, when a site has none', () => {
    const { result, request } = runBes([clean, missing])

    expect(result).toEqual({ redirectedTo: LIST_URL })
    expect(request.yar.flash).toHaveBeenCalledWith(MISSING_BES_FLASH, true)
    expect(request.logger.info).toHaveBeenCalledWith(
      {
        event: expect.objectContaining({
          category: 'incomplete-overseas-sites',
          action: 'confirm-sites-bes',
          outcome: 'blocked',
          reason: '2:bes-evidence',
          reference: APPLICATION_ID
        })
      },
      expect.stringContaining('sites=2:bes-evidence')
    )
  })

  test.each([
    ['is still being scanned', pending],
    ['has a file that failed the scan', infected]
  ])('a site whose evidence %s does not have evidence', (_, site) => {
    expect(runBes([site]).result).toEqual({ redirectedTo: LIST_URL })
  })

  test.each([
    ['in the EU', { siteId: 5, isEu: true, isOecd: false }],
    ['in the OECD', { siteId: 6, isEu: false, isOecd: true }],
    [
      'exempt through its conditions of export',
      { siteId: 7, isEu: false, isOecd: false, conditionsOfExport: true }
    ]
  ])('a site %s needs no evidence', (_, site) => {
    expect(runBes([site]).result).toBeNull()
  })

  test('checks the sites it is given instead of the whole application', () => {
    expect(runBes([missing], { pass: true }).result).toEqual({
      redirectedTo: LIST_URL
    })
    const request = { yar: { flash: vi.fn() }, logger: { info: vi.fn() } }
    const h = { redirect: vi.fn() }
    expect(
      redirectIfBesEvidenceMissing({
        request,
        h,
        application: applicationWith([missing]),
        applicationId: APPLICATION_ID,
        sites: [clean]
      })
    ).toBeNull()
  })

  test('ignores a site that was never included', () => {
    expect(runBes([clean, { ...missing, selected: false }]).result).toBeNull()
  })

  test('logs the check that turned the operator back', () => {
    const { request } = runBes([missing], { check: 'submit-bes' })

    expect(request.logger.info).toHaveBeenCalledWith(
      { event: expect.objectContaining({ action: 'submit-bes' }) },
      expect.stringContaining('check=submit-bes')
    )
  })

  describe('in a query', () => {
    const queried = (overrides) => ({
      overrides: { applicationStatus: 'Queried', ...overrides }
    })

    test('about the sites, checks the evidence, because the pair is answered together', () => {
      expect(
        runBes(
          [missing],
          queried({
            overseasSites: { sectionStatus: 'Queried', sites: [missing] }
          })
        ).result
      ).toEqual({ redirectedTo: LIST_URL })
    })

    test('about the evidence, checks it', () => {
      expect(
        runBes(
          [missing],
          queried({ besEvidence: { sectionStatus: 'Queried' } })
        ).result
      ).toEqual({ redirectedTo: LIST_URL })
    })

    test('about the sites, lets an operator with clean evidence through', () => {
      expect(
        runBes(
          [clean],
          queried({
            overseasSites: { sectionStatus: 'Queried', sites: [clean] }
          })
        ).result
      ).toBeNull()
    })

    test('about some other section, leaves the evidence read-only and does not check it', () => {
      const { result, request } = runBes([missing], queried())

      expect(result).toBeNull()
      expect(request.yar.flash).not.toHaveBeenCalled()
    })
  })

  test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
    'leaves a locked application (%s) alone',
    (applicationStatus) => {
      expect(
        runBes([missing], { overrides: { applicationStatus } }).result
      ).toBeNull()
    }
  )
})
