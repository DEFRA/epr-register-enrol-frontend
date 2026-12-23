import { describe, test, expect, vi } from 'vitest'
import { load } from 'cheerio'

import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import {
  MANAGE_REGISTRATION_ID as REGISTRATION_ID,
  MANAGE_MATERIAL as MATERIAL,
  MANAGE_URL,
  registrationOnlyExporter
} from '../../common/test-helpers/manage-api.js'
import {
  manageRoutesUnder,
  setupManagePageServer
} from '../../common/test-helpers/manage-page.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

// RA-683: changing a registered ORS's details on the registration's draft.
const ORS = `${MANAGE_URL}/update-registered-ors/004`
const CYA = `${ORS}/check-your-answers`
const MANAGE_SITES = `${MANAGE_URL}/overseas-sites`
const CHANGE_APPLICATION = `${MANAGE_URL}/change-application`
const REGISTRATION_API = `/api/v1/accreditation-changes/reex-org-123/registrations/${REGISTRATION_ID}/${MATERIAL}`
const SITE_UPDATE_API = `${REGISTRATION_API}/requests/current/site-updates/4`

const registeredSite = {
  siteId: 4,
  orsId: '004',
  siteName: 'Porto Plastics',
  addressLine1: '1 Rua',
  townOrCity: 'Porto',
  country: 'Portugal',
  coordinates: '41.1, -8.6',
  contactName: 'Rui Costa',
  contactEmail: 'rui@example.com',
  contactPhone: '+351 1',
  operationCodes: ['R3'],
  validFrom: '2026-03-02T00:00:00.000Z',
  selected: false
}

const updateItem = (overrides = {}) => ({
  siteId: 4,
  orsId: '004',
  siteName: 'Porto Plastics',
  itemId: 'bbbbbbbb-0000-4000-8000-000000000001',
  changeType: 'update-overseas-site',
  selected: false,
  status: 'InProgress',
  proposed: { ...registeredSite, siteName: 'Madrid Plastics' },
  isComplete: true,
  ...overrides
})

const draftOf = (sites) => ({
  requestId: 'req-1',
  status: 'InProgress',
  sites,
  isComplete: true,
  charge: { chargeableSites: 0, chargePerSitePence: 32800, totalPence: 0 },
  tonnageBandUpgrade: null
})

const apiError = (status, response) =>
  Object.assign(new Error(`HTTP ${status}`), { status, response })

function mockReads({
  draft = null,
  entry = { siteId: 4, site: registeredSite, pendingRequestStatus: null },
  viewError = null
} = {}) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url.startsWith('/api/v1/registrations/')) {
      return registrationOnlyExporter
    }
    if (url === `${REGISTRATION_API}/requests/current`) {
      if (!draft) {
        throw apiError(statusCodes.notFound)
      }
      return draft
    }
    if (url === REGISTRATION_API) {
      if (viewError) {
        throw viewError
      }
      return { sites: entry ? [entry] : [], requests: [] }
    }
    return []
  })
}

