import { describe, test, expect, vi } from 'vitest'

import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { expectFieldError } from '../../common/test-helpers/field-error.js'
import {
  MANAGE_REGISTRATION_ID as REGISTRATION_ID,
  MANAGE_MATERIAL as MATERIAL,
  MANAGE_URL,
  approvedRegistration,
  makeManageApp,
  registrationOnlyExporter,
  registrationOnlyReprocessor
} from '../../common/test-helpers/manage-api.js'
import {
  manageRoutesUnder,
  setupManagePageServer
} from '../../common/test-helpers/manage-page.js'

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
      operationCodes: ['R3', 'R13']
    },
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
      if (view instanceof Error) {
        throw view
      }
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

  // RA-698 AC05/AC09: an open query holds only the queried ORS, so a
  // new ORS can still be added.
  test('RA-698: starts while the regulator has a query open on another ORS', async () => {
    mockReads({ view: { hasOpenQuery: true } })
    const { statusCode, result } = await get(START)
    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toContain('data-testid="site-name-input"')
  })

  test.each([START, `${ITEM}/location`, CYA])(
    'GET %s reads the draft without the change requests view',
    async (url) => {
      const spy = mockReads()
      expect((await get(url)).statusCode).toBe(statusCodes.ok)
      expect(spy).not.toHaveBeenCalledWith(REGISTRATION_API)
    }
  )

  // RA-938: a registration-only operator's registration that is not imported
  // into our DB has a registration view that 404s: nothing to add a site to
  // yet, so every page of the journey goes back to the Manage ORS list.
  describe('a registration not imported (RA-938)', () => {
    test('every page redirects to the Manage ORS list', async () => {
      registrationOnly({ view: apiError(statusCodes.notFound) })
      const routes = manageRoutesUnder(page.server, '/new-overseas-site', {
        itemId: ITEM_ID,
        changeId: 'cccccccc-0000-4000-8000-000000000001',
        fileId: 'file-1'
      })
      const outcomes = []
      for (const [method, url] of routes) {
        const { statusCode, headers } = await page.server.inject({
          method,
          url
        })
        outcomes.push([method, url, statusCode, headers.location])
      }

      expect(routes).toContainEqual(['GET', START])
      expect(routes).toContainEqual(['POST', `${ITEM}/bes-evidence`])
      // The upload status page needs an upload this session started, which
      // the upload page (redirected here too) never lets one start; without
      // it the page goes back to the upload page, as it always has.
      const besUpload = `${ITEM}/bes-evidence`
      expect(outcomes).toEqual(
        routes.map(([method, url]) => [
          method,
          url,
          statusCodes.redirect,
          url === `${besUpload}/status` ? besUpload : MANAGE_SITES
        ])
      )
    })

    // The journey never needed the view, so an outage reading it leaves the
    // pages as they were before RA-938.
    test.each([START, `${ITEM}/location`, CYA])(
      'GET %s still renders when the view fails for any other reason',
      async (url) => {
        registrationOnly({ view: apiError(statusCodes.internalServerError) })
        expect((await get(url)).statusCode).toBe(statusCodes.ok)
      }
    )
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
      expect(result).toContain('Enter the country')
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

    // RA-914
    test('saves coordinates with more than 10 decimal places trimmed', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      await post(`${ITEM}/location`, {
        addressLine1: '1 Rua Nova',
        townOrCity: 'Lisbon',
        country: 'Portugal',
        coordinates: '38.72230000000009,-9.13930000000009'
      })

      expect(spy).toHaveBeenCalledWith(
        `${NEW_SITES_API}/${ITEM_ID}`,
        expect.objectContaining({ coordinates: '38.7223000000, -9.1393000000' })
      )
    })

    // RA-916: a typed-in country is refused; a saved unlisted one stays saveable
    const withSavedCountry = (country) =>
      registrationOnly({
        draft: draftOf([
          newSite({ answers: { ...newSite().answers, country } })
        ])
      })
    const postCountry = (country) =>
      post(`${ITEM}/location`, {
        addressLine1: '1 Rua Nova',
        townOrCity: 'Lisbon',
        country,
        coordinates: '38.7223, -9.1393'
      })

    test('saves the unlisted country the site already had', async () => {
      withSavedCountry('Hong Kong')
      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await postCountry('Hong Kong')

      expect(spy).toHaveBeenCalledWith(
        `${NEW_SITES_API}/${ITEM_ID}`,
        expect.objectContaining({ country: 'Hong Kong' })
      )
      expect(headers.location).toBe(`${ITEM}/contact-details`)
    })

    test('still offers the unlisted country the site already had after a refused one', async () => {
      withSavedCountry('Hong Kong')
      const { statusCode, result } = await postCountry('')

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toMatch(/<option value="Hong Kong">Hong Kong<\/option>/)
    })

    test.each([
      ['Portugal', 'T\u00fcrkiye'],
      ['Hong Kong', 'Macau']
    ])(
      'a site in %s refuses %s, which is not on the list',
      async (saved, posted) => {
        withSavedCountry(saved)
        const spy = vi.spyOn(apiClient, 'patch')
        const { statusCode, result } = await postCountry(posted)

        expect(statusCode).toBe(statusCodes.badRequest)
        expectFieldError(result, 'country', 'Enter the country')
        expect(spy).not.toHaveBeenCalled()
      }
    )
  })

  describe('contact', () => {
    test('shows the saved contact, back to the location', async () => {
      registrationOnly()
      const { result } = await get(`${ITEM}/contact-details`)

      expect(inputValue(result, 'contact-name-input')).toBe('Ana Silva')
      expect(inputValue(result, 'contact-email-input')).toBe('ana@example.com')
      expect(result).toMatch(
        new RegExp(`href="${ITEM}/location"[^>]*data-testid="back-link"`)
      )
    })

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

    test('saves them and goes on to check your answers', async () => {
      registrationOnly()
      const spy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await post(`${ITEM}/recycling-operations`, {
        recyclingOperationCodes: ['R3', 'R13']
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        operationCodes: ['R3', 'R13']
      })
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
        coordinates: '38.7223, -9.1393',
        'contact-name': 'Ana Silva',
        'contact-email': 'ana@example.com',
        'contact-phone': 'Not provided',
        'recycling-operations': 'R3, R13'
      })
      expect(result).toContain('ORS name')
      expect(result).toContain('Recycling operations')
      expect(result).toContain('Coordinates')
      expect(result).toContain(
        `href="${ITEM}/location${FROM_CYA}" data-testid="change-coordinates"`
      )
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

    test.each([statusCodes.notFound, statusCodes.conflict])(
      'returns to the change application when the backend says %s',
      async (status) => {
        registrationOnly()
        vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(status))
        const { headers } = await post(`${ITEM}/remove`)
        expect(headers.location).toBe(CHANGE_APPLICATION)
      }
    )

    test('passes on any other failure', async () => {
      registrationOnly()
      vi.spyOn(apiClient, 'delete').mockRejectedValue(
        apiError(statusCodes.internalServerError)
      )
      const { statusCode } = await post(`${ITEM}/remove`)
      expect(statusCode).toBe(statusCodes.internalServerError)
    })
  })
})

