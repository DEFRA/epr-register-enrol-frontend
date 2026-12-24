import { describe, test, expect, beforeAll, beforeEach, vi } from 'vitest'

import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { operatorCanAccessOrganisation } from '../../common/helpers/reex-organisation-service.js'
import { stubApiClient } from '../../common/stub-api-client.js'
import { persistentStubApiClient } from '../../common/persistentStubApiClient.js'
import {
  MANAGE_REGISTRATION_ID as REGISTRATION_ID,
  MANAGE_REGISTRATION_NUMBER as REGISTRATION_NUMBER,
  MANAGE_MATERIAL as MATERIAL,
  MANAGE_CURRENT_YEAR as CURRENT_YEAR,
  MANAGE_URL,
  apiError,
  approvedRegistration,
  makeManageApp,
  mockManageGets,
  noChangeRequests,
  registrationOnlyExporter,
  registrationOnlyReprocessor
} from '../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../common/test-helpers/manage-page.js'
import { ACCREDITATION_SESSION_KEYS } from '../../common/constants/accreditationSessionKeys.js'
import {
  MANAGE_EXPORTER_ORG,
  NO_OVERSEAS_SITES_ORG,
  REGISTRATION_ONLY_ORG,
  exporterRegistrationNumber
} from '../../common/constants/test-orgs.js'
import { currentYear } from '../../common/helpers/currentYear.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

const PAGE_URL = `${MANAGE_URL}/overseas-sites`
// RA-492: read before any test spies on apiClient, which in tests is this
// same client.
const persistentGet = persistentStubApiClient.get
const WELSH_PAGE_URL = `/cy${PAGE_URL}`

const interimSite = (siteId, overrides = {}) => ({
  siteId,
  siteNumber: String(siteId).padStart(3, '0'),
  siteName: `Interim ${siteId}`,
  country: 'Belgium',
  addressLine1: `${siteId} Dock Road`,
  townOrCity: 'Antwerp',
  operationCodes: ['R3', 'R13'],
  removedAt: null,
  ...overrides
})

const ors = (siteId, overrides = {}) => ({
  siteId,
  orsId: String(siteId).padStart(3, '0'),
  siteName: `ORS ${siteId}`,
  addressLine1: `${siteId} Industrieweg`,
  townOrCity: 'Rotterdam',
  siteAddress: `${siteId} Industrieweg, Rotterdam, Netherlands`,
  country: 'Netherlands',
  selected: true,
  isNewSite: false,
  registeredNowAccredited: false,
  validFrom: '2026-01-01',
  interimSites: [],
  ...overrides
})

// One physical site under several ORSs: a copy under each, with its own id.
const sharedHub = (siteId, overrides = {}) =>
  interimSite(siteId, { siteName: 'Shared Hub', ...overrides })

const SITES = [
  ors(1, {
    siteName: 'Bharat Recycling',
    country: 'India',
    interimSites: [
      interimSite(10),
      interimSite(11, { removedAt: '2027-03-01T00:00:00Z' }),
      sharedHub(50)
    ]
  }),
  ors(2, {
    interimSites: [sharedHub(51)]
  }),
  ors(3, {
    // Withdrawn here only: still current under ORSs 1 and 2.
    interimSites: [sharedHub(52, { removedAt: '2027-04-01T00:00:00Z' })]
  }),
  // Interim sites from its registration: not on the accreditation, so hidden.
  ors(4, {
    selected: false,
    siteName: 'Registered Only Ltd',
    interimSites: [interimSite(40, { siteName: 'Registration Interim' })]
  }),
  // A withdrawn ORS stays registered and keeps its interim sites as
  // they were: the active one shows, the one the operator removed does not.
  ors(5, {
    selected: false,
    interimSites: [
      interimSite(60, { siteName: 'Kept On Withdrawal' }),
      interimSite(61, {
        siteName: 'Removed By Operator',
        removedAt: '2027-02-01T09:00:00Z'
      })
    ]
  }),
  // No selected value: only an explicit selection is accredited.
  ors(7, { selected: undefined }),
  // A new site the operator never put on the accreditation is on neither tab.
  ors(6, { selected: false, isNewSite: true })
]

const makeApp = (overrides = {}) =>
  makeManageApp({
    overseasSites: { sectionStatus: 'Completed', sites: SITES },
    ...overrides
  })

