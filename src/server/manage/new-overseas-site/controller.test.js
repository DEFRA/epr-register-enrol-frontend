import { describe, test, expect, vi } from 'vitest'

import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import {
  MANAGE_REGISTRATION_ID as REGISTRATION_ID,
  MANAGE_MATERIAL as MATERIAL,
  MANAGE_URL,
  approvedRegistration,
  makeManageApp,
  registrationOnlyExporter,
  registrationOnlyReprocessor
} from '../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../common/test-helpers/manage-page.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

// RA-659: adding a new ORS to the registration, step by step on the manage
// path, each step saved to the registration's draft.
const START = `${MANAGE_URL}/new-overseas-site`
const ITEM_ID = 'bbbbbbbb-0000-4000-8000-000000000001'
const ITEM = `${START}/${ITEM_ID}`
const CYA = `${ITEM}/check-your-answers`
const FROM_CYA = '?from=check-your-answers'
const MANAGE_SITES = `${MANAGE_URL}/overseas-sites`
const CHANGE_APPLICATION = `${MANAGE_URL}/change-application`
const REGISTRATION_API = `/api/v1/accreditation-changes/reex-org-123/registrations/${REGISTRATION_ID}/${MATERIAL}`
const NEW_SITES_API = `${REGISTRATION_API}/requests/current/new-sites`
const INTERIM_CHANGE_ID = 'cccccccc-0000-4000-8000-000000000001'
const INTERIM = `${ITEM}/interim-sites`
const INTERIM_API = `${NEW_SITES_API}/${ITEM_ID}/interim-sites`

function newSite(overrides = {}) {
  return {
    siteId: -1,
    orsId: null,
    siteName: 'Lisbon Plastics',
    itemId: ITEM_ID,
    changeType: 'add-new-overseas-site',
    selected: false,
    status: 'InProgress',
    answers: {
      siteName: 'Lisbon Plastics',
      addressLine1: '1 Rua Nova',
      addressLine2: null,
      townOrCity: 'Lisbon',
      stateOrRegion: 'Lisboa',
      postcode: '1000-001',
      country: 'Portugal',
      coordinates: '38.7223, -9.1393',
      contactName: 'Ana Silva',
      contactEmail: 'ana@example.com',
      contactPhone: null,
      operationCodes: ['R3', 'R13'],
      baselOecdCodes: ['B3011', 'GC030'],
      rejectedLoadsArrangements: 'Returned to the UK by sea.',
      conditionsOfExport: null
    },
    interimSiteChanges: [
      {
        changeId: INTERIM_CHANGE_ID,
        action: 'add',
        proposed: {
          country: 'Spain',
          siteName: 'Vigo Transfer',
          addressLine1: '1 Quay',
          addressLine2: null,
          townOrCity: 'Vigo',
          stateOrRegion: null,
          postcode: null,
          contactName: 'Ana Ruiz',
          contactEmail: 'ana.ruiz@example.com',
          contactPhone: '+34 1',
          operationCodes: ['R13']
        }
      }
    ],
    missingFields: [],
    isComplete: true,
    ...overrides
  }
}

const draftOf = (sites) => ({
  requestId: 'req-1',
  status: 'InProgress',
  sites,
  isComplete: sites.every((site) => site.isComplete),
  charge: { chargeableSites: 0, chargePerSitePence: 32800, totalPence: 0 },
  tonnageBandUpgrade: null
})

function apiError(status, response) {
  return Object.assign(new Error(`HTTP ${status}`), { status, response })
}

function mockReads({
  draft = draftOf([newSite()]),
  view = {},
  registration = approvedRegistration,
  apps = [makeManageApp({ orgId: 50018, overseasSites: { sites: [] } })]
} = {}) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url.startsWith('/api/v1/registrations/')) {
      return registration
    }
    if (url === `${REGISTRATION_API}/requests/current`) {
      if (!draft) {
        throw apiError(statusCodes.notFound)
      }
      return draft
    }
    if (url === REGISTRATION_API) {
      return { sites: [], requests: [], ...view }
    }
    const lastSegment = url.split('/').pop()
    return apps.find((app) => app.id === lastSegment) ?? apps
  })
}

