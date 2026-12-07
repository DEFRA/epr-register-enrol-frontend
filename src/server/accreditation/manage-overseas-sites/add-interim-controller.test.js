import * as cheerio from 'cheerio'
import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  vi,
  beforeEach
} from 'vitest'
import { createServer } from '../../server.js'
import { seedOrganisationNumber } from '../../common/test-helpers/in-year-session.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { setFeatureFlag } from '../../common/test-helpers/feature-flags.js'

// RA-667: "Add registered ORS to accreditation" (RA-492) manages the ORS's
// interim sites on its summary, with the generalised interim page: add,
// change (country and recycling operations locked), Remove, Add (put back a
// removed one) and Undo (a change).

const APP = 'a26000000000000000050018'
const BASE = `/accreditation/manage-overseas-sites/${APP}`
const SUMMARY = `${BASE}/add/900182`
const MANAGE = '/manage/50018/R26EX0500180001PL/Plastic/overseas-sites'
const CHANGE_ID = '7a1c2d0e-0000-4000-8000-000000000009'
const REMOVAL_ID = '7a1c2d0e-0000-4000-8000-000000000010'

const BRUGES = {
  siteId: 900191,
  siteNumber: '003',
  siteName: 'Bruges Depot',
  addressLine1: '1 Quay Street',
  townOrCity: 'Bruges',
  country: 'Belgium',
  operationCodes: ['R3', 'R13'],
  contactName: 'Alex Morgan',
  contactEmail: 'alex@example.com',
  contactPhone: '0123456789'
}

const GHENT = {
  ...BRUGES,
  siteId: 900192,
  siteNumber: '004',
  siteName: 'Ghent Depot'
}

const GONE = {
  ...BRUGES,
  siteId: 900193,
  siteNumber: '005',
  siteName: 'Old Depot',
  removedAt: '2026-01-05T00:00:00Z'
}

const ANTWERP = {
  siteName: 'Antwerp Depot',
  addressLine1: '2 Quay Street',
  townOrCity: 'Antwerp',
  country: 'Belgium',
  operationCodes: ['R13'],
  contactName: 'Sam Lee',
  contactEmail: 'sam@example.com',
  contactPhone: '0123456789'
}

const INTERIM_FORM = { ...ANTWERP, operationCodes: 'R13' }

function siteEntry(interimSites = [BRUGES]) {
  return {
    siteId: 900182,
    orsId: '002',
    accreditationStatus: 'Registered',
    pendingRequestStatus: 'InProgress',
    lockedFields: [
      'country',
      'coordinates',
      'operationCodes',
      'baselCodes',
      'rejectedLoadsArrangements'
    ],
    site: {
      siteId: 900182,
      orsId: '002',
      siteName: 'Denmark PR',
      siteAddress: 'Ejbyvvej',
      country: 'Denmark',
      coordinates: '55.1, 10.2',
      operationCodes: ['R3'],
      contactName: 'John Smith',
      contactEmail: 'john@example.com',
      contactPhone: '+45 1234',
      code1: 'B3011',
      repatriatedLoads: 'Returned',
      interimSites
    }
  }
}

function requestSite(interimSiteChanges = []) {
  return {
    siteId: 900182,
    orsId: '002',
    siteName: 'Denmark PR',
    answers: {},
    effective: {
      country: 'Denmark',
      coordinates: '55.1, 10.2',
      operationCodes: ['R3'],
      baselCodes: ['B3011'],
      rejectedLoadsArrangements: 'Returned'
    },
    besEvidenceRequired: false,
    besEvidence: null,
    missingFields: [],
    isComplete: true,
    itemId: '6f1c2d0e-0000-4000-8000-000000900182',
    changeType: 'add-overseas-site',
    status: 'InProgress',
    interimSiteChanges
  }
}

function makeView({ interimSites, changes, inDraft = true } = {}) {
  const sites = inDraft ? [requestSite(changes)] : []
  return {
    organisationId: 'reex-org-50018',
    applicationId: APP,
    registrationId: 'aaa000000000000000050018',
    registrationReference: 'R26EX0500180001PL',
    materialType: 'Plastic',
    accreditationReference: 'A26EX0500180001PL',
    year: 2026,
    sites: [siteEntry(interimSites)],
    activeRequest: {
      requestId: 'req-1',
      status: 'InProgress',
      sites,
      isComplete: true,
      charge: {
        chargeableSites: 1,
        chargePerSitePence: 32800,
        totalPence: 32800
      }
    },
    requests: [],
    pendingOrsIds: ['002']
  }
}

function mockGet(view) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (endpoint) => {
    if (endpoint.startsWith('/api/v1/accreditation-changes/')) {
      return view
    }
    return {
      applicationId: APP,
      orgId: 50018,
      material: 'plastic',
      wasteProcessingType: 'exporter',
      applicationStatus: 'Approved'
    }
  })
}