describe('#manageOverseasSitesController', () => {
  const page = setupManagePageServer()
  const { get } = page

  async function getPage(app = makeApp()) {
    mockManageGets([app])
    const response = await get(PAGE_URL)
    expect(response.statusCode).toBe(statusCodes.ok)
    return response.result
  }

  // The HTML of one table row, by the ORS's internal site ID.
  function siteRow(html, siteId) {
    const start = html.indexOf(`data-testid="site-row-${siteId}"`)
    expect(start).toBeGreaterThan(-1)
    return html.slice(start, html.indexOf('</tr>', start))
  }

  // The row's cells, in column order: ORS, Status, Actions. RA-659: Status
  // holds the ORS's own tag and then its change's.
  function cells(row) {
    return [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(
      (match) => match[1]
    )
  }

  const statusCell = (html, siteId) => cells(siteRow(html, siteId))[1]
  const actions = (html, siteId) => cells(siteRow(html, siteId))[2]

  const rowIds = (html) =>
    [...html.matchAll(/data-testid="site-row-(\d+)"/g)].map((match) =>
      Number(match[1])
    )

  function disclosure(html, orsSiteId) {
    const start = html.indexOf(
      `data-testid="interim-sites-disclosure-${orsSiteId}"`
    )
    expect(start).toBeGreaterThan(-1)
    return html.slice(start, html.indexOf('</details>', start))
  }

  // RA-814: by ORS ID, not the internal site ID, whatever the status.
  test('lists every site in one table by ORS ID, numerically, with blank and non-numeric IDs last by site ID', async () => {
    const html = await getPage(
      makeApp({
        overseasSites: {
          sectionStatus: 'Completed',
          sites: [
            ors(9, { selected: true, orsId: '2' }),
            ors(8, { selected: false, orsId: 'abc' }),
            ors(2, { selected: false, orsId: '10' }),
            ors(5, { selected: true, orsId: '001' }),
            ors(3, { selected: false, orsId: '' }),
            ors(1, { selected: true, orsId: null }),
            ors(4, { selected: false, orsId: '9' })
          ]
        }
      })
    )

    expect(html.match(/data-testid="overseas-sites-table"/g)).toHaveLength(1)
    expect(rowIds(html)).toEqual([5, 9, 4, 2, 1, 3, 8])
  })

  test.each([PAGE_URL, WELSH_PAGE_URL])(
    'GET %s returns 404 when the flag is off, without reading data',
    async (url) => {
      page.setInYearChangesEnabled(false)
      const getSpy = mockManageGets([makeApp()])

      const { statusCode } = await get(url)

      expect(statusCode).toBe(statusCodes.notFound)
      expect(getSpy).not.toHaveBeenCalled()
    }
  )

  test('returns 403 without reading data when the operator cannot access the organisation', async () => {
    const getSpy = mockManageGets([makeApp()])

    const { statusCode } = await get(
      `/manage/not-my-org/${REGISTRATION_NUMBER}/${MATERIAL}/overseas-sites`
    )

    expect(statusCode).toBe(statusCodes.forbidden)
    expect(getSpy).not.toHaveBeenCalled()
  })

  // RA-885: Re/Ex only links to the manage pages for an Approved registration.
  test.each(['Created', 'Rejected', 'Cancelled'])(
    'returns 404 when the registration is %s',
    async (status) => {
      mockManageGets([makeApp()], { ...approvedRegistration, status })

      const { statusCode } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.notFound)
    }
  )

  test('returns 404 for a reprocessor accreditation', async () => {
    mockManageGets([makeApp({ wasteProcessingType: 'reprocessor' })])

    const { statusCode } = await get(PAGE_URL)

    expect(statusCode).toBe(statusCodes.notFound)
  })

  test('returns 404 for a reprocessor accreditation whose registration is not Approved', async () => {
    mockManageGets([makeApp({ wasteProcessingType: 'reprocessor' })], {
      ...approvedRegistration,
      status: 'Created'
    })

    const { statusCode } = await get(PAGE_URL)

    expect(statusCode).toBe(statusCodes.notFound)
  })

  test('returns 404 for a reprocessor accreditation whose registration is not Approved', async () => {
    mockManageGets([makeApp({ wasteProcessingType: 'reprocessor' })], {
      ...approvedRegistration,
      status: 'Created'
    })

    const { statusCode } = await get(PAGE_URL)

    expect(statusCode).toBe(statusCodes.notFound)
  })

  // RA-739: the accreditation is found by the registration's ReEx id, which
  // only the registration's record gives.
  test('is a 404 when the registration number has no record for the organisation', async () => {
    const spy = mockManageGets(
      [makeApp({ wasteProcessingType: 'reprocessor' })],
      apiError(statusCodes.notFound)
    )

    const { statusCode } = await get(PAGE_URL)

    expect(statusCode).toBe(statusCodes.notFound)
    expect(spy).not.toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/v1\/accreditation-applications\//)
    )
  })

  describe('service problem', () => {
    function expectServiceProblem({ statusCode, result }) {
      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toMatch(
        new RegExp(`href="${PAGE_URL}"[^>]*data-testid="try-again-link"`)
      )
    }

    // RA-697: a registration-only exporter's sites come from the same view
    // as its change requests, so without it the list would be empty.
    test('rather than an empty list when a registration-only exporter’s view cannot be read', async () => {
      mockManageGets(
        [],
        registrationOnlyExporter,
        apiError(statusCodes.internalServerError)
      )

      const response = await get(PAGE_URL)

      expectServiceProblem(response)
      expect(response.result).not.toContain('overseas-sites-table')
    })

    test('when the API fails', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(
        apiError(statusCodes.internalServerError)
      )

      expectServiceProblem(await get(PAGE_URL))
    })

    test.each([
      ['has no overseasSites', { overseasSites: undefined }],
      ['has null overseasSites', { overseasSites: null }],
      [
        'has overseasSites without a sites list',
        { overseasSites: { sectionStatus: 'Completed' } }
      ]
    ])(
      'rather than an empty list when the accreditation %s',
      async (_case, overrides) => {
        mockManageGets([makeApp(overrides)])

        const response = await get(PAGE_URL)

        expectServiceProblem(response)
        expect(response.result).not.toContain('overseas-sites-table')
      }
    )
  })

  // RA-938: a registration-only operator's registration that is not yet
  // imported into our DB has a registration view the backend 404s. Until the
  // import lands there is nothing to manage, so the list is empty.
  describe('registration not imported', () => {
    test('shows the empty list with no actions or banners when a registration-only exporter’s view is not found', async () => {
      mockManageGets(
        [],
        registrationOnlyExporter,
        apiError(statusCodes.notFound)
      )

      const { statusCode, result } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        /data-testid="overseas-sites-empty"[^>]*>\s*You have no overseas reprocessing sites.\s*</
      )
      expect(result).not.toContain('overseas-sites-table')
      expect(result).not.toContain('data-testid="add-new-site-')
      expect(result).not.toContain('data-testid="pending-change-banner"')
      expect(result).not.toContain('data-testid="requests-banner"')
    })

    test('still shows the service problem for any other failure of the registration view', async () => {
      mockManageGets([], registrationOnlyExporter, new Error('timeout'))

      const { statusCode } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    // An accredited operator's view holds only the change requests, so a 404
    // on it leaves the sites without RA-492's actions, as any failure does.
    test('leaves an accredited exporter’s sites listed without actions when its view is not found', async () => {
      mockManageGets(
        [makeApp()],
        approvedRegistration,
        apiError(statusCodes.notFound)
      )

      const { statusCode, result } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('overseas-sites-table')
      expect(result).not.toContain('data-testid="add-new-site-')
    })
  })

  describe('page content', () => {
    let result

    beforeEach(async () => {
      result = await getPage()
    })

    test('shows the heading with an "orgName (year, material)" caption', () => {
      expect(result).toMatch(
        /data-testid="page-heading"[^>]*>\s*Manage overseas reprocessing sites\s*</
      )
      expect(result).toMatch(
        /data-testid="page-caption"[^>]*>\s*Acme Recycling Ltd \(2027, Plastic\)\s*</
      )
    })

    test('shows one table with ORS, Status and Actions columns, and no tabs', () => {
      expect(result).toMatch(
        /data-testid="overseas-sites-table"[\s\S]*?<th[^>]*>\s*ORS\s*<\/th>\s*<th[^>]*>\s*Status\s*<\/th>\s*<th[^>]*>\s*Actions\s*<\/th>/
      )
      expect(result).not.toMatch(
        /govuk-tabs|sites-tab"|sites-panel|(accredited|registered)-sites-empty/
      )
      expect(result).not.toMatch(
        /(Accredited|Registered) overseas reprocessing sites/
      )
    })

    test('introduces the page for an operator with an accreditation', () => {
      expect(result).toMatch(
        /data-testid="overseas-sites-intro"[^>]*>\s*Add new overseas reprocessing sites, change site details, withdraw sites from your accreditation and view or pay for your applications\.\s*</
      )
    })

    test('tags selected ORSs Approved in green and the other existing ORSs Registered in grey, hiding unselected new sites', () => {
      for (const id of [1, 2, 3]) {
        expect(cells(siteRow(result, id))[1]).toMatch(
          new RegExp(
            `class="govuk-tag govuk-tag--green"[^>]*data-testid="ors-status-tag-${id}"[^>]*>\\s*Approved\\s*<`
          )
        )
      }
      // 7 has no selected value: only an explicit selection is approved.
      for (const id of [4, 5, 7]) {
        expect(cells(siteRow(result, id))[1]).toMatch(
          new RegExp(
            `class="govuk-tag govuk-tag--grey"[^>]*data-testid="ors-status-tag-${id}"[^>]*>\\s*Registered\\s*<`
          )
        )
      }
      expect(result).not.toContain('site-row-6"')
      expect(rowIds(result)).toEqual([1, 2, 3, 4, 5, 7])
    })

    test('says Approved, never Accredited', () => {
      expect(result).not.toMatch(/accredited/i)
    })

    test('shows each ORS number, name in bold, and "address line 1, country" in the ORS cell', () => {
      const [siteName] = cells(siteRow(result, 1))
      expect(siteName).toMatch(
        /class="app-ors-table__orsid" data-testid="site-orsid-1"[^>]*>\s*001\s*</
      )
      expect(siteName).toMatch(
        /<strong[^>]*data-testid="site-name-1"[^>]*>\s*Bharat Recycling\s*</
      )
      expect(siteName).toMatch(
        /data-testid="site-address-1"[^>]*>\s*1 Industrieweg, India\s*</
      )
      expect(result).toMatch(
        /<strong[^>]*data-testid="site-name-4"[^>]*>\s*Registered Only Ltd\s*</
      )
      expect(result).toMatch(
        /data-testid="site-address-4"[^>]*>\s*4 Industrieweg, Netherlands\s*</
      )
    })

    test('shows no dates', () => {
      const table = result.slice(
        result.indexOf('data-testid="overseas-sites-table"'),
        result.indexOf('</table>')
      )
      expect(table).not.toMatch(/2026|Valid/)
    })

    // RA-814: approved rows get their actions from RA-682 (Change) and,
    // later, RA-676 (Withdraw).
    test('offers only Change on an approved row in no request', () => {
      for (const id of [1, 2, 3]) {
        const row = siteRow(result, id)
        expect(cells(row)).toHaveLength(3)
        expect(cells(row)[2]).toContain(`data-testid="change-site-${id}"`)
        expect(cells(row)[2]).not.toContain('<form ')
        expect(row).not.toContain('site-status-tag-')
      }
    })

    test('lists current interim sites as "name, country, R-codes", leaving out removed ones', () => {
      const ors1 = disclosure(result, 1)

      expect(ors1).toMatch(/Interim sites \(2\)/)
      expect(ors1).toMatch(
        /data-testid="interim-site-row-10"[\s\S]*?Interim 10<\/span>, <span[^>]*>Belgium<\/span>, <span[^>]*>R3, R13</
      )
      expect(ors1).toContain('data-testid="interim-site-row-50"')
      expect(ors1).not.toContain('Interim 11')
    })

    // RA-814: one label, open or closed, so no Show/Hide wording.
    test('labels the collapsed interim disclosure "Interim sites (n)"', () => {
      expect(result).toMatch(
        /data-testid="interim-sites-disclosure-summary-1"[^>]*>\s*Interim sites \(2\)\s*</
      )
      expect(result).not.toMatch(
        /<details(?=[^>]*data-testid="interim-sites-disclosure-1")[^>]*\bopen\b/
      )
      expect(result).not.toMatch(/(Show|Hide) interim sites/)
    })

    test('shows a shared interim site under every ORS where it is current', () => {
      expect(disclosure(result, 1)).toContain('Shared Hub')
      expect(disclosure(result, 2)).toContain('Shared Hub')
      expect(disclosure(result, 2)).toMatch(/Interim sites \(1\)/)
    })

    test('lists a registered ORS active interim sites only', () => {
      expect(disclosure(result, 5)).toContain('Kept On Withdrawal')
      expect(disclosure(result, 5)).toMatch(/Interim sites \(1\)/)
      expect(result).not.toContain('Removed By Operator')
    })

    test('shows no disclosure for an ORS with no current interim sites', () => {
      expect(result).not.toContain('interim-sites-disclosure-3"')
    })

    test('puts the interim disclosure in the ORS cell, for registered ORSs too', () => {
      for (const [id, name] of [
        [1, 'Interim 10'],
        [4, 'Registration Interim']
      ]) {
        const [siteName] = cells(siteRow(result, id))
        expect(siteName).toContain(`interim-sites-disclosure-${id}"`)
        expect(siteName).toContain(name)
      }
    })

    // RA-492's "Add to accreditation" on registered ORSs and RA-682's Change on
    // approved ones are the only site actions, with RA-676's Withdraw and
    // beside RA-659's add a new ORS, and RA-683's Change on registered ones.
    // RA-814: the design's Remove belongs to a later ticket.
    test('has no remove or interim-site actions', () => {
      expect(result).not.toMatch(
        /change-interim-site|remove-button|add-interim-site/
      )
      expect(result).not.toMatch(/>\s*Remove\s*</)
      expect(result.match(/data-testid="change-site-\d+"/g)).toEqual([
        'data-testid="change-site-1"',
        'data-testid="change-site-2"',
        'data-testid="change-site-3"',
        'data-testid="change-site-4"',
        'data-testid="change-site-5"',
        'data-testid="change-site-7"'
      ])
      expect(result.match(/class="govuk-button[^"]*"/g)).toEqual([
        'class="govuk-button govuk-button--secondary"',
        'class="govuk-button govuk-button--secondary"'
      ])
      // RA-676: a red Withdraw link on each approved ORS with no active item,
      // and only on those.
      expect(result.match(/data-testid="withdraw-site-\d+"/g)).toEqual([
        'data-testid="withdraw-site-1"',
        'data-testid="withdraw-site-2"',
        'data-testid="withdraw-site-3"'
      ])
      expect(result).toMatch(
        /select-overseas-sites-link-button--red"\s+href="\/accreditation\/manage-overseas-sites\/[^/"]+\/withdraw\/1"/
      )
      expect(result.match(/<form /g)).toHaveLength(
        (result.match(/data-testid="add-to-accreditation-/g) ?? []).length
      )
    })

    test('links back, and home, to the manage page', () => {
      expect(result).toMatch(
        new RegExp(`href="${MANAGE_URL}"[^>]*data-testid="back-link"`)
      )
      expect(result).toMatch(
        new RegExp(
          `href="${MANAGE_URL}"[^>]*data-testid="return-to-home-link"[^>]*>\\s*Return to home\\s*<`
        )
      )
    })
  })

  test('falls back to the first part of the flattened address when there is no address line 1', async () => {
    const result = await getPage(
      makeApp({
        overseasSites: {
          sites: [
            ors(1, {
              addressLine1: null,
              siteAddress: 'Hafenstrasse 9, Hamburg',
              country: 'Germany'
            })
          ]
        }
      })
    )

    expect(result).toMatch(
      /data-testid="site-address-1"[^>]*>\s*Hafenstrasse 9, Germany\s*</
    )
  })

  test.each([
    ['no sites', []],
    [
      'only an unselected new site',
      [ors(6, { selected: false, isNewSite: true })]
    ]
  ])(
    'shows the intro and the empty message, with no table, for %s',
    async (_case, sites) => {
      const result = await getPage(
        makeApp({ overseasSites: { sectionStatus: 'Completed', sites } })
      )

      expect(result).toContain('data-testid="overseas-sites-intro"')
      expect(result).toMatch(
        /data-testid="overseas-sites-empty"[^>]*>\s*You have no overseas reprocessing sites\.\s*</
      )
      expect(result).not.toMatch(
        /overseas-sites-table|<table|site-row-|overseas-sites-count|govuk-pagination/
      )
      expect(result).toContain('data-testid="return-to-home-link"')
    }
  )

  test.each([
    ['only approved', [ors(1), ors(2)]],
    ['only registered', [ors(4, { selected: false })]]
  ])(
    'lists the sites, without the empty message, when there are %s ORSs',
    async (_case, sites) => {
      const result = await getPage(
        makeApp({ overseasSites: { sectionStatus: 'Completed', sites } })
      )

      expect(rowIds(result)).toEqual(sites.map((site) => site.siteId))
      expect(result).not.toContain('overseas-sites-empty')
      expect(result).toMatch(/<th[^>]*>\s*Actions\s*<\/th>/)
    }
  )

  test('renders under the Welsh path with Welsh-prefixed links', async () => {
    mockManageGets([makeApp()])

    const { statusCode, result } = await get(WELSH_PAGE_URL)

    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toContain('[Welsh] Manage overseas reprocessing sites')
    expect(result).toMatch(/\[Welsh\] Interim sites \(2\)/)
    expect(result).toContain(
      '[Welsh] Add new overseas reprocessing sites, change site details, withdraw sites from your accreditation and view or pay for your applications.'
    )
    expect(result).toMatch(/<th[^>]*>\s*\[Welsh\] ORS\s*<\/th>/)
    expect(result).toMatch(
      /data-testid="ors-status-tag-1"[^>]*>\s*\[Welsh\] Approved\s*</
    )
    expect(result).toMatch(
      /data-testid="ors-status-tag-4"[^>]*>\s*\[Welsh\] Registered\s*</
    )
    expect(result).toMatch(
      new RegExp(`href="/cy${MANAGE_URL}"[^>]*data-testid="back-link"`)
    )
    expect(result).toMatch(
      new RegExp(
        `href="/cy${MANAGE_URL}"[^>]*data-testid="return-to-home-link"[^>]*>\\s*\\[Welsh\\] Return to home\\s*<`
      )
    )
  })

  // RA-814: ten sites a page, as the Change requests page pages its list.
  describe('count line and paging', () => {
    const APPLICATION_ID = 'app-current'
    // 23 sites whose ORS IDs run opposite to their site IDs, so the list is
    // only in ORS ID order across pages if it is ordered before it is paged.
    // Even site IDs are approved, odd ones registered.
    const MANY_SITES = Array.from({ length: 23 }, (_, index) => {
      const siteId = index + 1
      return ors(siteId, {
        orsId: String(24 - siteId).padStart(3, '0'),
        selected: siteId % 2 === 0
      })
    })
    const sitesApp = (sites) =>
      makeApp({ overseasSites: { sectionStatus: 'Completed', sites } })
    const siteIdsFrom = (from, to) =>
      Array.from({ length: from - to + 1 }, (_, index) => from - index)

    async function getListPage(
      query,
      { sites = MANY_SITES, changes = noChangeRequests, url = PAGE_URL } = {}
    ) {
      mockManageGets([sitesApp(sites)], approvedRegistration, changes)
      const response = await get(`${url}${query}`)
      expect(response.statusCode).toBe(statusCodes.ok)
      return response
    }

    const countLine = (html) =>
      html.match(
        /<p[^>]*data-testid="overseas-sites-count"[^>]*>\s*([^<]+?)\s*<\/p>/
      )?.[1]

    const paginationLinks = (html) =>
      [
        ...html.matchAll(
          /class="govuk-link govuk-pagination__link" href="([^"]+)"(?: rel="(prev|next)")?/g
        )
      ].map(([, href, rel]) => [rel ?? 'page', href.replaceAll('&amp;', '&')])

    test.each([
      [6, SITES, 'Showing 1-6 of 6'],
      [10, MANY_SITES.slice(0, 10), 'Showing 1-10 of 10']
    ])(
      'shows all %i sites under a normal weight count line, with no pagination',
      async (count, sites, text) => {
        const { result } = await getListPage('', { sites })

        expect(rowIds(result)).toHaveLength(count)
        expect(countLine(result)).toBe(text)
        expect(result).toMatch(
          new RegExp(
            `<p class="govuk-body" data-testid="overseas-sites-count">\\s*${text}\\s*</p>`
          )
        )
        expect(result).not.toContain('govuk-pagination')
      }
    )

    test('marks the pagination for tests when there is more than one page', async () => {
      const { result } = await getListPage('')

      expect(result).toMatch(
        /<nav class="govuk-pagination"[^>]*data-testid="overseas-sites-pagination"/
      )
    })

    test('puts the count line above the table', async () => {
      const { result } = await getListPage('')
      const count = result.indexOf('data-testid="overseas-sites-count"')

      expect(count).toBeGreaterThan(-1)
      expect(count).toBeLessThan(
        result.indexOf('data-testid="overseas-sites-table"')
      )
    })

    test('shows the first ten sites by ORS ID, with pagination, when there are more', async () => {
      const { result } = await getListPage('')

      expect(rowIds(result)).toEqual(siteIdsFrom(23, 14))
      expect(countLine(result)).toBe('Showing 1-10 of 23')
      expect(paginationLinks(result)).toEqual([
        ['page', `${PAGE_URL}?page=1`],
        ['page', `${PAGE_URL}?page=2`],
        ['page', `${PAGE_URL}?page=3`],
        ['next', `${PAGE_URL}?page=2`]
      ])
      expect(result).toMatch(
        new RegExp(
          `href="${PAGE_URL}\\?page=1" aria-label="Page 1" aria-current="page"`
        )
      )
    })

    test('continues in ORS ID order on later pages, with the right ranges', async () => {
      const second = (await getListPage('?page=2')).result
      const third = (await getListPage('?page=3')).result

      expect(rowIds(second)).toEqual(siteIdsFrom(13, 4))
      expect(countLine(second)).toBe('Showing 11-20 of 23')
      expect(paginationLinks(second)).toEqual([
        ['prev', `${PAGE_URL}?page=1`],
        ['page', `${PAGE_URL}?page=1`],
        ['page', `${PAGE_URL}?page=2`],
        ['page', `${PAGE_URL}?page=3`],
        ['next', `${PAGE_URL}?page=3`]
      ])
      expect(rowIds(third)).toEqual([3, 2, 1])
      expect(countLine(third)).toBe('Showing 21-23 of 23')
      expect(paginationLinks(third).at(-1)).toEqual([
        'page',
        `${PAGE_URL}?page=3`
      ])
    })

    test('names the Previous and Next links and each page to screen readers', async () => {
      const { result } = await getListPage('?page=2')

      expect(result).toContain('aria-label="Pagination"')
      expect(result).toContain('aria-label="Page 3"')
      expect(result).toMatch(
        /rel="prev"[\s\S]*?Previous<span class="govuk-visually-hidden"> page<\/span>/
      )
      expect(result).toMatch(
        /rel="next"[\s\S]*?Next<span class="govuk-visually-hidden"> page<\/span>/
      )
    })

    test.each([
      ['a page past the last', '?page=99', 21, 23],
      ['page 0', '?page=0', 1, 10],
      ['a page that is not a number', '?page=last', 1, 10]
    ])('shows a valid page for %s', async (_case, query, from, to) => {
      const { result } = await getListPage(query)

      expect(countLine(result)).toBe(`Showing ${from}-${to} of 23`)
      expect(rowIds(result)).toHaveLength(to - from + 1)
    })

    test('keeps the Welsh prefix and labels in the count line and pagination', async () => {
      const { result } = await getListPage('?page=2', { url: WELSH_PAGE_URL })

      expect(countLine(result)).toBe('[Welsh] Showing 11-20 of 23')
      expect(paginationLinks(result)).toEqual([
        ['prev', `/cy${PAGE_URL}?page=1`],
        ['page', `/cy${PAGE_URL}?page=1`],
        ['page', `/cy${PAGE_URL}?page=2`],
        ['page', `/cy${PAGE_URL}?page=3`],
        ['next', `/cy${PAGE_URL}?page=3`]
      ])
      expect(result).toContain('aria-label="[Welsh] Pagination"')
      expect(result).toContain('aria-label="[Welsh] Page 3"')
      expect(result).toMatch(
        /rel="prev"[\s\S]*?\[Welsh\] Previous<span class="govuk-visually-hidden"> \[Welsh\] page<\/span>/
      )
    })

    // Worked out from the whole list, so the same on every page. The pending
    // banner gives way to the requests banner, so each is checked alone.
    test.each(['', '?page=2', '?page=3'])(
      'counts pending sites across all pages (%s)',
      async (query) => {
        const changes = {
          ...noChangeRequests,
          sites: [
            // Page 1 and page 3.
            { siteId: 21, pendingRequestStatus: 'Submitted' },
            { siteId: 3, pendingRequestStatus: 'Submitted' }
          ]
        }

        const { result } = await getListPage(query, { changes })

        expect(result).toContain(
          'any other changes to these overseas reprocessing sites until'
        )
      }
    )

    test.each(['', '?page=2', '?page=3'])(
      'counts ready requests on every page (%s)',
      async (query) => {
        const changes = {
          ...noChangeRequests,
          sites: [
            // Page 2.
            { siteId: 9, pendingRequestStatus: 'InProgress' }
          ],
          activeRequest: { status: 'InProgress', sites: [{ siteId: 9 }] }
        }

        const { result } = await getListPage(query, { changes })

        expect(result).toContain(
          'There&#39;s currently a change application ready to submit.'
        )
      }
    )

    test('Add to accreditation works for a site on page 2, on a first visit straight to that page', async () => {
      const { result, headers } = await getListPage('?page=2')
      const action = `/accreditation/manage-overseas-sites/${APPLICATION_ID}/sites/13`
      expect(actions(result, 13)).toContain(`action="${action}"`)

      const post = vi.spyOn(apiClient, 'post').mockResolvedValue({})
      const cookie = [headers['set-cookie']]
        .flat()
        .map((value) => value.split(';')[0])
        .join('; ')
      const response = await page.server.inject({
        method: 'POST',
        url: action,
        headers: { cookie }
      })

      expect(post).toHaveBeenCalledWith(
        `/api/v1/accreditation-changes/reex-org-123/${APPLICATION_ID}/requests/current/sites`,
        { siteId: 13 }
      )
      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(response.headers.location).toBe(
        `/accreditation/manage-overseas-sites/${APPLICATION_ID}/add/13`
      )
    })

    // RA-902: a refused Add to accreditation says why on the list, once.
    test.each([404, 409])(
      'a refused Add to accreditation (%i) shows its reason on the list once',
      async (status) => {
        const { headers } = await getListPage('?page=2', {
          changes: {
            ...noChangeRequests,
            sites: [{ siteId: 9 }],
            registrationReference: REGISTRATION_NUMBER,
            materialType: MATERIAL
          }
        })
        vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(status))
        const cookieOf = (response) =>
          [response.headers['set-cookie'] ?? headers['set-cookie']]
            .flat()
            .map((value) => value.split(';')[0])
            .join('; ')
        const refused = await page.server.inject({
          method: 'POST',
          url: `/accreditation/manage-overseas-sites/${APPLICATION_ID}/sites/13`,
          headers: { cookie: cookieOf({ headers }) }
        })
        expect(refused.statusCode).toBe(statusCodes.redirect)

        const cookie = cookieOf(refused)
        const list = await page.server.inject({
          method: 'GET',
          url: refused.headers.location,
          headers: { cookie }
        })
        expect(list.result).toMatch(
          /data-testid="ors-problem">This overseas site could not be added to the accreditation/
        )
        const again = await page.server.inject({
          method: 'GET',
          url: refused.headers.location,
          headers: { cookie: cookieOf(list) }
        })
        expect(again.result).not.toContain('data-testid="ors-problem"')
      }
    )
  })

  describe('with the frontend stub API', () => {
    beforeEach(() => {
      vi.useRealTimers()
      // RA-492: the accreditation-changes API is served by the persistent
      // stub only.
      vi.spyOn(apiClient, 'get').mockImplementation((url) =>
        url.startsWith('/api/v1/accreditation-changes/')
          ? persistentGet(url)
          : stubApiClient.get(url)
      )
      operatorCanAccessOrganisation.mockResolvedValue(true)
    })

    // RA-876: a row shows only its ORS's own status.
    const statusTags = (html, label) =>
      html.match(
        new RegExp(
          `data-testid="ors-status-tag-\\d+"[^>]*>\\s*${label}\\s*<`,
          'g'
        )
      ) ?? []

    test('shows the stub exporter’s ORSs under their own status, each with its change’s one action, and interim sites', async () => {
      const { statusCode, result } = await get(
        `/manage/${MANAGE_EXPORTER_ORG.orgId}/${exporterRegistrationNumber(currentYear(), MANAGE_EXPORTER_ORG.orgId)}/Plastic/overseas-sites`
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(statusTags(result, 'Approved')).toHaveLength(3)
      expect(statusTags(result, 'Registered')).toHaveLength(1)
      expect(result).not.toContain('site-status-tag-')
      // Every stub ORS is in a change: the stub's submissions are paid.
      expect(result.match(/data-testid="view-request-/g)).toHaveLength(8)
      expect(result).toContain(
        'change-requests?reference=CR26050018A008" data-testid="view-request-901801"'
      )
      expect(result).toContain(
        'change-application" data-testid="view-request-901807"'
      )
      expect(result).toMatch(/Interim sites \(2\)/)
      // Dragon Recyclers is registered only, and its interim site shows too.
      expect(result).toContain('Saigon Port Storage')
    })

    // The stub's new ORSs, after the existing ORSs.
    test('lists the stub exporter’s new ORSs, Submitted with their ORS ids and Draft without', async () => {
      const { result } = await get(
        `/manage/${MANAGE_EXPORTER_ORG.orgId}/${exporterRegistrationNumber(currentYear(), MANAGE_EXPORTER_ORG.orgId)}/Plastic/overseas-sites`
      )

      const names = [
        'Klang Polymer Recovery Sdn Bhd',
        'Bordeaux Plastiques SAS',
        'Surabaya Plastic Recovery PT',
        'Valencia Reciclaje SL'
      ]
      for (const name of names) {
        expect(result).toContain(name)
      }
      expect(result).toContain('22 Jalan Perusahaan, Malaysia')
      expect(result.indexOf('Dragon Recyclers')).toBeLessThan(
        result.indexOf(names[0])
      )
    })

    // RA-697 task 012: org 50021 has a registration and no accreditation.
    test('shows the registration-only exporter’s four ORSs, all Registered, three with View change application', async () => {
      const { statusCode, result } = await get(
        `/manage/${REGISTRATION_ONLY_ORG.orgId}/${exporterRegistrationNumber(currentYear(), REGISTRATION_ONLY_ORG.orgId)}/Plastic/overseas-sites`
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(statusTags(result, 'Approved')).toHaveLength(0)
      expect(statusTags(result, 'Registered')).toHaveLength(4)
      expect(result.match(/data-testid="view-request-/g)).toHaveLength(3)
      for (const name of [
        'Porto Plasticos Lda',
        'Milano Riciclo SpA',
        'Penang Polymers Sdn Bhd',
        'Jakarta Daur Ulang PT'
      ]) {
        expect(result).toContain(name)
      }
      expect(result).not.toMatch(/add-to-accreditation-|pay-request-|<form /)
      expect(result).toContain('Leixoes Port Storage')
    })

    // Org 50022: registered, with no accreditation and no registered ORSs.
    test('shows the empty message for the exporter with no overseas sites', async () => {
      const { statusCode, result } = await get(
        `/manage/${NO_OVERSEAS_SITES_ORG.orgId}/${exporterRegistrationNumber(currentYear(), NO_OVERSEAS_SITES_ORG.orgId)}/Plastic/overseas-sites`
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="overseas-sites-empty"')
      expect(result).not.toContain('overseas-sites-table')
    })
  })

  // RA-492: the operator's in-year requests to add registered ORSs.
  describe('in-year change requests', () => {
    // RA-659: the change application is on the manage path.
    const REQUESTS_URL = `${MANAGE_URL}/change-application`
    const OLD_REQUESTS_URL =
      '/accreditation/manage-overseas-sites/app-current/requests'
    const changes = (statusBySiteId, activeSites = []) => ({
      ...noChangeRequests,
      sites: Object.entries(statusBySiteId).map(([siteId, status]) => ({
        siteId: Number(siteId),
        pendingRequestStatus: status
      })),
      activeRequest: activeSites.length
        ? { status: 'InProgress', sites: activeSites }
        : null
    })

    async function getWithChanges(view) {
      const spy = mockManageGets([makeApp()], approvedRegistration, view)
      const response = await get(PAGE_URL)
      expect(response.statusCode).toBe(statusCodes.ok)
      return { result: response.result, spy }
    }

    // RA-876: an ORS with an active change shows only its own status, and one
    // action, which follows its submission's state.
    describe('the action of an ORS with an active change', () => {
      const NEW_ITEM = 'aaaaaaaa-0000-4000-8000-000000000003'
      const NEW_ROW = `new-${NEW_ITEM}`
      const LIST_URL = `${MANAGE_URL}/change-requests`
      const PAY_URL = `${MANAGE_URL}/change-applications/r-add?from=overseas-sites`
      const submittedView = {
        ...changes({ 1: 'Submitted', 5: 'Submitted', 7: 'InProgress' }, [
          { siteId: 7, status: 'InProgress' }
        ]),
        requests: [
          {
            requestId: 'r-draft',
            status: 'InProgress',
            sites: [{ siteId: 7, orsId: '007', status: 'InProgress' }]
          },
          {
            requestId: 'r-update',
            status: 'Submitted',
            submissionReference: 'SUB/UPD 1',
            sites: [
              {
                siteId: 1,
                orsId: '001',
                changeType: 'update-overseas-site',
                status: 'Submitted'
              }
            ]
          },
          {
            requestId: 'r-add',
            status: 'Submitted',
            submissionReference: 'SUB-ADD-2',
            sites: [
              {
                siteId: 5,
                orsId: '005',
                changeType: 'add-overseas-site',
                status: 'Submitted'
              },
              {
                siteId: -1,
                orsId: '009',
                itemId: NEW_ITEM,
                siteName: 'Lisbon Plastics',
                changeType: 'add-new-overseas-site',
                status: 'Submitted',
                effective: { addressLine1: '1 Rua Nova', country: 'Portugal' }
              }
            ]
          }
        ]
      }

      async function getWithStatuses(statuses, view = submittedView) {
        const spy = mockManageGets(
          [makeApp()],
          approvedRegistration,
          view,
          statuses
        )
        const response = await get(PAGE_URL)
        expect(response.statusCode).toBe(statusCodes.ok)
        return { result: response.result, spy }
      }

      // Every link in the row's Actions cell, with its text less the
      // visually hidden site name.
      const links = (html, siteId) =>
        [
          ...actions(html, siteId).matchAll(
            /<a [^>]*href="([^"]+)" data-testid="([^"]+)">([^<]*)</g
          )
        ].map(([, href, testId, text]) => ({ href, testId, text }))

      const viewChange = (siteId, href) => ({
        href,
        testId: `view-request-${siteId}`,
        text: 'View change application'
      })
      const viewAndPay = (siteId) => ({
        href: PAY_URL,
        testId: `pay-request-${siteId}`,
        text: 'View and pay'
      })
      const filteredList = (reference) =>
        `${LIST_URL}?reference=${encodeURIComponent(reference)}`

      test.each(['Outstanding', 'InProgress', 'Unknown'])(
        'an ORS whose %s submission is unpaid shows View and pay, to its in-year change application from this page',
        async (state) => {
          const { result } = await getWithStatuses([
            { requestId: 'r-update', state: 'Paid' },
            { requestId: 'r-add', state }
          ])

          expect(links(result, 5)).toEqual([viewAndPay(5)])
          expect(links(result, NEW_ROW)).toEqual([viewAndPay(NEW_ROW)])
          expect(actions(result, 5)).toContain(
            'View and pay<span class="govuk-visually-hidden"> ORS 5</span>'
          )
          expect(links(result, 1)).toEqual([
            viewChange(1, filteredList('SUB/UPD 1'))
          ])
        }
      )

      test.each(['Paid', 'NotCharged', 'PayingByBankTransfer'])(
        'an ORS whose submission is %s shows View change application, to the in-year list filtered by its reference',
        async (state) => {
          const { result } = await getWithStatuses([
            { requestId: 'r-update', state },
            { requestId: 'r-add', state }
          ])

          expect(links(result, 1)).toEqual([
            viewChange(1, filteredList('SUB/UPD 1'))
          ])
          expect(links(result, 5)).toEqual([
            viewChange(5, filteredList('SUB-ADD-2'))
          ])
          expect(links(result, NEW_ROW)).toEqual([
            viewChange(NEW_ROW, filteredList('SUB-ADD-2'))
          ])
          expect(result).not.toContain('pay-request-')
        }
      )

      test('a submission with no payment status was never charged, so it is paid', async () => {
        const { result } = await getWithStatuses([])

        expect(links(result, 5)).toEqual([
          viewChange(5, filteredList('SUB-ADD-2'))
        ])
      })

      test('an ORS in the draft shows View change application, to the draft submission page', async () => {
        const { result } = await getWithStatuses([
          { requestId: 'r-draft', state: 'Outstanding' }
        ])

        expect(links(result, 7)).toEqual([viewChange(7, REQUESTS_URL)])
        expect(actions(result, 7)).toContain(
          'View change application<span class="govuk-visually-hidden"> ORS 7</span>'
        )
      })

      test('falls back to View change application on the filtered list, keeping the page up, when the payment statuses cannot be read', async () => {
        const { result } = await getWithStatuses(new Error('down'))

        expect(links(result, 5)).toEqual([
          viewChange(5, filteredList('SUB-ADD-2'))
        ])
        expect(links(result, 7)).toEqual([viewChange(7, REQUESTS_URL)])
      })

      test('links to the whole in-year list when the submission is not found', async () => {
        const { result } = await getWithStatuses(
          [{ requestId: 'r-add', state: 'Outstanding' }],
          changes({ 4: 'Submitted' })
        )

        expect(links(result, 4)).toEqual([viewChange(4, LIST_URL)])
      })

      test('shows only each ORS’s own status, with no change tag, and "-" for a new ORS', async () => {
        const { result } = await getWithStatuses([
          { requestId: 'r-add', state: 'Outstanding' }
        ])

        expect(result).not.toContain('site-status-tag-')
        expect(statusCell(result, 1)).toMatch(
          /govuk-tag--green" data-testid="ors-status-tag-1">\s*Approved\s*</
        )
        for (const id of [5, 7]) {
          expect(statusCell(result, id)).toMatch(
            new RegExp(
              `govuk-tag--grey" data-testid="ors-status-tag-${id}">\\s*Registered\\s*<`
            )
          )
        }
        expect(statusCell(result, NEW_ROW)).toMatch(
          /data-testid="ors-status-empty-new-[^"]+">-</
        )
      })

      test('no longer says "Pay for this application" or "View this application"', async () => {
        const { result } = await getWithStatuses([
          { requestId: 'r-add', state: 'Outstanding' }
        ])

        expect(result).not.toMatch(
          /Pay for this application|View this application/
        )
      })

      test('shows the draft banner, not the being assessed banner as well', async () => {
        const { result } = await getWithStatuses([
          { requestId: 'r-add', state: 'Outstanding' }
        ])

        expect(result).toContain('data-testid="requests-banner"')
        expect(result).not.toContain('data-testid="pending-change-banner"')
      })

      test('shows the being assessed banner when there is no draft', async () => {
        const { result } = await getWithStatuses(
          [{ requestId: 'r-update', state: 'Outstanding' }],
          {
            ...submittedView,
            sites: submittedView.sites.filter((site) => site.siteId !== 7),
            activeRequest: null,
            requests: submittedView.requests.slice(1)
          }
        )

        expect(result).toContain('data-testid="pending-change-banner"')
        expect(result).not.toContain('data-testid="requests-banner"')
      })

      test('keeps the Welsh prefix on each action', async () => {
        mockManageGets([makeApp()], approvedRegistration, submittedView, [
          { requestId: 'r-add', state: 'Outstanding' }
        ])
        const { result } = await get(WELSH_PAGE_URL)

        expect(actions(result, 5)).toContain(`href="/cy${PAY_URL}"`)
        expect(actions(result, 1)).toContain(
          `href="/cy${filteredList('SUB/UPD 1')}"`
        )
        expect(actions(result, 7)).toContain(`href="/cy${REQUESTS_URL}"`)
      })
    })

    test('reads the requests for the accreditation on the page', async () => {
      const { spy } = await getWithChanges(noChangeRequests)

      expect(spy).toHaveBeenCalledWith(
        '/api/v1/accreditation-changes/reex-org-123/app-current'
      )
    })

    test('a registered ORS in no request offers Add to accreditation as a crumb-protected POST, naming the site to screen readers', async () => {
      const { result } = await getWithChanges(noChangeRequests)

      expect(actions(result, 4)).toMatch(
        /action="\/accreditation\/manage-overseas-sites\/app-current\/sites\/4"[\s\S]*?name="crumb"[\s\S]*?data-testid="add-to-accreditation-4">\s*Add to accreditation<span class="govuk-visually-hidden"> Registered Only Ltd<\/span>/
      )
      expect(actions(result, 5)).toContain(
        'data-testid="add-to-accreditation-5"'
      )
      for (const id of [1, 2, 3]) {
        expect(actions(result, id)).not.toContain(`add-to-accreditation-${id}`)
      }
      expect(result).not.toContain('data-testid="pending-change-banner"')
      expect(result).not.toContain('data-testid="requests-banner"')
    })

    test.each(['Rejected', 'Withdrawn'])(
      'a registered ORS whose request was %s offers Add to accreditation again',
      async (status) => {
        const { result } = await getWithChanges(changes({ 4: status }))

        expect(actions(result, 4)).toContain(
          'data-testid="add-to-accreditation-4"'
        )
        expect(statusCell(result, 4)).not.toContain('site-status-tag-4')
      }
    )

    // RA-814: a change request never moves a site between Approved and
    // Registered. RA-876: the site's own status shows whether or not a change
    // is active, with no change tag.
    test('a change request on a site leaves its own status alone', async () => {
      const { result } = await getWithChanges(
        changes({ 1: 'Submitted', 2: 'InProgress', 5: 'Submitted' }, [
          { siteId: 2 }
        ])
      )

      expect(statusCell(result, 1)).toMatch(/>\s*Approved\s*</)
      expect(statusCell(result, 2)).toMatch(/>\s*Approved\s*</)
      expect(statusCell(result, 5)).toMatch(/>\s*Registered\s*</)
      expect(result).not.toMatch(
        /site-status-tag-|>\s*Submitted\s*<|>\s*Draft\s*</
      )
    })

    test('RA-682 AC03: an approved ORS a submitted request holds stays Approved, with View change application and no Change', async () => {
      const { result } = await getWithChanges(changes({ 1: 'Submitted' }))

      expect(statusCell(result, 1)).toMatch(
        /<strong class="govuk-tag govuk-tag--green" data-testid="ors-status-tag-1">\s*Approved\s*</
      )
      expect(actions(result, 1)).toContain('data-testid="view-request-1"')
      expect(actions(result, 1)).not.toContain('data-testid="change-site-1"')
      expect(actions(result, 1)).not.toContain('data-testid="withdraw-site-1"')
      expect(actions(result, 2)).toContain('data-testid="change-site-2"')
    })

    // RA-698 AC09: an open query holds only the queried
    // ORS (Submitted, by the one-active-change rule); every other ORS can still
    // be added, changed or withdrawn.
    test.each([
      ['an approved', 1],
      ['a registered', 4]
    ])(
      'RA-698: %s Queried ORS shows only View change application while the query is open; the others keep theirs',
      async (_, queried) => {
        const { result } = await getWithChanges({
          ...changes({ [queried]: 'Submitted' }),
          hasOpenQuery: true
        })

        expect(statusCell(result, queried)).toContain(
          `data-testid="ors-status-tag-${queried}"`
        )
        expect(actions(result, queried)).toContain(
          `data-testid="view-request-${queried}"`
        )
        for (const action of [
          'add-to-accreditation',
          'change-site',
          'withdraw-site'
        ]) {
          expect(actions(result, queried)).not.toContain(
            `data-testid="${action}-${queried}"`
          )
        }
        expect(actions(result, 2)).toContain('data-testid="change-site-2"')
        expect(actions(result, 2)).toContain('data-testid="withdraw-site-2"')
        expect(actions(result, 5)).toContain(
          'data-testid="add-to-accreditation-5"'
        )
        if (queried !== 4) {
          expect(actions(result, 4)).toContain(
            'data-testid="add-to-accreditation-4"'
          )
        }
      }
    )

    // The one-active-change rule, with or without a query open: a draft add
    // (4), a submitted add (5), and an approved ORS's update (1) or withdrawal
    // (2) awaiting a decision hold their ORS.
    test.each([false, true])(
      'an ORS with an active change offers no Add, Change or Withdraw (open query: %s)',
      async (hasOpenQuery) => {
        const { result } = await getWithChanges({
          ...changes(
            { 1: 'Submitted', 2: 'Submitted', 4: 'InProgress', 5: 'Submitted' },
            [{ siteId: 4 }]
          ),
          hasOpenQuery
        })

        for (const id of [1, 2, 4, 5]) {
          for (const action of [
            'add-to-accreditation',
            'change-site',
            'withdraw-site'
          ]) {
            expect(actions(result, id)).not.toContain(
              `data-testid="${action}-${id}"`
            )
          }
        }
      }
    )

    test('RA-682: an approved ORS whose change is in the draft stays Approved, with View change application to the draft submission page, and no Change', async () => {
      const { result } = await getWithChanges(
        changes({ 1: 'InProgress' }, [{ siteId: 1 }])
      )

      expect(statusCell(result, 1)).toMatch(
        /data-testid="ors-status-tag-1"[^>]*>\s*Approved\s*</
      )
      expect(actions(result, 1)).toContain(
        `href="${REQUESTS_URL}" data-testid="view-request-1"`
      )
      expect(actions(result, 1)).not.toContain('data-testid="change-site-1"')
    })

    test.each([
      ['its update', 'update-overseas-site'],
      ['its withdrawal', 'withdraw-overseas-site']
    ])(
      'RA-876: an approved ORS with %s in the draft links to the draft submission page',
      async (_, changeType) => {
        const { result } = await getWithChanges(
          changes({ 1: 'InProgress' }, [{ siteId: 1, changeType }])
        )

        expect(actions(result, 1)).toContain(
          `href="${REQUESTS_URL}" data-testid="view-request-1"`
        )
      }
    )

    test('RA-683: a free registered ORS offers Change to its details page', async () => {
      const { result } = await getWithChanges(noChangeRequests)

      expect(actions(result, 4)).toContain(
        `href="${MANAGE_URL}/update-registered-ors/004" data-testid="change-site-4"`
      )
    })

    test('RA-683: a registered ORS held by a request has no Change', async () => {
      const { result } = await getWithChanges(changes({ 4: 'Submitted' }, []))

      expect(actions(result, 4)).not.toContain('change-site-4')
      expect(statusCell(result, 4)).toMatch(/Registered/)
    })

    // RA-876: the draft submission page, not the update's own check your
    // answers.
    test('RA-683: a registered ORS with its details change in the draft stays Registered, with View change application to the draft submission page', async () => {
      const { result } = await getWithChanges(
        changes({ 4: 'InProgress' }, [
          {
            siteId: 4,
            changeType: 'update-overseas-site',
            selected: false
          }
        ])
      )

      expect(statusCell(result, 4)).toMatch(/Registered/)
      expect(actions(result, 4)).toContain(
        `href="${REQUESTS_URL}" data-testid="view-request-4"`
      )
      expect(actions(result, 4)).not.toContain('check-your-answers')
      expect(actions(result, 4)).not.toContain('change-site-4')
    })

    test('AC10: a site in the in-progress request shows View change application, with the requests banner', async () => {
      const { result } = await getWithChanges(
        changes({ 4: 'InProgress' }, [{ siteId: 4 }])
      )
      const registered = actions(result, 4)

      expect(statusCell(result, 4)).toMatch(
        /govuk-tag--grey" data-testid="ors-status-tag-4"[^>]*>\s*Registered\s*</
      )
      expect(registered).toContain(
        `href="${REQUESTS_URL}" data-testid="view-request-4">View change application<span class="govuk-visually-hidden"> Registered Only Ltd</span></a>`
      )
      expect(registered).not.toContain('add-to-accreditation-4')
      expect(actions(result, 5)).toContain(
        'data-testid="add-to-accreditation-5"'
      )
    })

    // RA-876: Figma's banner.
    test('the requests banner reads as Figma, linking to the draft submission page', async () => {
      const { result } = await getWithChanges(
        changes({ 4: 'InProgress' }, [{ siteId: 4 }])
      )

      expect(result).toMatch(
        /data-testid="requests-banner"[\s\S]*?id="requests-banner-title">\s*In-year change application\s*<[\s\S]*?There&#39;s currently a change application ready to submit\.[\s\S]*?href="\/manage\/org-123\/R27EX0500180001PL\/Plastic\/change-application" data-testid="view-requests-link">View change application</
      )
    })

    test('the Welsh requests banner has placeholders for its copy', async () => {
      mockManageGets(
        [makeApp()],
        approvedRegistration,
        changes({ 4: 'InProgress' }, [{ siteId: 4 }])
      )
      const { result } = await get(WELSH_PAGE_URL)

      expect(result).toContain('[Welsh] In-year change application')
      expect(result).toContain(
        '[Welsh] There&#39;s currently a change application ready to submit.'
      )
      expect(result).toMatch(
        /data-testid="view-requests-link">\[Welsh\] View change application</
      )
    })

    // RA-697: e.g. a registration-only draft. RA-659: the registration has
    // one draft, which the change application shows, so View goes there.
    test('a site in progress in another draft shows View change application to the draft submission page, and no Add to accreditation', async () => {
      const { result } = await getWithChanges(changes({ 4: 'InProgress' }))
      const registered = actions(result, 4)

      expect(registered).toContain(
        `href="${REQUESTS_URL}" data-testid="view-request-4"`
      )
      expect(registered).not.toContain('add-to-accreditation-4')
    })

    test('AC09: a registered site in a submitted request stays Registered, with only View change application, and the pending banner', async () => {
      const { result } = await getWithChanges(changes({ 5: 'Submitted' }))
      const registered = actions(result, 5)

      expect(statusCell(result, 5)).toMatch(
        /data-testid="ors-status-tag-5"[^>]*>\s*Registered\s*</
      )
      expect(registered).not.toContain('add-to-accreditation-5')
      expect(registered).toContain('data-testid="view-request-5"')
      expect(result).toMatch(
        /data-testid="pending-change-banner"[\s\S]*Your in-year change application is being assessed by your regulator\. You will not be able to apply for any other changes to this overseas reprocessing site until/
      )
      expect(result).toMatch(
        /class="govuk-notification-banner app-notification-banner--full-width"[^>]*data-testid="pending-change-banner"/
      )
      expect(result).not.toContain('data-testid="requests-banner"')
    })

    // User, 2026-11-27: the requests banner replaces the pending banner when
    // both apply, so the page shows one.
    test('shows the requests banner for several changes, and not the pending banner as well', async () => {
      const { result } = await getWithChanges(
        changes({ 4: 'Submitted', 5: 'Submitted', 7: 'InProgress' }, [
          { siteId: 7 },
          { siteId: 8 }
        ])
      )

      expect(result).toContain(
        'There&#39;s currently a change application ready to submit.'
      )
      expect(result).not.toContain('data-testid="pending-change-banner"')
    })

    // User, 2026-11-27: one banner for every site the regulator is reviewing,
    // approved sites' updates (RA-682) and registered sites' additions alike.
    test('the pending banner counts approved and registered sites in submitted requests together', async () => {
      const { result } = await getWithChanges(
        changes({ 1: 'Submitted', 5: 'Submitted' })
      )

      expect(result).toMatch(
        /data-testid="pending-change-banner"[\s\S]*any other changes to these overseas reprocessing sites until/
      )
    })

    test("marks each row's Actions cell for tests", async () => {
      const { result } = await getWithChanges(noChangeRequests)

      expect(result).toMatch(
        /<td class="govuk-table__cell app-ors-table__actions-cell" data-testid="site-actions-1">[\s\S]*?data-testid="change-site-1"/
      )
      expect(result).toMatch(
        /<td class="govuk-table__cell app-ors-table__actions-cell" data-testid="site-actions-4">[\s\S]*?data-testid="add-to-accreditation-4"/
      )
    })

    test("renders RA-425's page without RA-492 actions when the requests cannot be retrieved", async () => {
      const { result } = await getWithChanges(
        apiError(statusCodes.internalServerError)
      )

      expect(rowIds(result)).toEqual([1, 2, 3, 4, 5, 7])
      // Only the statuses, which come from the accreditation, remain.
      expect(result).toMatch(/data-testid="ors-status-tag-1"[^>]*>\s*Approved/)
      expect(result).toMatch(
        /data-testid="ors-status-tag-4"[^>]*>\s*Registered/
      )
      expect(result).not.toMatch(
        /add-to-accreditation-|site-status-tag-|view-request-|pending-change-banner|requests-banner|<form /
      )
    })

    // The backend's change view names the organisation by ReEx's id, which
    // /manage 404s: the in-year pages link back with the number the manage
    // page's URL carried.
    test('the old change application URL redirects to the manage path by the organisation number, not ReEx id', async () => {
      const view = {
        ...changes({ 4: null }),
        organisationId: 'reex-org-123',
        registrationReference: REGISTRATION_NUMBER,
        materialType: MATERIAL
      }
      mockManageGets([makeApp()], approvedRegistration, view)
      const { headers } = await get(PAGE_URL)
      const cookie = [headers['set-cookie']]
        .flat()
        .map((value) => value.split(';')[0])
        .join('; ')

      const { statusCode, headers: redirect } = await page.server.inject({
        url: OLD_REQUESTS_URL,
        headers: { cookie }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(redirect.location).toBe(REQUESTS_URL)
    })
  })

  // RA-697 task 012: an exporter with an Approved registration and no
  // Approved current-year accreditation.
  describe('registration only', () => {
    const REGISTRATION_VIEW_URL = `/api/v1/accreditation-changes/reex-org-123/registrations/${REGISTRATION_ID}/${MATERIAL}`
    // The registration view: every registered ORS, none selected.
    const registrationView = (sites) => ({
      ...noChangeRequests,
      applicationId: null,
      accreditationReference: null,
      sites: sites.map(({ pendingRequestStatus = null, ...site }) => ({
        siteId: site.siteId,
        orsId: site.orsId,
        accreditationStatus: 'Registered',
        pendingRequestId: pendingRequestStatus ? 'req-1' : null,
        pendingRequestStatus,
        lockedFields: [],
        site
      }))
    })
    const REGISTERED_SITES = [
      ors(1, {
        selected: false,
        siteName: 'Porto Plasticos',
        country: 'Portugal',
        interimSites: [interimSite(10, { siteName: 'Leixoes Store' })]
      }),
      ors(2, { selected: false }),
      ors(3, { selected: false })
    ]

    // The accreditation session keys as the page's response goes out.
    let session = null
    beforeAll(() => {
      page.server.ext('onPreResponse', (request, h) => {
        if (request.path.endsWith('/overseas-sites')) {
          session = Object.fromEntries(
            Object.entries(ACCREDITATION_SESSION_KEYS).map(([name, key]) => [
              name,
              request.yar?.get(key) ?? null
            ])
          )
        }
        return h.continue
      })
    })
    beforeEach(() => {
      session = null
    })

    async function getRegistrationOnly(
      view = registrationView(REGISTERED_SITES)
    ) {
      const spy = mockManageGets([], registrationOnlyExporter, view)
      const response = await get(PAGE_URL)
      expect(response.statusCode).toBe(statusCodes.ok)
      return { result: response.result, spy }
    }

    test('reads the sites from the registration view', async () => {
      const { spy } = await getRegistrationOnly()

      expect(spy).toHaveBeenCalledWith(REGISTRATION_VIEW_URL)
    })

    test('captions the page from the registration', async () => {
      const { result } = await getRegistrationOnly()

      expect(result).toMatch(
        /data-testid="page-caption"[^>]*>\s*Reg Only Exports Ltd \(2027, Plastic\)\s*</
      )
    })

    test('introduces the page without mentioning an accreditation', async () => {
      const { result } = await getRegistrationOnly()

      expect(result).toMatch(
        /data-testid="overseas-sites-intro"[^>]*>\s*Add new overseas reprocessing sites, change site details and view your applications\.\s*</
      )
    })

    test('shows the intro and the empty message, with no table, when the registration has no ORSs', async () => {
      const { result } = await getRegistrationOnly(registrationView([]))

      expect(result).toContain(
        'Add new overseas reprocessing sites, change site details and view your applications.'
      )
      expect(result).toContain('data-testid="overseas-sites-empty"')
      expect(result).not.toContain('overseas-sites-table')
    })

    test('lists every registered ORS by ORS ID with its name, address and interim sites', async () => {
      const { result } = await getRegistrationOnly(
        registrationView([
          REGISTERED_SITES[0],
          { ...REGISTERED_SITES[1], orsId: '010' },
          { ...REGISTERED_SITES[2], orsId: '002' }
        ])
      )

      expect(rowIds(result)).toEqual([1, 3, 2])
      const [siteName, status] = cells(siteRow(result, 1))
      expect(siteName).toMatch(/data-testid="site-orsid-1"[^>]*>\s*001\s*</)
      expect(siteName).toMatch(
        /data-testid="site-name-1"[^>]*>\s*Porto Plasticos\s*</
      )
      expect(siteName).toMatch(
        /data-testid="site-address-1"[^>]*>\s*1 Industrieweg, Portugal\s*</
      )
      expect(siteName).toContain('interim-sites-disclosure-1"')
      expect(siteName).toContain('Leixoes Store')
      expect(status).toMatch(/govuk-tag--grey[^>]*>\s*Registered\s*</)
    })

    test('tags an ORS Registered even if the view marks it selected', async () => {
      const { result } = await getRegistrationOnly(
        registrationView([ors(1), ors(2, { selected: false })])
      )

      expect(result).toMatch(
        /data-testid="ors-status-tag-1"[^>]*>\s*Registered\s*</
      )
      expect(result).not.toContain('Approved')
      expect(result).not.toContain('site-status-tag-1')
    })

    test('offers no "Add to accreditation" on any ORS', async () => {
      const { result } = await getRegistrationOnly()

      expect(result).not.toMatch(/add-to-accreditation-|<form /)
    })

    // RA-876: a registration is never charged, so its submission is paid.
    test('shows a submitted ORS as Registered, with View change application to the in-year list', async () => {
      const { result } = await getRegistrationOnly(
        registrationView(
          REGISTERED_SITES.map((site) => ({
            ...site,
            pendingRequestStatus: site.siteId === 2 ? 'Submitted' : null
          }))
        )
      )

      expect(statusCell(result, 2)).toMatch(
        /data-testid="ors-status-tag-2"[^>]*>\s*Registered\s*</
      )
      expect(actions(result, 2)).toContain(
        `href="${MANAGE_URL}/change-requests" data-testid="view-request-2"`
      )
      expect(result).toContain('data-testid="pending-change-banner"')
      expect(result).not.toMatch(/add-to-accreditation-|<form /)
    })

    test('words the pending banner the same for registration only', async () => {
      const { result } = await getRegistrationOnly(
        registrationView(
          REGISTERED_SITES.map((site) => ({
            ...site,
            pendingRequestStatus: site.siteId === 2 ? 'Submitted' : null
          }))
        )
      )

      expect(result).toContain(
        'Your in-year change application is being assessed by your regulator. You will not be able to apply for any other changes to this overseas reprocessing site until they make their determination.'
      )
    })

    test('words the registration pending banner in the plural for several sites', async () => {
      const { result } = await getRegistrationOnly(
        registrationView(
          REGISTERED_SITES.map((site) => ({
            ...site,
            pendingRequestStatus: site.siteId === 1 ? null : 'Submitted'
          }))
        )
      )

      expect(result).toContain(
        'Your in-year change application is being assessed by your regulator. You will not be able to apply for any other changes to these overseas reprocessing sites until they make their determinations.'
      )
    })

    // RA-492's View link has no registration-only page yet. RA-659: the
    // change application is on the manage path, so the banner links to it.
    test('shows an in-progress ORS as Registered, with View change application and the requests banner both linking to the change application', async () => {
      const { result } = await getRegistrationOnly({
        ...registrationView(
          REGISTERED_SITES.map((site) => ({
            ...site,
            pendingRequestStatus: site.siteId === 3 ? 'InProgress' : null
          }))
        ),
        activeRequest: { status: 'InProgress', sites: [{ siteId: 3 }] }
      })

      expect(statusCell(result, 3)).toMatch(
        /data-testid="ors-status-tag-3"[^>]*>\s*Registered\s*</
      )
      expect(result).toContain('data-testid="requests-banner"')
      expect(result).toContain(
        `href="${MANAGE_URL}/change-application" data-testid="view-requests-link"`
      )
      expect(actions(result, 3)).toContain(
        `href="${MANAGE_URL}/change-application" data-testid="view-request-3"`
      )
      expect(result).not.toMatch(/manage-overseas-sites\/null/)
    })

    test('shows only the requests banner when a site is pending and a request is ready', async () => {
      const { result } = await getRegistrationOnly({
        ...registrationView(
          REGISTERED_SITES.map((site) => ({
            ...site,
            pendingRequestStatus: { 2: 'Submitted', 3: 'InProgress' }[
              site.siteId
            ]
          }))
        ),
        activeRequest: { status: 'InProgress', sites: [{ siteId: 3 }] }
      })

      expect(result).not.toContain('data-testid="pending-change-banner"')
      expect(result).toContain('data-testid="requests-banner"')
      expect(result).toContain('view-requests-link')
    })

    test('sets no accreditation session keys', async () => {
      await getRegistrationOnly()

      expect(session).toMatchObject({
        accreditationId: null,
        organisationId: null,
        registrationId: null,
        materialType: null,
        year: null
      })
    })

    test('an accredited exporter’s page still sets them', async () => {
      mockManageGets([makeApp()])

      const { statusCode } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(session).toMatchObject({
        accreditationId: 'app-current',
        organisationId: 'reex-org-123',
        registrationId: REGISTRATION_ID,
        materialType: MATERIAL,
        year: CURRENT_YEAR
      })
    })

    // The add-ORS journey looks the material up by our names (Glass's
    // recycling operation codes), which have no glass_re_melt.
    test("sets the accreditation's own material, not the URL's", async () => {
      mockManageGets([
        makeApp({ material: 'glass', glassRecyclingProcess: ['glass_re_melt'] })
      ])

      const { statusCode } = await get(
        `/manage/org-123/${REGISTRATION_NUMBER}/glass_re_melt/overseas-sites`
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(session).toMatchObject({ materialType: 'Glass' })
    })

    test('returns 404 for a registration-only reprocessor', async () => {
      const spy = mockManageGets([], registrationOnlyReprocessor)

      const { statusCode } = await get(
        `/manage/org-123/${REGISTRATION_NUMBER}/Glass/overseas-sites`
      )

      expect(statusCode).toBe(statusCodes.notFound)
      expect(spy).not.toHaveBeenCalledWith(
        expect.stringMatching(/^\/api\/v1\/accreditation-changes\//)
      )
    })
  })

  // RA-659: any registered exporter can add a new ORS, which shows as a row of
  // its own, tagged Draft while in the draft and Submitted once submitted.
  describe('new ORSs (RA-659)', () => {
    const NEW_SITE_URL = `${MANAGE_URL}/new-overseas-site`
    const DRAFT_ITEM = 'aaaaaaaa-0000-4000-8000-000000000001'
    const SUBMITTED_ITEM = 'aaaaaaaa-0000-4000-8000-000000000002'
    const ADD_NEW = 'Add a new overseas reprocessing site'
    const newOrs = (itemId, status, overrides = {}) => ({
      siteId: -1,
      orsId: null,
      siteName: 'Lisbon Plastics',
      itemId,
      changeType: 'add-new-overseas-site',
      selected: false,
      status,
      answers: { addressLine1: '1 Rua Nova', country: 'Portugal' },
      effective: { addressLine1: '1 Rua Nova', country: 'Portugal' },
      ...overrides
    })
    const withNewSites = (view, items) => {
      const drafts = items.filter((item) => item.status === 'InProgress')
      const sent = items.filter((item) => item.status !== 'InProgress')
      return {
        ...view,
        activeRequest: drafts.length
          ? { status: 'InProgress', sites: drafts }
          : null,
        requests: [
          { requestId: 'r1', status: 'InProgress', sites: drafts },
          {
            requestId: 'r2',
            status: 'Submitted',
            submissionReference: 'SUB-NEW-1',
            sites: sent
          }
        ]
      }
    }
    const addButtons = (html) =>
      [
        ...html.matchAll(
          /<a href="([^"]+)"[^>]*data-testid="add-new-site-(top|bottom)"[^>]*>\s*([^<]+?)\s*</g
        )
      ].map(([, href, where, text]) => ({ href, where, text }))

    test('an accredited exporter is offered it above and below the list', async () => {
      mockManageGets([makeApp()], approvedRegistration, noChangeRequests)
      const { result } = await get(PAGE_URL)

      expect(addButtons(result)).toEqual([
        { href: NEW_SITE_URL, where: 'top', text: ADD_NEW },
        { href: NEW_SITE_URL, where: 'bottom', text: ADD_NEW }
      ])
    })

    test('a registration-only exporter with no ORSs is offered it too', async () => {
      mockManageGets([], registrationOnlyExporter, {
        ...noChangeRequests,
        sites: []
      })
      const { result } = await get(PAGE_URL)

      expect(addButtons(result)).toEqual([
        { href: NEW_SITE_URL, where: 'top', text: ADD_NEW }
      ])
    })

    // RA-698 AC05 hides adding an ORS within the query
    // response only; an open query stops just the queried ORS being changed.
    test('is offered while the regulator has a query open', async () => {
      mockManageGets([makeApp()], approvedRegistration, {
        ...noChangeRequests,
        hasOpenQuery: true
      })
      expect(addButtons((await get(PAGE_URL)).result)).toEqual([
        { href: NEW_SITE_URL, where: 'top', text: ADD_NEW },
        { href: NEW_SITE_URL, where: 'bottom', text: ADD_NEW }
      ])
    })

    test('is not offered without the change requests', async () => {
      mockManageGets([makeApp()], approvedRegistration, apiError(500))
      expect(addButtons((await get(PAGE_URL)).result)).toEqual([])
    })

    // RA-876: a new ORS has no Approved or Registered status, so its Status
    // is "-", with no change tag.
    test('lists a draft new ORS after the existing ORSs, with "-" in Status, with View change application to the change application', async () => {
      mockManageGets(
        [makeApp()],
        approvedRegistration,
        withNewSites(noChangeRequests, [newOrs(DRAFT_ITEM, 'InProgress')])
      )
      const { result } = await get(PAGE_URL)

      const rowId = `new-${DRAFT_ITEM}`
      const row = siteRow(result, rowId)
      expect(result.indexOf('data-testid="site-row-1"')).toBeLessThan(
        result.indexOf(`data-testid="site-row-${rowId}"`)
      )
      expect(row).toMatch(
        /data-testid="site-name-new-[^"]+"[^>]*>Lisbon Plastics</
      )
      // No ORS ID yet: its fixed-width column is kept, empty, so the name
      // lines up with the registered ORSs' names.
      expect(row).toMatch(
        /<span class="app-ors-table__orsid" data-testid="site-orsid-new-[^"]+"><\/span>/
      )
      expect(row).toContain('1 Rua Nova, Portugal')
      expect(row).not.toContain('ors-status-tag')
      expect(row).not.toContain('site-status-tag')
      expect(cells(row)[1]).toMatch(
        /data-testid="ors-status-empty-new-[^"]+">-</
      )
      expect(row).toContain(
        `href="${MANAGE_URL}/change-application" data-testid="view-request-${rowId}"`
      )
      expect(result).toContain('data-testid="requests-banner"')
    })

    // A new approved ORS's row is a new ORS's, never Approved until it is
    // granted.
    test.each(['InProgress', 'Submitted'])(
      'lists a %s new approved ORS like a new registered one',
      async (status) => {
        mockManageGets(
          [makeApp()],
          approvedRegistration,
          withNewSites(noChangeRequests, [
            newOrs(DRAFT_ITEM, status, { selected: true })
          ])
        )
        const { result } = await get(PAGE_URL)

        const row = siteRow(result, `new-${DRAFT_ITEM}`)
        expect(cells(row)[1]).toMatch(
          /data-testid="ors-status-empty-new-[^"]+">-</
        )
        expect(row).not.toContain('ors-status-tag')
      }
    )

    test('lists a submitted new ORS with "-" in Status, and View change application to its submission when nothing is owed', async () => {
      mockManageGets(
        [],
        registrationOnlyExporter,
        withNewSites({ ...noChangeRequests, sites: [] }, [
          newOrs(SUBMITTED_ITEM, 'Submitted', { orsId: '006' })
        ])
      )
      const { result } = await get(PAGE_URL)

      const row = siteRow(result, `new-${SUBMITTED_ITEM}`)
      expect(cells(row)[1]).toMatch(
        /data-testid="ors-status-empty-new-[^"]+">-</
      )
      expect(cells(row)[2]).toContain(
        `href="${MANAGE_URL}/change-requests?reference=SUB-NEW-1" data-testid="view-request-new-${SUBMITTED_ITEM}"`
      )
      expect(row).toContain('>006<')
      expect(result).toContain('data-testid="pending-change-banner"')
    })

    test('drops the ORS ID column when no ORS in the list has an ORS ID', async () => {
      mockManageGets(
        [],
        registrationOnlyExporter,
        withNewSites({ ...noChangeRequests, sites: [] }, [
          newOrs(DRAFT_ITEM, 'InProgress')
        ])
      )
      const { result } = await get(PAGE_URL)

      const row = siteRow(result, `new-${DRAFT_ITEM}`)
      expect(row).not.toContain('app-ors-table__orsid')
      expect(row).toMatch(
        /data-testid="site-name-new-[^"]+"[^>]*>Lisbon Plastics</
      )
    })

    test('leaves out a refused or withdrawn new ORS', async () => {
      mockManageGets(
        [makeApp()],
        approvedRegistration,
        withNewSites(noChangeRequests, [
          newOrs(SUBMITTED_ITEM, 'Rejected'),
          newOrs(DRAFT_ITEM, 'Withdrawn')
        ])
      )
      const { result } = await get(PAGE_URL)

      expect(result).not.toContain('site-row-new-')
    })

    // RA-659 task 007: once granted, the backend lists the new ORS among the
    // registration's sites, with no Valid from as it is registered only,
    // and its item is Approved: the row is the ORS's own,
    // Registered, with a Registered row's actions, and the new-ORS row has
    // gone.
    test('a granted new ORS shows as Registered on an accredited exporter, with Add to accreditation', async () => {
      const granted = ors(8, {
        orsId: '017',
        siteName: 'Lisbon Plastics',
        selected: false,
        validFrom: null
      })
      mockManageGets(
        [
          makeApp({
            overseasSites: {
              sectionStatus: 'Completed',
              sites: [...SITES, granted]
            }
          })
        ],
        approvedRegistration,
        withNewSites(noChangeRequests, [
          newOrs(SUBMITTED_ITEM, 'Approved', { orsId: '017' })
        ])
      )
      const { result } = await get(PAGE_URL)

      expect(result).not.toContain('site-row-new-')
      expect(cells(siteRow(result, 8))[1]).toMatch(
        /data-testid="ors-status-tag-8"[^>]*>\s*Registered\s*</
      )
      expect(actions(result, 8)).toContain(
        'data-testid="add-to-accreditation-8"'
      )
      expect(result).not.toContain('data-testid="pending-change-banner"')
    })

    // A granted New approved ORS is selected on the
    // accreditation, so its row is the ORS's own, Approved, with an approved
    // row's Change, and the new-ORS row has gone.
    test('a granted new approved ORS shows as Approved, with Change', async () => {
      const granted = ors(8, {
        orsId: '017',
        siteName: 'Lisbon Plastics',
        selected: true,
        validFrom: '2026-03-02T00:00:00.000Z'
      })
      mockManageGets(
        [
          makeApp({
            overseasSites: {
              sectionStatus: 'Completed',
              sites: [...SITES, granted]
            }
          })
        ],
        approvedRegistration,
        withNewSites(noChangeRequests, [
          newOrs(SUBMITTED_ITEM, 'Approved', { orsId: '017', selected: true })
        ])
      )
      const { result } = await get(PAGE_URL)

      expect(result).not.toContain('site-row-new-')
      expect(cells(siteRow(result, 8))[1]).toMatch(
        /class="govuk-tag govuk-tag--green"[^>]*data-testid="ors-status-tag-8"[^>]*>\s*Approved\s*</
      )
      expect(actions(result, 8)).toContain('data-testid="change-site-8"')
      expect(actions(result, 8)).not.toContain(
        'data-testid="add-to-accreditation-8"'
      )
      expect(result).not.toContain('data-testid="pending-change-banner"')
    })

    test('a granted new ORS shows as Registered on a registration-only exporter', async () => {
      const granted = ors(17, {
        siteName: 'Lisbon Plastics',
        selected: false,
        validFrom: null
      })
      mockManageGets(
        [],
        registrationOnlyExporter,
        withNewSites(
          {
            ...noChangeRequests,
            applicationId: null,
            sites: [
              {
                siteId: 17,
                orsId: '017',
                accreditationStatus: 'Registered',
                pendingRequestId: null,
                pendingRequestStatus: null,
                lockedFields: [],
                site: granted
              }
            ]
          },
          [newOrs(SUBMITTED_ITEM, 'Approved', { orsId: '017' })]
        )
      )
      const { result } = await get(PAGE_URL)

      expect(result).not.toContain('site-row-new-')
      expect(rowIds(result)).toEqual([17])
      expect(result).toMatch(
        /data-testid="ors-status-tag-17"[^>]*>\s*Registered\s*</
      )
      expect(result).toMatch(/data-testid="site-orsid-17"[^>]*>\s*017\s*</)
      expect(result).not.toContain('data-testid="pending-change-banner"')
    })
  })
})