describe('#updateRegisteredOrs (RA-683)', () => {
  const page = setupManagePageServer()
  const { get } = page
  const post = (url, payload) =>
    page.server.inject({ method: 'POST', url, payload })

  // RA-938: a registration-only operator's registration that is not imported
  // into our DB has a registration view that 404s: no registered ORS to
  // update yet, so every page of the journey goes back to the Manage ORS list.
  describe('a registration not imported (RA-938)', () => {
    test('every page redirects to the Manage ORS list', async () => {
      mockReads({ viewError: apiError(statusCodes.notFound) })
      const routes = manageRoutesUnder(page.server, '/update-registered-ors/', {
        orsId: '004'
      })
      const outcomes = []
      for (const [method, url] of routes) {
        const { statusCode, headers } = await page.server.inject({
          method,
          url
        })
        outcomes.push([method, url, statusCode, headers.location])
      }

      expect(routes).toContainEqual(['GET', ORS])
      expect(routes).toContainEqual(['POST', `${ORS}/remove`])
      expect(outcomes).toEqual(
        routes.map((route) => [...route, statusCodes.redirect, MANAGE_SITES])
      )
    })

    test('any other failure reading the view is not hidden', async () => {
      mockReads({ viewError: apiError(statusCodes.internalServerError) })
      expect((await get(ORS)).statusCode).toBe(statusCodes.internalServerError)
    })
  })

  test.each([ORS, `${ORS}/location`, CYA])(
    'GET %s is 404 while in-year changes are off',
    async (url) => {
      page.setInYearChangesEnabled(false)
      mockReads()
      expect((await get(url)).statusCode).toBe(statusCodes.notFound)
    }
  )

  test('the details page shows the ORS with a Change link per detail', async () => {
    mockReads()
    const post = vi.spyOn(apiClient, 'post')
    const { statusCode, result } = await get(ORS)

    expect(statusCode).toBe(statusCodes.ok)
    expect(post).not.toHaveBeenCalled()
    expect(result).toMatch(/data-testid="header-value-location">Portugal</)
    expect(result).toMatch(/data-testid="header-value-site-id">004</)
    expect(result).toMatch(
      /data-testid="header-value-date-added">2 March 2026</
    )
    expect(result).toMatch(/data-testid="value-site-name">\s*Porto Plastics/)
    expect(result).toMatch(
      /data-testid="value-contact-email">\s*rui@example.com/
    )
    expect(result).toMatch(/data-testid="value-recycling-operations">\s*R3/)
    for (const [id, step] of [
      ['site-name', 'site-name'],
      ['location', 'location'],
      ['contact-name', 'contact-details'],
      ['contact-email', 'contact-details'],
      ['contact-phone', 'contact-details'],
      ['recycling-operations', 'recycling-operations']
    ]) {
      expect(result).toContain(
        `href="${ORS}/${step}" data-testid="change-${id}"`
      )
    }
  })

  test('the details page shows the draft update`s proposed details', async () => {
    mockReads({ draft: draftOf([updateItem()]) })
    const { result } = await get(ORS)
    expect(result).toMatch(/data-testid="value-site-name">\s*Madrid Plastics/)
  })

  test('an ORS the registration does not hold goes back to the manage page', async () => {
    mockReads({ entry: null })
    const { statusCode, headers } = await get(ORS)
    expect(statusCode).toBe(statusCodes.redirect)
    expect(headers.location).toBe(MANAGE_SITES)
  })

  test('an ORS another request holds goes back to the manage page', async () => {
    mockReads({
      entry: {
        siteId: 4,
        site: registeredSite,
        pendingRequestStatus: 'Submitted'
      }
    })
    const { statusCode, headers } = await get(ORS)
    expect(statusCode).toBe(statusCodes.redirect)
    expect(headers.location).toBe(MANAGE_SITES)
  })

  test('an approved ORS is not changed here', async () => {
    mockReads({
      entry: {
        siteId: 4,
        site: { ...registeredSite, selected: true },
        pendingRequestStatus: null
      }
    })
    expect((await get(ORS)).headers.location).toBe(MANAGE_SITES)
  })

  // RA-935: as the approved ORS's page, Save and continue only once the
  // update changes something, so it never starts an update that changes
  // nothing.
  test('the details page has no Save and continue before the update is started', async () => {
    mockReads()
    const { result } = await get(ORS)
    expect(result).not.toContain('data-testid="continue-button"')
  })

  test('the details page has no Save and continue while the update changes nothing', async () => {
    mockReads({
      draft: draftOf([
        updateItem({
          proposed: registeredSite,
          missingFields: ['changes'],
          isComplete: false
        })
      ])
    })
    const { result } = await get(ORS)
    expect(result).not.toContain('data-testid="continue-button"')
  })

  test('the details page has Save and continue once the update changes something', async () => {
    mockReads({ draft: draftOf([updateItem({ missingFields: [] })]) })
    const { result } = await get(ORS)
    expect(result).toContain('data-testid="continue-button"')
  })

  test('Save and continue goes to check your answers', async () => {
    mockReads({ draft: draftOf([updateItem()]) })
    const spy = vi.spyOn(apiClient, 'post')
    const { statusCode, headers } = await post(ORS, {})
    expect(spy).not.toHaveBeenCalled()
    expect(statusCode).toBe(statusCodes.redirect)
    expect(headers.location).toBe(CYA)
  })

  test.each([
    ['before the update is started', null],
    [
      'while the update changes nothing',
      draftOf([
        updateItem({
          proposed: registeredSite,
          missingFields: ['changes'],
          isComplete: false
        })
      ])
    ]
  ])(
    'Save and continue %s starts nothing and goes back to the details page',
    async (_, draft) => {
      mockReads({ draft })
      const spy = vi.spyOn(apiClient, 'post')
      const { statusCode, headers } = await post(ORS, {})
      expect(spy).not.toHaveBeenCalled()
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(ORS)
    }
  )

  test('a question page starts from the ORS`s own details, back to the details page', async () => {
    mockReads()
    const { statusCode, result } = await get(`${ORS}/contact-details`)
    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toContain('value="rui@example.com"')
    expect(result).toMatch(
      new RegExp(`href="${ORS}"[^>]*data-testid="back-link"`)
    )
  })

  test.each([
    'add-to-accreditation',
    'basel-codes',
    'rejected-loads',
    'conditions-of-export'
  ])(
    'a new ORS`s accreditation question %s is not asked here',
    async (step) => {
      mockReads()
      expect((await get(`${ORS}/${step}`)).statusCode).toBe(
        statusCodes.notFound
      )
    }
  )

  test('saving a step starts the update, saves the step and goes to check your answers', async () => {
    mockReads()
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({})
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
    const { statusCode, headers } = await post(`${ORS}/site-name`, {
      siteName: ' Lisbon Plastics '
    })
    expect(postSpy).toHaveBeenCalledWith(SITE_UPDATE_API, {})
    expect(patchSpy).toHaveBeenCalledWith(SITE_UPDATE_API, {
      siteName: 'Lisbon Plastics'
    })
    expect(statusCode).toBe(statusCodes.redirect)
    expect(headers.location).toBe(CYA)
  })

  test('with the update already started, a step only saves', async () => {
    mockReads({ draft: draftOf([updateItem()]) })
    const postSpy = vi.spyOn(apiClient, 'post')
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
    await post(`${ORS}/location`, {
      addressLine1: '2 Calle',
      townOrCity: 'Madrid',
      country: 'Spain',
      coordinates: '40.4168, -3.7038'
    })
    expect(postSpy).not.toHaveBeenCalled()
    expect(patchSpy).toHaveBeenCalledWith(
      SITE_UPDATE_API,
      expect.objectContaining({ country: 'Spain', townOrCity: 'Madrid' })
    )
  })

  // RA-916: a registered site's country shows selected however it is spelled.
  test.each([
    ['T\u00fcrkiye', 'Turkey'],
    ['Hong Kong', 'Hong Kong']
  ])(
    'the location shows the saved country %s as %s selected',
    async (saved, shown) => {
      mockReads({
        entry: {
          siteId: 4,
          site: { ...registeredSite, country: saved },
          pendingRequestStatus: null
        }
      })
      const { result } = await get(`${ORS}/location`)
      const selected = load(result)('#country option[selected]')
        .map((_, option) => load(option).text())
        .get()
      expect(selected).toEqual([shown])
    }
  )

  test('a missing name is refused without saving', async () => {
    mockReads()
    const spy = vi.spyOn(apiClient, 'post')
    const { statusCode } = await post(`${ORS}/site-name`, { siteName: ' ' })
    expect(statusCode).toBe(statusCodes.badRequest)
    expect(spy).not.toHaveBeenCalled()
  })

  test('a refusal from the backend is shown on the field', async () => {
    mockReads({ draft: draftOf([updateItem()]) })
    vi.spyOn(apiClient, 'patch').mockRejectedValue(
      apiError(statusCodes.badRequest, {
        errors: { ContactEmail: ['Enter a valid email address.'] }
      })
    )
    const { statusCode } = await post(`${ORS}/contact-details`, {
      siteContactName: 'Rui',
      siteContactEmail: 'rui@example.com',
      siteContactPhone: ''
    })
    expect(statusCode).toBe(statusCodes.badRequest)
  })

  // The manage page as the operator is redirected to it, with their session.
  const followToSites = async (response) => {
    expect(response.headers.location).toBe(MANAGE_SITES)
    const cookie = [response.headers['set-cookie']]
      .flat()
      .filter(Boolean)
      .map((value) => value.split(';')[0])
      .join('; ')
    const { result } = await page.server.inject({
      method: 'GET',
      url: MANAGE_SITES,
      headers: { cookie }
    })
    return result
  }
  const SAVE_PROBLEM =
    /data-testid="ors-problem">Your change could not be saved/
  const REMOVE_PROBLEM =
    /data-testid="ors-problem">Your change could not be removed/

  test.each([statusCodes.conflict, statusCodes.notFound])(
    'a %s on saving a step says why on the manage page',
    async (status) => {
      mockReads({ draft: draftOf([updateItem()]) })
      vi.spyOn(apiClient, 'patch').mockRejectedValue(apiError(status))
      const response = await post(`${ORS}/site-name`, {
        siteName: 'X Plastics'
      })
      expect(await followToSites(response)).toMatch(SAVE_PROBLEM)
    }
  )

  test('check your answers shows the proposed details and goes on to the change application', async () => {
    mockReads({ draft: draftOf([updateItem()]) })
    const { statusCode, result } = await get(CYA)
    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toMatch(/data-testid="value-site-name">\s*Madrid Plastics/)
    expect(result).toMatch(
      /data-testid="change-site-name">Change<span class="govuk-visually-hidden">/
    )
    expect(result).toContain(
      `href="${CHANGE_APPLICATION}" role="button" draggable="false" class="govuk-button" data-module="govuk-button" data-testid="continue-button"`
    )
  })

  test('check your answers with no update started goes to the details page', async () => {
    mockReads()
    expect((await get(CYA)).headers.location).toBe(ORS)
  })

  test('Remove takes the update out of the draft and goes to the change application', async () => {
    mockReads({ draft: draftOf([updateItem()]) })
    const spy = vi.spyOn(apiClient, 'delete').mockResolvedValue(undefined)
    const { statusCode, headers } = await post(`${ORS}/remove`, {})
    expect(spy).toHaveBeenCalledWith(SITE_UPDATE_API)
    expect(statusCode).toBe(statusCodes.redirect)
    expect(headers.location).toBe(CHANGE_APPLICATION)
  })
  describe('when the registration cannot be read', () => {
    const unreadable = () =>
      vi.spyOn(apiClient, 'get').mockRejectedValue(apiError(502))

    test.each([ORS, `${ORS}/site-name`, CYA])(
      'GET %s shows the service problem page',
      async (url) => {
        unreadable()
        expect((await get(url)).statusCode).not.toBe(statusCodes.ok)
      }
    )

    test.each([ORS, `${ORS}/site-name`, `${ORS}/remove`])(
      'POST %s shows the service problem page',
      async (url) => {
        unreadable()
        const patch = vi.spyOn(apiClient, 'patch')
        const { statusCode } = await post(url, { siteName: 'X Plastics' })
        expect(statusCode).not.toBe(statusCodes.redirect)
        expect(patch).not.toHaveBeenCalled()
      }
    )
  })

  test('saving a step fails on an error it does not know', async () => {
    mockReads({ draft: draftOf([updateItem()]) })
    vi.spyOn(apiClient, 'patch').mockRejectedValue(apiError(500))
    const { statusCode } = await post(`${ORS}/site-name`, {
      siteName: 'X Plastics'
    })
    expect(statusCode).toBe(500)
  })

  test('Remove says why when the update cannot be removed', async () => {
    mockReads({ draft: draftOf([updateItem()]) })
    vi.spyOn(apiClient, 'delete').mockRejectedValue(
      apiError(statusCodes.notFound)
    )
    const response = await post(`${ORS}/remove`, {})
    expect(await followToSites(response)).toMatch(REMOVE_PROBLEM)
  })

  test('Remove fails on an error it does not know', async () => {
    mockReads({ draft: draftOf([updateItem()]) })
    vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(500))
    expect((await post(`${ORS}/remove`, {})).statusCode).toBe(500)
  })

  test('Remove with no update started takes no action', async () => {
    mockReads()
    const spy = vi.spyOn(apiClient, 'delete')
    const { headers } = await post(`${ORS}/remove`, {})
    expect(spy).not.toHaveBeenCalled()
    expect(headers.location).toBe(CHANGE_APPLICATION)
  })
})
