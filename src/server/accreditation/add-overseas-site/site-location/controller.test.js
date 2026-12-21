import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  vi,
  beforeEach
} from 'vitest'
import { createServer } from '../../../server.js'
import { statusCodes } from '../../../common/constants/status-codes.js'
import { accreditationApiService } from '../../../common/helpers/accreditationApiService.js'
import { expectFieldError } from '../../../common/test-helpers/field-error.js'
import { apiClient } from '../../../common/api-client.js'
import { load } from 'cheerio'

const APPLICATION_ID = 'app-sl-001'
const BASE_URL = `/accreditation/add-overseas-site/${APPLICATION_ID}/site-location`
const BACK_URL = `/accreditation/add-overseas-site/${APPLICATION_ID}/site-name`
const NEXT_URL = `/accreditation/add-overseas-site/${APPLICATION_ID}/site-contact-details`
const SELECT_ORS_URL = `/accreditation/select-overseas-sites/${APPLICATION_ID}`

const VALID_PAYLOAD =
  'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=10115&country=Germany&coordinates=52.5200%2C+13.4050'

function cookiesFrom(response) {
  const raw = response.headers['set-cookie']
  if (!raw) {
    return ''
  }
  return Array.isArray(raw)
    ? raw.map((c) => c.split(';')[0]).join('; ')
    : raw.split(';')[0]
}