// With a current-year approved accreditation, the new ORS journey
// asks whether to add the site to it, and on Yes collects the
// add-to-accreditation answers.
describe('#newOverseasSite add to accreditation (RA-667)', () => {
  const page = setupManagePageServer()
  const { get } = page
  const post = (url, payload) =>
    page.server.inject({ method: 'POST', url, payload })

  const approvedSite = (overrides = {}) =>
    newSite({
      selected: true,
      besEvidenceRequired: false,
      ...overrides,
      answers: {
        ...newSite().answers,
        baselCodes: ['B3011', 'B3020'],
        rejectedLoadsArrangements: 'Returned to the UK.',
        ...overrides.answers
      }
    })

  // The backend's view after a PATCH, holding the saved item.
  const patchReturns = (site) =>
    vi.spyOn(apiClient, 'patch').mockResolvedValue(draftOf([site]))

  const summaryValues = (html) =>
    Object.fromEntries(
      [
        ...html.matchAll(/data-testid="value-([^"]+)">\s*([\s\S]*?)\s*<\/dd>/g)
      ].map(([, id, value]) => [id, value.replace(/<[^>]+>/g, '').trim()])
    )

  describe('the question', () => {
    test('follows the recycling operations when there is an approved accreditation', async () => {
      mockReads()
      vi.spyOn(apiClient, 'patch').mockResolvedValue(draftOf([newSite()]))
      const { headers } = await post(`${ITEM}/recycling-operations`, {
        recyclingOperationCodes: ['R3']
      })

      expect(headers.location).toBe(`${ITEM}/add-to-accreditation`)
    })

    test('asks it, unanswered, back to the recycling operations', async () => {
      mockReads()
      const { statusCode, result } = await get(`${ITEM}/add-to-accreditation`)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(/<title>\s*Add to your accreditation \|/)
      expect(result).toContain(
        'This site will be added to your registration. Do you also want to add it to your accreditation?'
      )
      expect(result).toContain('Yes, add it to our accreditation')
      expect(result).toContain('No, only add to our registration')
      expect(result).not.toMatch(/value="(yes|no)"\s+checked/)
      expect(result).toMatch(
        new RegExp(
          `href="${ITEM}/recycling-operations"[^>]*data-testid="back-link"`
        )
      )
    })

    // The saved answer, Yes or No, is pre-selected on return.
    test.each([
      ['No', false, 'no'],
      ['Yes', true, 'yes']
    ])(
      'on return pre-selects the saved %s',
      async (_answer, selected, value) => {
        mockReads({
          draft: draftOf([newSite({ selected, accreditationAnswered: true })])
        })
        const { result } = await get(`${ITEM}/add-to-accreditation`)

        expect(result).toMatch(new RegExp(`value="${value}"\\s+checked`))
        expect(result.match(/value="(yes|no)"\s+checked/g)).toHaveLength(1)
      }
    )

    test('is skipped without an approved accreditation, the site staying registered', async () => {
      registrationOnly()
      const { headers } = await get(`${ITEM}/add-to-accreditation`)

      expect(headers.location).toBe(CYA)
    })

    test('refuses no answer without saving', async () => {
      mockReads()
      const spy = vi.spyOn(apiClient, 'patch')
      const { statusCode, result } = await post(
        `${ITEM}/add-to-accreditation`,
        {}
      )

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain(
        'Select whether to also add this overseas reprocessing site to your accreditation'
      )
      expect(spy).not.toHaveBeenCalled()
    })

    test('Yes selects the site and goes on to the Basel codes', async () => {
      mockReads()
      const spy = patchReturns(newSite({ selected: true }))
      const { headers } = await post(`${ITEM}/add-to-accreditation`, {
        addToAccreditation: 'yes'
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        selected: true
      })
      expect(headers.location).toBe(`${ITEM}/basel-codes`)
    })

    test('No leaves it registered and goes to check your answers', async () => {
      mockReads()
      const spy = patchReturns(newSite())
      const { headers } = await post(`${ITEM}/add-to-accreditation`, {
        addToAccreditation: 'no'
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        selected: false
      })
      expect(headers.location).toBe(CYA)
    })

    // RA-902: a refused Yes is said on the question, with the answer kept.
    test('a Yes the regulator can’t take shows the backend’s reason on the question', async () => {
      mockReads()
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(
          statusCodes.conflict,
          JSON.stringify('Another change already holds this overseas site.')
        )
      )
      const { statusCode, result } = await post(
        `${ITEM}/add-to-accreditation`,
        { addToAccreditation: 'yes' }
      )

      expect(statusCode).toBe(statusCodes.conflict)
      expect(result).toMatch(
        /data-testid="add-to-accreditation-error">[\s\S]*Another change already holds this overseas site\./
      )
      expect(result).toMatch(/value="yes"\s+checked/)
    })

    test('a Yes refused without a reason falls back to the general message', async () => {
      mockReads()
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(statusCodes.conflict)
      )
      const { statusCode, result } = await post(
        `${ITEM}/add-to-accreditation`,
        { addToAccreditation: 'yes' }
      )

      expect(statusCode).toBe(statusCodes.conflict)
      expect(result).toContain(
        'This information could not be saved. Check it and try again.'
      )
    })

    test('a Yes for an ORS gone from the draft (404) still goes to the change application', async () => {
      mockReads()
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(statusCodes.notFound)
      )
      const { headers } = await post(`${ITEM}/add-to-accreditation`, {
        addToAccreditation: 'yes'
      })

      expect(headers.location).toBe(CHANGE_APPLICATION)
    })
  })

  describe('the accreditation answers', () => {
    test.each([
      'basel-codes',
      'rejected-loads',
      'conditions-of-export',
      'bes-evidence'
    ])('%s is not asked of a registered-only site', async (step) => {
      mockReads()
      const { headers } = await get(`${ITEM}/${step}`)

      expect(headers.location).toBe(CYA)
    })

    test('Basel codes show the saved codes, back to the question', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      const { statusCode, result } = await get(`${ITEM}/basel-codes`)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('value="B3011"')
      expect(result).toContain('value="B3020"')
      expect(result).toMatch(
        new RegExp(
          `href="${ITEM}/add-to-accreditation"[^>]*data-testid="back-link"`
        )
      )
    })

    test('Basel codes: Add another code shows another field without saving', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      const spy = vi.spyOn(apiClient, 'patch')
      const { statusCode } = await post(`${ITEM}/basel-codes`, {
        action: 'addCode',
        visibleCount: '1',
        'code-0': 'B3011'
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(spy).not.toHaveBeenCalled()
    })

    test('Basel codes: refuses none, then saves them and goes on to the rejected loads', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      const refused = await post(`${ITEM}/basel-codes`, {
        action: 'continue',
        visibleCount: '1',
        'code-0': ''
      })
      expect(refused.statusCode).toBe(statusCodes.badRequest)

      const spy = patchReturns(approvedSite())
      const { headers } = await post(`${ITEM}/basel-codes`, {
        action: 'continue',
        visibleCount: '2',
        'code-0': 'B3011',
        'code-1': 'B3020'
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        baselCodes: ['B3011', 'B3020']
      })
      expect(headers.location).toBe(`${ITEM}/rejected-loads`)
    })

    test('rejected loads: required, then saved, then (plastic) check your answers', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      const refused = await post(`${ITEM}/rejected-loads`, {
        repatriatedLoads: ''
      })
      expect(refused.statusCode).toBe(statusCodes.badRequest)

      const spy = patchReturns(approvedSite())
      const { headers } = await post(`${ITEM}/rejected-loads`, {
        repatriatedLoads: ' Returned to the UK. '
      })

      expect(spy).toHaveBeenCalledWith(`${NEW_SITES_API}/${ITEM_ID}`, {
        rejectedLoadsArrangements: 'Returned to the UK.'
      })
      expect(headers.location).toBe(CYA)
    })

    test('rejected loads go on to the BES evidence when the site needs it', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      patchReturns(approvedSite({ besEvidenceRequired: true }))
      const { headers } = await post(`${ITEM}/rejected-loads`, {
        repatriatedLoads: 'Returned to the UK.'
      })

      expect(headers.location).toBe(`${ITEM}/bes-evidence`)
    })

    test('conditions of export are not asked for plastic', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      const { headers } = await get(`${ITEM}/conditions-of-export`)

      expect(headers.location).toBe(CYA)
    })

    test('the BES evidence page is RA-492’s upload page', async () => {
      mockReads({
        draft: draftOf([approvedSite({ besEvidenceRequired: true })])
      })
      const { statusCode, result } = await get(`${ITEM}/bes-evidence`)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="upload-form"')
      expect(result).toContain('data-testid="save-come-back-button"')
      expect(result).toMatch(
        new RegExp(`href="${ITEM}/rejected-loads"[^>]*data-testid="back-link"`)
      )
    })

    test('BES evidence: Save and come back later returns to check your answers', async () => {
      mockReads({
        draft: draftOf([approvedSite({ besEvidenceRequired: true })])
      })
      const { headers } = await page.server.inject({
        method: 'POST',
        url: `${ITEM}/bes-evidence`,
        payload: 'action=saveAndComeLater',
        headers: { 'content-type': 'application/x-www-form-urlencoded' }
      })

      expect(headers.location).toBe(CYA)
    })

    test('the BES status page without an upload started here goes back to the upload page', async () => {
      mockReads({
        draft: draftOf([approvedSite({ besEvidenceRequired: true })])
      })
      const { headers } = await get(`${ITEM}/bes-evidence/status`)

      expect(headers.location).toBe(`${ITEM}/bes-evidence`)
    })
  })

  describe('check your answers', () => {
    test('a registered-only site has no accreditation rows and no question row', async () => {
      mockReads()
      const { result } = await get(CYA)

      expect(Object.keys(summaryValues(result))).toEqual([
        'site-name',
        'location',
        'coordinates',
        'contact-name',
        'contact-email',
        'contact-phone',
        'recycling-operations'
      ])
      for (const text of [
        'Do you also want to add it to your accreditation',
        'Yes, add it to our accreditation',
        'No, only add to our registration'
      ]) {
        expect(result).not.toContain(text)
      }
      expect(result).toMatch(
        new RegExp(
          `href="${ITEM}/add-to-accreditation"[^>]*data-testid="back-link"`
        )
      )
    })

    test('a site added to the accreditation lists its answers, each with Change', async () => {
      mockReads({
        draft: draftOf([
          approvedSite({
            besEvidenceRequired: true,
            besEvidence: {
              besEvidenceUploads: [{ fileId: 'f1', filename: 'bes.pdf' }]
            }
          })
        ])
      })
      const { result } = await get(CYA)

      const values = summaryValues(result)
      expect(values).toMatchObject({
        'basel-codes': 'B3011, B3020',
        'rejected-loads': 'Returned to the UK.'
      })
      expect(result).toContain('data-testid="filename-f1">bes.pdf</span>')
      expect(values).not.toHaveProperty('conditions-of-export')
      for (const [id, step] of [
        ['basel-codes', 'basel-codes'],
        ['rejected-loads', 'rejected-loads'],
        ['bes-evidence', 'bes-evidence']
      ]) {
        expect(result).toContain(
          `href="${ITEM}/${step}${FROM_CYA}" data-testid="change-${id}"`
        )
      }
      for (const text of [
        'Do you also want to add it to your accreditation',
        'Yes, add it to our accreditation',
        'No, only add to our registration'
      ]) {
        expect(result).not.toContain(text)
      }
      expect(result).toMatch(
        new RegExp(`href="${ITEM}/bes-evidence"[^>]*data-testid="back-link"`)
      )
      expect(result).toMatch(
        new RegExp(
          `href="${CHANGE_APPLICATION}"[^>]*data-testid="continue-button"`
        )
      )
    })

    describe('removing a BES evidence file (po9.18)', () => {
      const BES_API = `${NEW_SITES_API}/${ITEM_ID}/bes-evidence/files`
      const withFiles = () =>
        draftOf([
          approvedSite({
            besEvidenceRequired: true,
            besEvidence: {
              besEvidenceUploads: [
                { fileId: 'f1', filename: 'bes.pdf' },
                { fileId: 'f2', filename: 'permit.pdf' }
              ]
            }
          })
        ])

      test('check your answers lists each file with Delete, as RA-492’s summary does', async () => {
        mockReads({ draft: withFiles() })
        const { result } = await get(CYA)

        for (const [fileId, filename] of [
          ['f1', 'bes.pdf'],
          ['f2', 'permit.pdf']
        ]) {
          expect(result).toContain(
            `data-testid="filename-${fileId}">${filename}</span>`
          )
          expect(result).toMatch(
            new RegExp(
              `action="${ITEM}/bes-evidence/${fileId}/delete"[^>]*data-testid="delete-file-form-${fileId}"`
            )
          )
          expect(result).toContain(`data-testid="delete-file-button-${fileId}"`)
        }
        expect(result).toContain(
          `href="${ITEM}/bes-evidence${FROM_CYA}" data-testid="change-bes-evidence"`
        )
      })

      test('in Welsh, the Delete keeps the Welsh path', async () => {
        mockReads({ draft: withFiles() })
        const { result } = await get(`/cy${CYA}`)

        expect(result).toContain(`action="/cy${ITEM}/bes-evidence/f1/delete"`)
      })

      test('removes the file from the new ORS and returns to check your answers', async () => {
        mockReads({ draft: withFiles() })
        const spy = vi.spyOn(apiClient, 'delete').mockResolvedValue({})
        const { statusCode, headers } = await post(
          `${ITEM}/bes-evidence/f1/delete`
        )

        expect(spy).toHaveBeenCalledWith(`${BES_API}/f1`)
        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(CYA)
      })

      test('a file already gone returns to check your answers', async () => {
        mockReads({ draft: withFiles() })
        vi.spyOn(apiClient, 'delete').mockRejectedValue(
          apiError(statusCodes.notFound)
        )
        const { headers } = await post(`${ITEM}/bes-evidence/f1/delete`)

        expect(headers.location).toBe(CYA)
      })

      test('a refused remove shows the backend’s message on check your answers', async () => {
        mockReads({ draft: withFiles() })
        vi.spyOn(apiClient, 'delete').mockRejectedValue(
          apiError(
            statusCodes.conflict,
            JSON.stringify('The request was changed by someone else.')
          )
        )
        const { statusCode, result } = await post(
          `${ITEM}/bes-evidence/f1/delete`
        )

        expect(statusCode).toBe(statusCodes.conflict)
        expect(result).toMatch(
          /href="#row-bes-evidence" data-testid="error-bes-evidence">The request was changed by someone else.</
        )
        expect(result).toContain('data-testid="filename-f1"')
      })

      test('any other failure shows the evidence page’s delete error on check your answers', async () => {
        mockReads({ draft: withFiles() })
        vi.spyOn(apiClient, 'delete').mockRejectedValue(
          apiError(statusCodes.internalServerError)
        )
        const { statusCode, result } = await post(
          `${ITEM}/bes-evidence/f1/delete`
        )

        expect(statusCode).toBe(statusCodes.internalServerError)
        expect(result).toContain(
          'Sorry, there was a problem deleting the file. Please try again.'
        )
      })

      test('an ORS no longer in the draft goes to the change application', async () => {
        mockReads({ draft: draftOf([]) })
        const spy = vi.spyOn(apiClient, 'delete')
        const { headers } = await post(`${ITEM}/bes-evidence/f1/delete`)

        expect(spy).not.toHaveBeenCalled()
        expect(headers.location).toBe(CHANGE_APPLICATION)
      })
    })

    // An unanswered question (as an older draft's) is answered before
    // the change application.
    test('continues to the question while it is unanswered', async () => {
      mockReads({
        draft: draftOf([
          newSite({ missingFields: ['addToAccreditation'], isComplete: false })
        ])
      })
      const { result } = await get(CYA)

      expect(result).toMatch(
        new RegExp(
          `href="${ITEM}/add-to-accreditation"[^>]*data-testid="continue-button"`
        )
      )
    })

    test('continues to the first missing accreditation answer, not the change application', async () => {
      mockReads({
        draft: draftOf([
          approvedSite({
            answers: { rejectedLoadsArrangements: null },
            missingFields: ['rejectedLoadsArrangements'],
            isComplete: false
          })
        ])
      })
      const { result } = await get(CYA)

      // RA-902: marked for completion, not just greyed out.
      expect(result).toContain('data-testid="missing-rejected-loads"')
      expect(result).toMatch(
        /data-testid="change-rejected-loads">Add information/
      )
      expect(result).not.toContain('data-testid="not-provided-rejected-loads"')
      expect(result).toMatch(
        new RegExp(
          `href="${ITEM}/rejected-loads"[^>]*data-testid="continue-button"`
        )
      )
    })

    test('a required BES answer that is missing is tagged and Continue goes to it', async () => {
      mockReads({
        draft: draftOf([
          approvedSite({
            besEvidenceRequired: true,
            besEvidenceOffered: true,
            missingFields: ['besEvidence'],
            isComplete: false
          })
        ])
      })
      const { result } = await get(CYA)

      expect(result).toContain('data-testid="missing-bes-evidence"')
      expect(result).toMatch(
        /data-testid="change-bes-evidence">Add information/
      )
      expect(result).not.toContain('data-testid="missing-basel-codes"')
      expect(result).toMatch(
        new RegExp(
          `href="${ITEM}/bes-evidence"[^>]*data-testid="continue-button"`
        )
      )
    })

    test('a missing location is tagged below the part that is given', async () => {
      mockReads({
        draft: draftOf([
          newSite({
            answers: { ...newSite().answers, townOrCity: null },
            missingFields: ['townOrCity'],
            isComplete: false
          })
        ])
      })
      const { result } = await get(CYA)

      expect(result).toContain('data-testid="missing-location"')
      expect(result).toContain('1 Rua Nova')
      expect(result).toMatch(/data-testid="change-location">Change/)
    })

    test('an empty optional row keeps Not provided, and a complete site has no tags', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      const { result } = await get(CYA)

      expect(summaryValues(result)['contact-phone']).toBe('Not provided')
      expect(result).not.toContain('data-testid="missing-')
    })
  })

  // RA-902: BES evidence is offered to every site added to the accreditation.
  describe('optional BES evidence', () => {
    const offered = (overrides = {}) =>
      approvedSite({
        besEvidenceRequired: false,
        besEvidenceOffered: true,
        ...overrides
      })

    test('rejected loads go on to the BES evidence when it is offered but not required', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      patchReturns(offered())
      const { headers } = await post(`${ITEM}/rejected-loads`, {
        repatriatedLoads: 'Returned to the UK.'
      })

      expect(headers.location).toBe(`${ITEM}/bes-evidence`)
    })

    test('the BES page opens for an offered site, and skipping it goes to check your answers', async () => {
      mockReads({ draft: draftOf([offered()]) })
      const page1 = await get(`${ITEM}/bes-evidence`)
      expect(page1.statusCode).toBe(statusCodes.ok)
      expect(page1.result).toContain('data-testid="upload-form"')

      const { headers } = await page.server.inject({
        method: 'POST',
        url: `${ITEM}/bes-evidence`,
        payload: 'action=saveAndComeLater',
        headers: { 'content-type': 'application/x-www-form-urlencoded' }
      })
      expect(headers.location).toBe(CYA)
    })

    test('check your answers shows an optional BES row as Not provided, untagged, and does not hold Continue', async () => {
      mockReads({ draft: draftOf([offered()]) })
      const { result } = await get(CYA)

      expect(summaryValues(result)['bes-evidence']).toBe('Not provided')
      expect(result).toMatch(
        /data-testid="change-bes-evidence">Add information/
      )
      expect(result).not.toContain('data-testid="missing-bes-evidence"')
      expect(result).toMatch(
        new RegExp(
          `href="${CHANGE_APPLICATION}"[^>]*data-testid="continue-button"`
        )
      )
    })

    test('a site answered No has no BES step', async () => {
      mockReads({ draft: draftOf([newSite()]) })
      const { headers } = await get(`${ITEM}/bes-evidence`)

      expect(headers.location).toBe(CYA)
    })
  })
})