function apiError(status, response) {
  return Object.assign(new Error(`HTTP ${status}`), { status, response })
}

const BACKEND = `/accreditation-changes/[^/]+/${APP}/requests/current/sites/900182`

describe('#manageOverseasSites RA-492 interim sites (RA-667)', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    seedOrganisationNumber(server, '50018')
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.restoreAllMocks()
    setFeatureFlag('inYearChangesEnabled', true)
  })

  describe('summary', () => {
    test('lists the active interim sites on one line each, with Change | Remove and Add an interim site', async () => {
      mockGet(makeView({ interimSites: [BRUGES, GONE] }))

      const { statusCode, result } = await server.inject(SUMMARY)

      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('[data-testid="interim-sites-heading"]').text()).toBe(
        'Interim sites (1)'
      )
      expect($('[data-testid="interim-900191-line"]').text().trim()).toBe(
        'Bruges Depot, Belgium, R3, R13'
      )
      expect($('[data-testid="interim-900193-line"]')).toHaveLength(0)
      expect($('[data-testid="interim-900191-state"]')).toHaveLength(0)
      expect($('[data-testid="interim-900191-change"]').attr('href')).toBe(
        `${SUMMARY}/interim-sites/900191`
      )
      expect(
        $('[data-testid="interim-900191-remove"]')
          .closest('form')
          .attr('action')
      ).toBe(`${SUMMARY}/interim-sites/900191/remove`)
      expect($('[data-testid="add-interim-site"]').attr('href')).toBe(
        `${SUMMARY}/interim-sites/new`
      )
      expect($('[data-testid="no-interim-sites"]')).toHaveLength(0)
    })

    test('says so when there are no interim sites', async () => {
      mockGet(makeView({ interimSites: [GONE] }))

      const $ = cheerio.load((await server.inject(SUMMARY)).result)

      expect($('[data-testid="interim-sites-heading"]').text()).toBe(
        'Interim sites (0)'
      )
      expect($('[data-testid="no-interim-sites"]').text()).toBe(
        'No interim sites have been added.'
      )
      expect($('[data-testid="add-interim-site"]')).toHaveLength(1)
    })

    test('a changed site has Undo, a removed one Add, and an added one Change | Remove', async () => {
      mockGet(
        makeView({
          interimSites: [BRUGES, GHENT],
          changes: [
            {
              changeId: 'c-change',
              action: 'change',
              interimSiteId: 900191,
              proposed: { ...BRUGES, siteName: 'Bruges Hub' }
            },
            { changeId: 'c-remove', action: 'remove', interimSiteId: 900192 },
            { changeId: CHANGE_ID, action: 'add', proposed: ANTWERP }
          ]
        })
      )

      const $ = cheerio.load((await server.inject(SUMMARY)).result)

      expect($('[data-testid="interim-sites-heading"]').text()).toBe(
        'Interim sites (3)'
      )
      expect($('[data-testid="interim-900191-line"]').text()).toContain(
        'Bruges Hub, Belgium, R3, R13'
      )
      expect($('[data-testid="interim-900191-state"]').text()).toBe('Changed')
      expect(
        $('[data-testid="interim-900191-undo"]').closest('form').attr('action')
      ).toBe(`${SUMMARY}/interim-site-changes/c-change/undo`)

      expect($('[data-testid="interim-900192-state"]').text()).toBe(
        'To be removed'
      )
      expect($('[data-testid="interim-900192-restore"]').text()).toContain(
        'Add'
      )
      expect(
        $('[data-testid="interim-900192-restore"]')
          .closest('form')
          .attr('action')
      ).toBe(`${SUMMARY}/interim-site-changes/c-remove/undo`)
      expect($('[data-testid="interim-900192-change"]')).toHaveLength(0)
      expect($('[data-testid="interim-900192-remove"]')).toHaveLength(0)

      const added = `interim-new-${CHANGE_ID}`
      expect($(`[data-testid="${added}-state"]`).text()).toBe('New')
      expect($(`[data-testid="${added}-change"]`).attr('href')).toBe(
        `${SUMMARY}/interim-site-changes/${CHANGE_ID}`
      )
      expect(
        $(`[data-testid="${added}-remove"]`).closest('form').attr('action')
      ).toBe(`${SUMMARY}/interim-site-changes/${CHANGE_ID}/remove`)
      expect($(`[data-testid="${added}-undo"]`)).toHaveLength(0)
    })
  })

  describe('interim site page', () => {
    test('adds an interim site to the draft and returns to the summary', async () => {
      mockGet(makeView())
      const post = vi.spyOn(apiClient, 'post').mockResolvedValue({})

      const page = await server.inject(`${SUMMARY}/interim-sites/new`)
      expect(page.result).toContain('Add an interim site')
      expect(page.result).toContain(`href="${SUMMARY}"`)

      const { headers } = await server.inject({
        method: 'POST',
        url: `${SUMMARY}/interim-sites/new`,
        payload: INTERIM_FORM
      })

      expect(post).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`${BACKEND}/interim-sites$`)),
        expect.objectContaining({ siteName: 'Antwerp Depot', postcode: null })
      )
      expect(headers.location).toBe(SUMMARY)
    })

    test('changing an existing one shows its country and recycling operations read only and keeps them', async () => {
      mockGet(makeView())
      const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})

      const { result } = await server.inject(`${SUMMARY}/interim-sites/900191`)
      expect(result).toContain('Change an interim site')
      expect(result).toMatch(
        /id="country"[^>]*value="Belgium"[^>]*readonly="readonly"/
      )
      expect(result).toMatch(/value="R3, R13"[^>]*readonly="readonly"/)

      const { headers } = await server.inject({
        method: 'POST',
        url: `${SUMMARY}/interim-sites/900191`,
        payload: {
          ...INTERIM_FORM,
          siteName: 'Bruges Hub',
          country: 'France',
          operationCodes: 'R12'
        }
      })

      expect(patch).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`${BACKEND}/interim-sites/900191$`)),
        expect.objectContaining({
          siteName: 'Bruges Hub',
          country: 'Belgium',
          operationCodes: ['R3', 'R13']
        })
      )
      expect(headers.location).toBe(SUMMARY)
    })

    test('edits an added one', async () => {
      mockGet(
        makeView({
          changes: [{ changeId: CHANGE_ID, action: 'add', proposed: ANTWERP }]
        })
      )
      const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})

      const { result } = await server.inject(
        `${SUMMARY}/interim-site-changes/${CHANGE_ID}`
      )
      expect(result).toContain('value="Antwerp Depot"')

      const { headers } = await server.inject({
        method: 'POST',
        url: `${SUMMARY}/interim-site-changes/${CHANGE_ID}`,
        payload: { ...INTERIM_FORM, siteName: 'Antwerp Hub' }
      })

      expect(patch).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(`${BACKEND}/interim-site-changes/${CHANGE_ID}$`)
        ),
        expect.objectContaining({ siteName: 'Antwerp Hub' })
      )
      expect(headers.location).toBe(SUMMARY)
    })

    test.each([
      [
        'Remove of an existing one',
        '/interim-sites/900191/remove',
        '/interim-sites/900191'
      ],
      [
        'Remove of an added one',
        `/interim-site-changes/${CHANGE_ID}/remove`,
        `/interim-site-changes/${CHANGE_ID}`
      ],
      [
        'Add of a removed one',
        `/interim-site-changes/${REMOVAL_ID}/undo`,
        `/interim-site-changes/${REMOVAL_ID}`
      ],
      [
        'Undo of a change',
        `/interim-site-changes/${CHANGE_ID}/undo`,
        `/interim-site-changes/${CHANGE_ID}`
      ]
    ])(
      '%s deletes through the backend and returns to the summary',
      async (_, path, backend) => {
        mockGet(makeView())
        const del = vi.spyOn(apiClient, 'delete').mockResolvedValue({})

        const { headers } = await server.inject({
          method: 'POST',
          url: `${SUMMARY}${path}`
        })

        expect(del).toHaveBeenCalledWith(
          expect.stringMatching(new RegExp(`${BACKEND}${backend}$`))
        )
        expect(headers.location).toBe(SUMMARY)
      }
    )

    test("a refused remove shows the backend's message on the summary", async () => {
      mockGet(makeView())
      vi.spyOn(apiClient, 'delete').mockRejectedValue(
        apiError(
          409,
          JSON.stringify('The request was changed by someone else.')
        )
      )

      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${SUMMARY}/interim-sites/900191/remove`
      })

      expect(statusCode).toBe(statusCodes.conflict)
      expect(result).toContain('Add to accreditation: Denmark PR (002)')
      expect(result).toContain('The request was changed by someone else.')
    })

    test('an unknown interim site goes back to the summary', async () => {
      mockGet(makeView())
      expect(
        (await server.inject(`${SUMMARY}/interim-sites/999`)).headers.location
      ).toBe(SUMMARY)
    })

    test('a site not in the draft goes back to Manage overseas reprocessing sites', async () => {
      mockGet(makeView({ inDraft: false }))
      expect(
        (await server.inject(`${SUMMARY}/interim-sites/new`)).headers.location
      ).toBe(MANAGE)
    })
  })
})