const registrationOnly = (options) =>
  mockReads({ registration: registrationOnlyExporter, apps: [], ...options })

const inputValue = (html, testId) =>
  new RegExp(`value="([^"]*)"[^>]*data-testid="${testId}"`).exec(html)?.[1]

describe('#newOverseasSite (RA-659)', () => {
  const page = setupManagePageServer()
  const { get } = page
  const post = (url, payload) =>
    page.server.inject({ method: 'POST', url, payload })

  test.each([START, `${ITEM}/location`, CYA])(
    'GET %s is 404 while in-year changes are off',
    async (url) => {
      page.setInYearChangesEnabled(false)
      const spy = mockReads()
      expect((await get(url)).statusCode).toBe(statusCodes.notFound)
      expect(spy).not.toHaveBeenCalled()
    }
  )

  test('is 404 for a registration-only reprocessor', async () => {
    mockReads({ registration: registrationOnlyReprocessor, apps: [] })
    const { statusCode } = await get(
      `/manage/org-123/${registrationOnlyReprocessor.registrationNumber}/Glass/new-overseas-site`
    )
    expect(statusCode).toBe(statusCodes.notFound)
  })

  test('RA-698: goes back to the manage page while the regulator has a query open', async () => {
    mockReads({ view: { hasOpenQuery: true } })
    const { statusCode, headers } = await get(START)
    expect(statusCode).toBe(statusCodes.redirect)
    expect(headers.location).toBe(MANAGE_URL)
  })

  describe('site name', () => {
    test('starts with the add-overseas-site name page, back and cancel to the manage ORS page', async () => {
      registrationOnly({ draft: null })
      const { statusCode, result } = await get(START)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain(
        'What is the name of the overseas reprocessing site?'
      )
      expect(result).toContain(
        'Enter the full name of the overseas reprocessing site.'
      )
      expect(result).toMatch(
        /data-testid="page-caption">Reg Only Exports Ltd \(2027, Plastic\)</
      )
      expect(result).toMatch(
        new RegExp(`href="${MANAGE_SITES}"[^>]*data-testid="back-link"`)
      )
      expect(result).toContain(
        `href="${MANAGE_SITES}" class="govuk-link" data-testid="cancel-link"`
      )
    })

    test('AC03: a missing name is refused without saving', async () => {
      registrationOnly({ draft: null })
      const spy = vi.spyOn(apiClient, 'post')
      const { statusCode, result } = await post(START, { siteName: '  ' })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Enter the site name')
      expect(spy).not.toHaveBeenCalled()
    })

    test('starts the new ORS on the draft and goes on to its location', async () => {
      registrationOnly({ draft: null })
      const spy = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue({ itemId: ITEM_ID, request: draftOf([newSite()]) })
      const { statusCode, headers } = await post(START, {
        siteName: ' Lisbon Plastics '
      })

      expect(spy).toHaveBeenCalledWith(NEW_SITES_API, {
        siteName: 'Lisbon Plastics'
      })
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(`${ITEM}/location`)
    })

    test('an accredited operator starts one the same way, on the registration', async () => {
      mockReads({ draft: null })
      const spy = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue({ itemId: ITEM_ID, request: draftOf([newSite()]) })
      const { headers } = await post(START, { siteName: 'Lisbon Plastics' })

      expect(spy).toHaveBeenCalledWith(NEW_SITES_API, {
        siteName: 'Lisbon Plastics'
      })
      expect(headers.location).toBe(`${ITEM}/location`)
    })

    test('shows the backend’s refusal against the name', async () => {
      registrationOnly({ draft: null })
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        apiError(
          statusCodes.badRequest,
          JSON.stringify({ errors: { SiteName: ['Too long.'] } })
        )
      )
      const { statusCode, result } = await post(START, { siteName: 'X' })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Too long.')
    })

    test('a draft the regulator may hold goes to the change application', async () => {
      registrationOnly({ draft: null })
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        apiError(statusCodes.conflict)
      )
      const { headers } = await post(START, { siteName: 'Lisbon Plastics' })

      expect(headers.location).toBe(CHANGE_APPLICATION)
    })

    test('changing the name shows the saved one and returns to check your answers', async () => {
      registrationOnly()
      const page = await get(`${ITEM}/site-name${FROM_CYA}`)
      expect(inputValue(page.result, 'site-name-input')).toBe('Lisbon Plastics')
      expect(page.result).toMatch(
        new RegExp(`href="${CYA}"[^>]*data-testid="back-link"`)
      )

      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await post(`${ITEM}/site-name${FROM_CYA}`, {
        siteName: 'Lisbon Recycling'
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        siteName: 'Lisbon Recycling'
      })
      expect(headers.location).toBe(CYA)
    })
  })

  describe('location', () => {
    test('shows the saved answers, back to the name', async () => {
      registrationOnly()
      const { result } = await get(`${ITEM}/location`)

      expect(result).toContain(
        'Where is the overseas reprocessing site located?'
      )
      expect(inputValue(result, 'address-line1-input')).toBe('1 Rua Nova')
      expect(inputValue(result, 'postcode-input')).toBe('1000-001')
      expect(result).toMatch(/<option value="Portugal" selected>/)
      expect(result).toMatch(
        new RegExp(`href="${ITEM}/site-name"[^>]*data-testid="back-link"`)
      )
    })

    test('AC03: refuses missing and invalid details, naming each', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch')
      const { statusCode, result } = await post(`${ITEM}/location`, {
        addressLine1: '',
        townOrCity: 'Lisbon',
        country: '',
        coordinates: 'somewhere'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Enter address line 1')
      expect(result).toContain('Select a country')
      expect(spy).not.toHaveBeenCalled()
    })

    test('saves the location, with blank optional fields, and goes on to the contact', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await post(`${ITEM}/location`, {
        addressLine1: '1 Rua Nova',
        addressLine2: '',
        townOrCity: 'Lisbon',
        stateOrRegion: '',
        postcode: '',
        country: 'Portugal',
        coordinates: '38.7223, -9.1393'
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        addressLine1: '1 Rua Nova',
        addressLine2: '',
        townOrCity: 'Lisbon',
        stateOrRegion: '',
        postcode: '',
        country: 'Portugal',
        coordinates: '38.7223, -9.1393'
      })
      expect(headers.location).toBe(`${ITEM}/contact-details`)
    })
  })

  describe('contact', () => {
    test('AC03: refuses a bad email', async () => {
      registrationOnly()
      const { statusCode, result } = await post(`${ITEM}/contact-details`, {
        siteContactName: 'Ana Silva',
        siteContactEmail: 'not-an-email',
        siteContactPhone: ''
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain(
        'Enter an email address in the correct format, like name@example.com'
      )
    })

    test('saves the contact, the phone optional, and goes on to the recycling operations', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await post(`${ITEM}/contact-details`, {
        siteContactName: 'Ana Silva',
        siteContactEmail: 'ana@example.com',
        siteContactPhone: ''
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        contactName: 'Ana Silva',
        contactEmail: 'ana@example.com',
        contactPhone: ''
      })
      expect(headers.location).toBe(`${ITEM}/recycling-operations`)
    })

    test('maps the backend’s refusal to its field', async () => {
      registrationOnly()
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(
          statusCodes.badRequest,
          JSON.stringify({ errors: { ContactEmail: ['Not an email.'] } })
        )
      )
      const { statusCode, result } = await post(`${ITEM}/contact-details`, {
        siteContactName: 'Ana Silva',
        siteContactEmail: 'ana@example.com'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Not an email.')
    })
  })

  describe('recycling operations', () => {
    test('offers the material’s operations, with the saved ones checked', async () => {
      registrationOnly()
      const { result } = await get(`${ITEM}/recycling-operations`)

      expect(result).toContain(
        'What recycling operations are carried out at the site?'
      )
      expect(result).toMatch(/value="R3"\s+checked/)
      expect(result).toMatch(/value="R13"\s+checked/)
    })

    test('AC03: refuses none selected', async () => {
      registrationOnly()
      const { statusCode } = await post(`${ITEM}/recycling-operations`, {})

      expect(statusCode).toBe(statusCodes.badRequest)
    })

    test('saves them and goes on to the Basel/OECD codes', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await post(`${ITEM}/recycling-operations`, {
        recyclingOperationCodes: ['R3', 'R13']
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        operationCodes: ['R3', 'R13']
      })
      expect(headers.location).toBe(`${ITEM}/basel-convention-and-oecd-code`)
    })
  })

  // User, 2026-12-03: every detail re-accreditation's add-ORS takes.
  describe('Basel/OECD codes', () => {
    const URL = `${ITEM}/basel-convention-and-oecd-code`

    test('shows the saved codes, back to the recycling operations', async () => {
      registrationOnly()
      const { statusCode, result } = await get(URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('value="B3011"')
      expect(result).toContain('value="GC030"')
      expect(result).toContain(`href="${ITEM}/recycling-operations"`)
    })

    test('adding a row redraws the page without saving', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch')
      const { statusCode, result } = await post(URL, {
        action: 'addCode',
        visibleCount: '1',
        'code-0': 'B3011'
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('name="code-1"')
      expect(spy).not.toHaveBeenCalled()
    })

    test('refuses an unknown code', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch')
      const { statusCode } = await post(URL, {
        action: 'continue',
        visibleCount: '1',
        'code-0': 'NOPE'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(spy).not.toHaveBeenCalled()
    })

    test('saves the codes and goes on to rejected or returned loads', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await post(URL, {
        action: 'continue',
        visibleCount: '2',
        'code-0': 'b3011',
        'code-1': ''
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        baselOecdCodes: ['B3011']
      })
      expect(headers.location).toBe(`${ITEM}/repatriated-loads`)
    })
  })

  describe('rejected or returned loads', () => {
    const URL = `${ITEM}/repatriated-loads`

    test('shows the saved arrangements', async () => {
      registrationOnly()
      const { statusCode, result } = await get(URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('Returned to the UK by sea.')
    })

    test('needs an answer', async () => {
      registrationOnly()
      const { statusCode } = await post(URL, { repatriatedLoads: ' ' })

      expect(statusCode).toBe(statusCodes.badRequest)
    })

    test('saves them and, for Plastic, goes on to check your answers', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await post(URL, { repatriatedLoads: ' Sent back. ' })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        repatriatedLoads: 'Sent back.'
      })
      expect(headers.location).toBe(CYA)
    })
  })

  describe('conditions of export', () => {
    const URL = `${ITEM}/conditions-of-export`

    test('needs an answer', async () => {
      registrationOnly()
      const { statusCode } = await post(URL, {})

      expect(statusCode).toBe(statusCodes.badRequest)
    })

    test('saves the answer', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await post(URL, { conditionsOfExport: 'no' })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        conditionsOfExport: false
      })
      expect(headers.location).toBe(CYA)
    })
  })

  describe('interim sites', () => {
    const form = {
      siteName: 'Porto Hub',
      addressLine1: '2 Rua Velha',
      townOrCity: 'Porto',
      country: 'Portugal',
      contactName: 'Rui Costa',
      contactEmail: 'rui@example.com',
      contactPhone: '+351 22 000 0000',
      operationCodes: ['R13']
    }

    test('adds one and goes back to check your answers', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'post').mockResolvedValue({})
      const { headers } = await post(`${INTERIM}/new`, form)

      expect(spy).toHaveBeenCalledWith(
        INTERIM_API,
        expect.objectContaining({
          siteName: 'Porto Hub',
          country: 'Portugal',
          operationCodes: ['R13'],
          addressLine2: null
        })
      )
      expect(headers.location).toBe(CYA)
    })

    test('refuses an incomplete one', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'post')
      const { statusCode } = await post(`${INTERIM}/new`, {
        siteName: 'Porto Hub'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(spy).not.toHaveBeenCalled()
    })

    test('changes one, its form filled with what was saved', async () => {
      registrationOnly()
      const { result } = await get(`${INTERIM}/${INTERIM_CHANGE_ID}`)
      expect(result).toContain('Vigo Transfer')

      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await post(`${INTERIM}/${INTERIM_CHANGE_ID}`, form)

      expect(spy).toHaveBeenCalledWith(
        `${INTERIM_API}/${INTERIM_CHANGE_ID}`,
        expect.objectContaining({ siteName: 'Porto Hub' })
      )
      expect(headers.location).toBe(CYA)
    })

    test('removes one', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'delete').mockResolvedValue({})
      const { headers } = await post(
        `${INTERIM}/${INTERIM_CHANGE_ID}/remove`,
        {}
      )

      expect(spy).toHaveBeenCalledWith(`${INTERIM_API}/${INTERIM_CHANGE_ID}`)
      expect(headers.location).toBe(CYA)
    })

    test('an interim site no longer on the ORS goes back to check your answers', async () => {
      registrationOnly()
      const { headers } = await get(
        `${INTERIM}/dddddddd-0000-4000-8000-000000000001`
      )

      expect(headers.location).toBe(CYA)
    })
  })

  describe('check your answers', () => {
    test('lists the answers with Change links, and continues to the change application', async () => {
      registrationOnly()
      const { statusCode, result } = await get(CYA)

      expect(statusCode).toBe(statusCodes.ok)
      const values = Object.fromEntries(
        [
          ...result.matchAll(
            /data-testid="value-([^"]+)">\s*([\s\S]*?)\s*<\/dd>/g
          )
        ].map(([, id, value]) => [id, value.replace(/<[^>]+>/g, '').trim()])
      )
      expect(values).toEqual({
        'site-name': 'Lisbon Plastics',
        location: '1 Rua Nova, Lisbon, Lisboa, 1000-001, Portugal',
        'contact-name': 'Ana Silva',
        'contact-email': 'ana@example.com',
        'contact-phone': 'Not provided',
        'recycling-operations': 'R3, R13',
        'basel-codes': 'B3011, GC030',
        'repatriated-loads': 'Returned to the UK by sea.'
      })
      expect(result).toContain('Vigo Transfer, Spain, R13')
      expect(result).toContain(
        `href="${INTERIM}/${INTERIM_CHANGE_ID}" data-testid="interim-site-0-change"`
      )
      expect(result).toContain(
        `href="${INTERIM}/new" data-testid="add-interim-site"`
      )
      expect(result).toContain(`href="${ITEM}/repatriated-loads"`)
      expect(result).toContain('ORS name')
      expect(result).toContain('Recycling operations')
      expect(result).toContain(
        `href="${ITEM}/contact-details${FROM_CYA}" data-testid="change-contact-email"`
      )
      expect(result).toMatch(
        new RegExp(
          `href="${CHANGE_APPLICATION}"[^>]*data-testid="continue-button"`
        )
      )
    })

    test('an ORS no longer in the draft goes to the change application', async () => {
      registrationOnly({ draft: draftOf([]) })
      const { statusCode, headers } = await get(CYA)

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(CHANGE_APPLICATION)
    })

    test('a submitted new ORS is no longer changed here', async () => {
      registrationOnly({ draft: draftOf([newSite({ status: 'Submitted' })]) })
      const { headers } = await get(`${ITEM}/location`)

      expect(headers.location).toBe(CHANGE_APPLICATION)
    })

    test('a malformed item id is a bad request', async () => {
      registrationOnly()
      const { statusCode } = await get(`${START}/not-an-id/check-your-answers`)

      expect(statusCode).toBe(statusCodes.badRequest)
    })
  })

  describe('remove', () => {
    test('takes the new ORS out of the draft and returns to the change application', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'delete').mockResolvedValue(null)
      const { headers } = await post(`${ITEM}/remove`)

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`)
      expect(headers.location).toBe(CHANGE_APPLICATION)
    })
  })
})