// Conditions of export are asked of steel and aluminium only.
describe('#newOverseasSite conditions of export for steel (RA-667)', () => {
  const page = setupManagePageServer()
  const { get } = page
  const post = (url, payload) =>
    page.server.inject({ method: 'POST', url, payload })

  const STEEL_URL = MANAGE_URL.replace(/\/Plastic$/, '/Steel')
  const STEEL_ITEM = `${STEEL_URL}/new-overseas-site/${ITEM_ID}`
  const STEEL_API = REGISTRATION_API.replace(/\/Plastic$/, '/Steel')

  function mockSteel(site) {
    return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url.startsWith('/api/v1/registrations/')) {
        return approvedRegistration
      }
      if (url === `${STEEL_API}/requests/current`) {
        return draftOf([site])
      }
      const app = makeManageApp({
        material: 'steel',
        overseasSites: { sites: [] }
      })
      return url.endsWith(app.id) ? app : [app]
    })
  }

  const steelSite = (overrides) =>
    newSite({
      selected: true,
      ...overrides,
      answers: {
        ...newSite().answers,
        baselCodes: ['B3011'],
        rejectedLoadsArrangements: 'Returned.',
        ...overrides?.answers
      }
    })

  test('rejected loads go on to the conditions of export', async () => {
    mockSteel(steelSite())
    vi.spyOn(apiClient, 'patch').mockResolvedValue(draftOf([steelSite()]))
    const { headers } = await post(`${STEEL_ITEM}/rejected-loads`, {
      repatriatedLoads: 'Returned.'
    })

    expect(headers.location).toBe(`${STEEL_ITEM}/conditions-of-export`)
  })

  test('the answer is saved and, when the site then needs BES evidence, goes on to it', async () => {
    mockSteel(steelSite())
    const spy = vi
      .spyOn(apiClient, 'patch')
      .mockResolvedValue(draftOf([steelSite({ besEvidenceRequired: true })]))
    const { headers } = await post(`${STEEL_ITEM}/conditions-of-export`, {
      conditionsOfExport: 'no'
    })

    expect(spy).toHaveBeenCalledWith(
      `${STEEL_API}/requests/current/new-sites/${ITEM_ID}`,
      {
        conditionsOfExport: false
      }
    )
    expect(headers.location).toBe(`${STEEL_ITEM}/bes-evidence`)
  })

  test('check your answers shows the conditions of export with Change', async () => {
    mockSteel(steelSite({ answers: { conditionsOfExport: true } }))
    const { result } = await get(`${STEEL_ITEM}/check-your-answers`)

    expect(result).toMatch(
      /data-testid="value-conditions-of-export">\s*Yes\s*</
    )
    expect(result).toContain(
      `href="${STEEL_ITEM}/conditions-of-export${FROM_CYA}" data-testid="change-conditions-of-export"`
    )
  })
})