describe('#addOverseasSiteSiteLocationController', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  const postHeaders = {
    'content-type': 'application/x-www-form-urlencoded'
  }

  describe(`GET ${BASE_URL}`, () => {
    test('returns 200 with page heading', async () => {
      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: BASE_URL
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="page-heading"')
      expect(result).toContain(
        'Where is the overseas reprocessing site located?'
      )
    })

    test('renders all address input fields', async () => {
      const { result } = await server.inject({
        method: 'GET',
        url: BASE_URL
      })

      expect(result).toContain('data-testid="address-line1-input"')
      expect(result).toContain('data-testid="address-line2-input"')
      expect(result).toContain('data-testid="town-or-city-input"')
      expect(result).toContain('data-testid="state-or-region-input"')
      expect(result).toContain('data-testid="postcode-input"')
      expect(result).toContain('data-testid="country-input"')
      expect(result).toContain('data-testid="coordinates-input"')
    })

    test('back link points to site-name', async () => {
      const { result } = await server.inject({
        method: 'GET',
        url: BASE_URL
      })

      expect(result).toContain('data-testid="back-link"')
      expect(result).toContain(BACK_URL)
    })

    test('cancel link points to select-overseas-sites', async () => {
      const { result } = await server.inject({
        method: 'GET',
        url: BASE_URL
      })

      expect(result).toContain('data-testid="cancel-link"')
      expect(result).toContain(SELECT_ORS_URL)
    })

    // RA-481: this wizard holds its draft in session, not on the
    // application, so once overseasSites is locked there's nothing
    // meaningful to render read-only — send the operator back to the
    // section's list page instead.
    test('redirects to select-overseas-sites when the application is locked (Submitted) and overseasSites is not Queried', async () => {
      vi.spyOn(accreditationApiService, 'getApplication').mockResolvedValueOnce(
        {
          applicationStatus: 'Submitted',
          overseasSites: { sectionStatus: 'Completed' }
        }
      )

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: BASE_URL
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(SELECT_ORS_URL)
    })

    test('pre-populates fields from session when returning via Back', async () => {
      const postResponse = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload: VALID_PAYLOAD
      })
      expect(postResponse.statusCode).toBe(statusCodes.redirect)

      const { result } = await server.inject({
        method: 'GET',
        url: BASE_URL,
        headers: { cookie: cookiesFrom(postResponse) }
      })

      expect(result).toContain('123 Main St')
      expect(result).toContain('Berlin')
      expect(result).toContain('10115')
    })

    test('returns 200 in Welsh locale', async () => {
      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: `/cy${BASE_URL}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain(
        '[Welsh] Where is the overseas reprocessing site located?'
      )
    })
  })

  describe(`POST ${BASE_URL}`, () => {
    test('redirects to site-contact-details when all required fields are valid', async () => {
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload: VALID_PAYLOAD
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(NEXT_URL)
    })

    test('redirects to select-overseas-sites without saving when the application is locked (Submitted) and overseasSites is not Queried', async () => {
      vi.spyOn(accreditationApiService, 'getApplication').mockResolvedValueOnce(
        {
          applicationStatus: 'Submitted',
          overseasSites: { sectionStatus: 'Completed' }
        }
      )

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload: VALID_PAYLOAD
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(SELECT_ORS_URL)
    })

    test('saves address fields to session on valid POST', async () => {
      const postResponse = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload: VALID_PAYLOAD
      })

      const getResponse = await server.inject({
        method: 'GET',
        url: BASE_URL,
        headers: { cookie: cookiesFrom(postResponse) }
      })

      expect(getResponse.result).toContain('123 Main St')
      expect(getResponse.result).toContain('Berlin')
      expect(getResponse.result).toContain('Germany')
    })

    test('returns 400 with error when addressLine1 is empty', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates='
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="error-summary"')
      expect(result).toContain('Enter address line 1')
    })

    test('returns 400 with error when townOrCity is empty', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=&stateOrRegion=&postcode=&country=Germany&coordinates='
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Enter the town or city')
    })

    // RA-917: a town or city needs a letter, not only letters.
    test('returns 400 when townOrCity has no letter', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=123&stateOrRegion=&postcode=&country=Germany&coordinates='
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Town or city must include at least one letter')
      expectFieldError(
        result,
        'town-or-city',
        'Town or city must include at least one letter'
      )
    })

    // RA-917: real town names carry digits, full stops, brackets and
    // curly apostrophes.
    test.each([
      'St. Gallen',
      'Cergy Cedex 2',
      'Frankfurt (Oder)',
      '\u2019s-Hertogenbosch',
      'Berlin2'
    ])('accepts the town or city %s', async (townOrCity) => {
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload: new URLSearchParams({
          ...Object.fromEntries(new URLSearchParams(VALID_PAYLOAD)),
          townOrCity
        }).toString()
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(NEXT_URL)
    })

    // RA-468: real town/city names use spaces and hyphens — "should only
    // allow text" rejects digits and symbols, not those.
    test('accepts a townOrCity with a space and a hyphen', async () => {
      const { statusCode } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Stratford-upon-Avon&stateOrRegion=&postcode=&country=Germany&coordinates=52.5200%2C+13.4050'
      })

      expect(statusCode).toBe(statusCodes.redirect)
    })

    // RA-468 review (masante): punctuation-only input matched the
    // character allow-list with nothing to actually reject it.
    test('returns 400 when townOrCity is only punctuation', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          "addressLine1=123+Main+St&addressLine2=&townOrCity=-'-&stateOrRegion=&postcode=&country=Germany&coordinates="
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Town or city must include at least one letter')
    })

    test('returns 400 with error when country is empty', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=&coordinates='
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Enter the country')
    })

    test('returns 400 with error when coordinates is empty', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates='
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Enter the coordinates')
    })

    test('returns 400 when coordinates are malformed', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates=not-valid'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Enter coordinates in the correct format')
    })

    test('returns 400 when latitude is out of range', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates=91%2C+13.4'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Latitude must be between -90 and 90')
    })

    test('returns 400 when longitude is out of range', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates=52.5%2C+181'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Longitude must be between -180 and 180')
    })

    test('accepts valid coordinates and redirects', async () => {
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=1+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates=52.5200%2C+13.4050'
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(NEXT_URL)
    })

    test('accepts optional fields empty and redirects', async () => {
      const { statusCode } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+St&addressLine2=&townOrCity=Paris&stateOrRegion=&postcode=&country=France&coordinates=48.8566%2C+2.3522'
      })

      expect(statusCode).toBe(statusCodes.redirect)
    })

    test('returns 400 when coordinates have fewer than 4 decimal places', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates=52.52%2C+13.4'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain(
        'Enter the latitude and longitude to between 4 and 10 decimal places'
      )
    })

    // RA-914: trimmed to 10 decimal places without rounding, not refused.
    test('trims coordinates with more than 10 decimal places and saves the trimmed value', async () => {
      const postResponse = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates=52.12345678901234%2C13.98765432109876'
      })

      expect(postResponse.statusCode).toBe(statusCodes.redirect)
      expect(postResponse.headers.location).toBe(NEXT_URL)

      const { result } = await server.inject({
        method: 'GET',
        url: BASE_URL,
        headers: { cookie: cookiesFrom(postResponse) }
      })
      expect(result).toContain('value="52.1234567890, 13.9876543210"')
    })

    // RA-914: trimming keeps the range and 4 decimal place minimum checks.
    test('refuses trimmed coordinates whose latitude is out of range', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates=95.12345678901234%2C13.98765432109876'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expectFieldError(
        result,
        'coordinates',
        'Latitude must be between -90 and 90'
      )
    })

    test('refuses trimmed coordinates whose other value has fewer than 4 decimal places', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=123+Main+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates=52.12345678901234%2C13.98'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expectFieldError(
        result,
        'coordinates',
        'Enter the latitude and longitude to between 4 and 10 decimal places, for example 51.5034, -0.1275'
      )
    })

    test('accepts coordinates with exactly 10 decimal places and redirects', async () => {
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'addressLine1=1+St&addressLine2=&townOrCity=Berlin&stateOrRegion=&postcode=&country=Germany&coordinates=52.5200000000%2C+13.4050000000'
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(NEXT_URL)
    })
  })

  // RA-916: a carried-over country shows selected however it is spelled.
  describe('country select', () => {
    const selectedCountries = (html) =>
      load(html)('#country option[selected]')
        .map((_, option) => load(option).text())
        .get()
    const countryOptions = (html) =>
      load(html)('#country option')
        .map((_, option) => load(option).text())
        .get()
    const SITE_ID = 900916

    const postLocation = (fields, cookie) =>
      server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: cookie ? { ...postHeaders, cookie } : postHeaders,
        payload: new URLSearchParams({
          ...Object.fromEntries(new URLSearchParams(VALID_PAYLOAD)),
          ...fields
        }).toString()
      })

    // The site's "Change" link seeds the wizard session from the saved site.
    async function sessionForSavedCountry(country) {
      const get = vi.spyOn(apiClient, 'get').mockResolvedValue({
        applicationId: APPLICATION_ID,
        applicationStatus: 'Started',
        overseasSites: {
          sectionStatus: 'InProgress',
          sites: [{ siteId: SITE_ID, siteName: 'Carried Over', country }]
        }
      })
      const entry = await server.inject({
        method: 'GET',
        url: `${SELECT_ORS_URL}/edit/${SITE_ID}`
      })
      get.mockRestore()
      expect(entry.statusCode).toBe(statusCodes.redirect)
      return cookiesFrom(entry)
    }

    async function pageForSavedCountry(country) {
      const { result } = await server.inject({
        method: 'GET',
        url: BASE_URL,
        headers: { cookie: await sessionForSavedCountry(country) }
      })
      return result
    }

    test.each([
      ['T\u00fcrkiye', 'Turkey'],
      ['Czechia', 'Czech Republic'],
      ['germany', 'Germany']
    ])('selects %s as the listed %s', async (saved, listed) => {
      const result = await pageForSavedCountry(saved)

      expect(selectedCountries(result)).toEqual([listed])
      expect(countryOptions(result)).not.toContain(saved)
    })

    test('adds a country that is not on the list as an option and selects it', async () => {
      const result = await pageForSavedCountry('Hong Kong')

      expect(selectedCountries(result)).toEqual(['Hong Kong'])
      expect(
        countryOptions(result).filter((c) => c === 'Hong Kong')
      ).toHaveLength(1)
    })

    test('keeps an unlisted country selected when the page is shown with errors', async () => {
      const cookie = await sessionForSavedCountry('Hong Kong')

      const { statusCode, result } = await postLocation(
        { addressLine1: '', country: 'Hong Kong' },
        cookie
      )

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(selectedCountries(result)).toEqual(['Hong Kong'])
      expect(result).not.toContain('Enter the country')
    })

    test('still offers the unlisted country it already had after a refused one', async () => {
      const cookie = await sessionForSavedCountry('Hong Kong')

      const { statusCode, result } = await postLocation({ country: '' }, cookie)

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(countryOptions(result)).toContain('Hong Kong')
      expect(selectedCountries(result)).toEqual([])
    })

    test('saves the site with the unlisted country it already had', async () => {
      const cookie = await sessionForSavedCountry('Hong Kong')

      const { statusCode, headers } = await postLocation(
        { country: 'Hong Kong' },
        cookie
      )

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(NEXT_URL)
    })

    test.each([
      ['a new site', null, 'T\u00fcrkiye'],
      ['a new site', null, 'germany'],
      ['a site with another unlisted country', 'Hong Kong', 'Macau']
    ])(
      'refuses a country that is not on the list for %s',
      async (_, saved, posted) => {
        const cookie = saved ? await sessionForSavedCountry(saved) : undefined

        const { statusCode, result } = await postLocation(
          { country: posted },
          cookie
        )

        expect(statusCode).toBe(statusCodes.badRequest)
        expectFieldError(result, 'country', 'Enter the country')
      }
    )

    test('selects nothing for a new site', async () => {
      const { result } = await server.inject({ method: 'GET', url: BASE_URL })

      expect(selectedCountries(result)).toEqual([])
    })
  })

  // RA-620: every limit mirrors the backend's validator, so the value one past
  // it is refused here, inline, rather than as a 400 at check-your-answers.
  describe('RA-620: backend length limits', () => {
    const limitPostHeaders = {
      'content-type': 'application/x-www-form-urlencoded'
    }
    const postForm = (fields) =>
      server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: limitPostHeaders,
        payload: new URLSearchParams(fields).toString()
      })

    const validFields = Object.fromEntries(new URLSearchParams(VALID_PAYLOAD))

    test.each([
      [
        'addressLine1',
        200,
        'Address line 1 must be 200 characters or less',
        'address-line1'
      ],
      [
        'addressLine2',
        200,
        'Address line 2 must be 200 characters or less',
        'address-line2'
      ],
      [
        'townOrCity',
        100,
        'Town or city must be 100 characters or less',
        'town-or-city'
      ]
    ])(
      '%s: accepts %i characters and refuses one more',
      async (field, max, message, fieldId) => {
        const atLimit = await postForm({
          ...validFields,
          [field]: 'a'.repeat(max)
        })
        expect(atLimit.statusCode).toBe(statusCodes.redirect)

        const overLimit = await postForm({
          ...validFields,
          [field]: 'a'.repeat(max + 1)
        })
        expect(overLimit.statusCode).toBe(statusCodes.badRequest)
        expect(overLimit.result).toContain('data-testid="error-summary"')
        expect(overLimit.result).toContain(message)
        expectFieldError(overLimit.result, fieldId, message)
      }
    )

    // RA-916: only a listed country, or the site's own, can be saved, so the
    // country limit shows only for a value over it.
    test('country: refuses 101 characters with the length message', async () => {
      const message = 'Country must be 100 characters or less'
      const overLimit = await postForm({
        ...validFields,
        country: 'a'.repeat(101)
      })
      expect(overLimit.statusCode).toBe(statusCodes.badRequest)
      expectFieldError(overLimit.result, 'country', message)
    })

    test('keeps the town or city "required" message ahead of the length rule', async () => {
      const { result } = await postForm({ ...validFields, townOrCity: '' })
      expect(result).toContain('Enter the town or city')
      expect(result).not.toContain(
        'Town or city must be 100 characters or less'
      )
    })
  })
})