// A new approved ORS's interim sites, on its check your
// answers page and the generalised interim page, keyed by its item.
describe('#newOverseasSite interim sites (RA-667)', () => {
  const page = setupManagePageServer()
  const { get } = page
  const post = (url, payload) =>
    page.server.inject({ method: 'POST', url, payload })

  const CHANGE_ID = 'cccccccc-0000-4000-8000-000000000001'
  const INTERIM_API = `${NEW_SITES_API}/${ITEM_ID}`
  const NEW_INTERIM = `${ITEM}/interim-sites/new`
  const ADDITION = `${ITEM}/interim-site-changes/${CHANGE_ID}`
  const DETAILS = {
    siteName: 'Vigo Depot',
    addressLine1: '1 Calle Mayor',
    townOrCity: 'Vigo',
    country: 'Spain',
    operationCodes: ['R3', 'R13'],
    contactName: 'Luis Perez',
    contactEmail: 'luis@example.com',
    contactPhone: '0123456789'
  }

  const approvedSite = (interimSiteChanges = []) =>
    newSite({
      selected: true,
      besEvidenceRequired: false,
      interimSiteChanges,
      answers: {
        ...newSite().answers,
        baselCodes: ['B3011'],
        rejectedLoadsArrangements: 'Returned to the UK.'
      }
    })

  const added = {
    changeId: CHANGE_ID,
    action: 'add',
    interimSiteId: null,
    proposed: DETAILS
  }

  describe('check your answers', () => {
    test('with none: the empty state and the add button', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      const { result } = await get(CYA)

      expect(result).toContain('Interim sites (0)')
      expect(result).toContain('No interim sites have been added.')
      expect(result).toMatch(
        new RegExp(`href="${NEW_INTERIM}"[^>]*data-testid="add-interim-site"`)
      )
      expect(result).toContain('Add an interim site')
    })

    test('lists each added one as "name, country, R codes" with Change | Remove and no tag', async () => {
      mockReads({ draft: draftOf([approvedSite([added])]) })
      const { result } = await get(CYA)

      const key = `interim-new-${CHANGE_ID}`
      expect(result).toContain('Interim sites (1)')
      expect(result).toMatch(
        new RegExp(
          `data-testid="${key}-line">\\s*Vigo Depot, Spain, R3, R13\\s*</dt>`
        )
      )
      expect(result).toContain(`href="${ADDITION}" data-testid="${key}-change"`)
      expect(result).toContain(`action="${ADDITION}/remove"`)
      expect(result).toContain(`data-testid="${key}-remove"`)
      expect(result).not.toContain(`data-testid="${key}-state"`)
      expect(result).not.toContain(`data-testid="${key}-undo"`)
      expect(result).not.toContain('No interim sites have been added.')
    })

    test('a registered-only new ORS has no interim section', async () => {
      mockReads()
      const { result } = await get(CYA)

      expect(result).not.toContain('data-testid="interim-sites-heading"')
      expect(result).not.toContain('data-testid="add-interim-site"')
    })

    test('in Welsh, the interim links keep the Welsh path', async () => {
      mockReads({ draft: draftOf([approvedSite([added])]) })
      const { result } = await get(`/cy${CYA}`)

      expect(result).toContain(`href="/cy${NEW_INTERIM}"`)
      expect(result).toContain(`action="/cy${ADDITION}/remove"`)
    })
  })

  describe('the interim page', () => {
    test('adds one through the item-keyed route, back to check your answers', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      const { result } = await get(NEW_INTERIM)
      expect(result).toContain('Add an interim site')
      expect(result).toMatch(
        new RegExp(`href="${CYA}"[^>]*data-testid="back-link"`)
      )

      const spy = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue(draftOf([approvedSite([added])]))
      const { statusCode, headers } = await post(NEW_INTERIM, DETAILS)

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(CYA)
      expect(spy).toHaveBeenCalledWith(
        `${INTERIM_API}/interim-sites`,
        expect.objectContaining({ siteName: 'Vigo Depot', country: 'Spain' })
      )
    })

    test('shows the page’s errors without calling the backend', async () => {
      mockReads({ draft: draftOf([approvedSite()]) })
      const spy = vi.spyOn(apiClient, 'post')
      const { statusCode } = await post(NEW_INTERIM, {
        ...DETAILS,
        siteName: ''
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(spy).not.toHaveBeenCalled()
    })

    test('edits an added one', async () => {
      mockReads({ draft: draftOf([approvedSite([added])]) })
      const { result } = await get(ADDITION)
      expect(result).toContain('value="Vigo Depot"')

      const spy = vi
        .spyOn(apiClient, 'patch')
        .mockResolvedValue(draftOf([approvedSite([added])]))
      const { headers } = await post(ADDITION, {
        ...DETAILS,
        siteName: 'Vigo Hub'
      })

      expect(headers.location).toBe(CYA)
      expect(spy).toHaveBeenCalledWith(
        `${INTERIM_API}/interim-site-changes/${CHANGE_ID}`,
        expect.objectContaining({ siteName: 'Vigo Hub' })
      )
    })

    test('removes an added one', async () => {
      mockReads({ draft: draftOf([approvedSite([added])]) })
      const spy = vi
        .spyOn(apiClient, 'delete')
        .mockResolvedValue(draftOf([approvedSite()]))
      const { headers } = await post(`${ADDITION}/remove`)

      expect(headers.location).toBe(CYA)
      expect(spy).toHaveBeenCalledWith(
        `${INTERIM_API}/interim-site-changes/${CHANGE_ID}`
      )
    })

    describe('the backend’s refusals', () => {
      const CONFLICT = 'The request was changed by someone else.'

      test.each([
        ['adding', 'post', NEW_INTERIM, []],
        ['editing', 'patch', ADDITION, [added]]
      ])(
        '%s one: a 400 shows its errors against the fields',
        async (_, method, url, changes) => {
          mockReads({ draft: draftOf([approvedSite(changes)]) })
          vi.spyOn(apiClient, method).mockRejectedValue(
            apiError(
              statusCodes.badRequest,
              JSON.stringify({ errors: { siteName: ['Name already used'] } })
            )
          )
          const { statusCode, result } = await post(url, DETAILS)

          expect(statusCode).toBe(statusCodes.badRequest)
          expect(result).toContain('Name already used')
          expect(result).toContain('value="Vigo Depot"')
        }
      )

      test.each([
        ['adding', 'post', NEW_INTERIM, []],
        ['editing', 'patch', ADDITION, [added]]
      ])(
        '%s one: a 409 shows its message on the page',
        async (_, method, url, changes) => {
          mockReads({ draft: draftOf([approvedSite(changes)]) })
          vi.spyOn(apiClient, method).mockRejectedValue(
            apiError(statusCodes.conflict, JSON.stringify(CONFLICT))
          )
          const { statusCode, result } = await post(url, DETAILS)

          expect(statusCode).toBe(statusCodes.conflict)
          expect(result).toContain(CONFLICT)
          expect(result).toContain('value="Vigo Depot"')
        }
      )

      test.each([
        ['adding', 'post', NEW_INTERIM, [], statusCodes.notFound],
        ['adding', 'post', NEW_INTERIM, [], statusCodes.unprocessableEntity],
        ['editing', 'patch', ADDITION, [added], statusCodes.notFound],
        ['editing', 'patch', ADDITION, [added], statusCodes.unprocessableEntity]
      ])(
        '%s one: a %s (the item or the addition gone, or not being added to the accreditation) goes to check your answers',
        async (_, method, url, changes, status) => {
          mockReads({ draft: draftOf([approvedSite(changes)]) })
          vi.spyOn(apiClient, method).mockRejectedValue(apiError(status))
          const { statusCode, headers } = await post(url, DETAILS)

          expect(statusCode).toBe(statusCodes.redirect)
          expect(headers.location).toBe(CYA)
        }
      )

      test('a refused remove shows the backend’s message on check your answers', async () => {
        mockReads({ draft: draftOf([approvedSite([added])]) })
        vi.spyOn(apiClient, 'delete').mockRejectedValue(
          apiError(statusCodes.conflict, JSON.stringify(CONFLICT))
        )
        const { statusCode, result } = await post(`${ADDITION}/remove`)

        expect(statusCode).toBe(statusCodes.conflict)
        expect(result).toContain('data-testid="error-summary"')
        expect(result).toMatch(
          new RegExp(
            `href="#row-interim-sites" data-testid="error-interim-sites">${CONFLICT}<`
          )
        )
        expect(result).toContain(`data-testid="interim-new-${CHANGE_ID}"`)
      })

      test.each([statusCodes.notFound, statusCodes.unprocessableEntity])(
        'a remove the backend answers %s (already gone) goes to check your answers',
        async (status) => {
          mockReads({ draft: draftOf([approvedSite([added])]) })
          vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(status))
          const { statusCode, headers } = await post(`${ADDITION}/remove`)

          expect(statusCode).toBe(statusCodes.redirect)
          expect(headers.location).toBe(CYA)
        }
      )
    })

    test('a registered-only new ORS has no interim sites: back to check your answers', async () => {
      mockReads()
      const { statusCode, headers } = await get(NEW_INTERIM)

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(CYA)
    })

    test.each([
      ['GET', '/interim-sites/902511'],
      ['POST', '/interim-sites/902511/remove'],
      ['POST', `/interim-site-changes/${CHANGE_ID}/undo`]
    ])(
      'allows only add, edit and remove of an added one (%s %s is 404)',
      async (method, path) => {
        mockReads({ draft: draftOf([approvedSite([added])]) })
        const { statusCode } = await page.server.inject({
          method,
          url: `${ITEM}${path}`
        })
        expect(statusCode).toBe(statusCodes.notFound)
      }
    )
  })
})
