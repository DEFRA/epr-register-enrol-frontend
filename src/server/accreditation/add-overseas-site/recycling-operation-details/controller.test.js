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
import { ACCREDITATION_SESSION_KEYS } from '../../../common/constants/accreditationSessionKeys.js'
import { accreditationApiService } from '../../../common/helpers/accreditationApiService.js'
import {
  addOrsRecyclingOperationGetController,
  addOrsRecyclingOperationPostController
} from './controller.js'

const APPLICATION_ID = 'app-rod-001'
const BASE_URL = `/accreditation/add-overseas-site/${APPLICATION_ID}/recycling-operation-details`
const BACK_URL = `/accreditation/add-overseas-site/${APPLICATION_ID}/site-contact-details`
const NEXT_URL = `/accreditation/add-overseas-site/${APPLICATION_ID}/basel-convention-and-oecd-code`
const SELECT_ORS_URL = `/accreditation/select-overseas-sites/${APPLICATION_ID}`

function cookiesFrom(response) {
  const raw = response.headers['set-cookie']
  if (!raw) {
    return ''
  }
  return Array.isArray(raw)
    ? raw.map((c) => c.split(';')[0]).join('; ')
    : raw.split(';')[0]
}

function makeMockRequest(materialType, session = {}, payload) {
  return {
    path: BASE_URL,
    params: { applicationId: APPLICATION_ID },
    payload,
    yar: {
      get: vi.fn((key) => {
        if (key === ACCREDITATION_SESSION_KEYS.materialType) {
          return materialType
        }
        if (key === ACCREDITATION_SESSION_KEYS.addOverseasSite) {
          return session
        }
        return null
      }),
      set: vi.fn()
    }
  }
}

function makeMockH() {
  return {
    view: vi.fn((view, data) => ({ ...data, code: vi.fn(() => data) })),
    redirect: vi.fn((url) => url)
  }
}

describe('#addOrsRecyclingOperationController', () => {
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
        'What recycling operations are carried out at the site?'
      )
    })

    test('renders checkboxes, not radios', async () => {
      const { result } = await server.inject({
        method: 'GET',
        url: BASE_URL
      })

      expect(result).toContain('type="checkbox"')
      expect(result).not.toContain('type="radio"')
    })

    test('back link points to site-contact-details', async () => {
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

    test('pre-selects codes from session when returning via Back', async () => {
      const postResponse = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload: 'recyclingOperationCodes=R3&recyclingOperationCodes=R12'
      })
      expect(postResponse.statusCode).toBe(statusCodes.redirect)

      const { result } = await server.inject({
        method: 'GET',
        url: BASE_URL,
        headers: { cookie: cookiesFrom(postResponse) }
      })

      expect(result).toMatch(/value="R3"\s+checked/)
      expect(result).toMatch(/value="R12"\s+checked/)
    })

    test('returns 200 in Welsh locale', async () => {
      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: `/cy${BASE_URL}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain(
        '[Welsh] What recycling operations are carried out at the site?'
      )
    })
  })

  describe(`POST ${BASE_URL}`, () => {
    test('redirects to basel-convention-and-oecd-code when a valid single code is selected', async () => {
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload: 'recyclingOperationCodes=R3'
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
        payload: 'recyclingOperationCodes=R3'
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(SELECT_ORS_URL)
    })

    test('redirects and persists all codes when multiple checkboxes are selected', async () => {
      const postResponse = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload:
          'recyclingOperationCodes=R3&recyclingOperationCodes=R5&recyclingOperationCodes=R12'
      })

      expect(postResponse.statusCode).toBe(statusCodes.redirect)
      expect(postResponse.headers.location).toBe(NEXT_URL)

      const { result } = await server.inject({
        method: 'GET',
        url: BASE_URL,
        headers: {
          cookie: cookiesFrom(postResponse)
        }
      })

      expect(result).toMatch(/value="R3"\s+checked/)
      expect(result).toMatch(/value="R5"\s+checked/)
      expect(result).toMatch(/value="R12"\s+checked/)
    })

    test('returns 400 with error when no operation is selected', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload: ''
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="error-summary"')
      expect(result).toContain('Select at least one recycling operation')
      expect(result).toContain('id="recycling-operation-code-error"')
      expect(result).toContain(
        'aria-describedby="recycling-operation-code-error"'
      )
    })

    test('returns 400 with error when a code outside R3/R4/R5/R12/R13 is submitted', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: BASE_URL,
        headers: postHeaders,
        payload: 'recyclingOperationCodes=R7'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="error-summary"')
      expect(result).toContain('Select at least one recycling operation')
    })

    describe('RA-486 — R3/R4/R5 is mandatory, R12/R13 is optional', () => {
      test.each([['R12'], ['R13'], ['R12,R13']])(
        'returns 400 when only %s is selected (no R3/R4/R5 present), naming all three with no material',
        async (codesCsv) => {
          const payload = codesCsv
            .split(',')
            .map((c) => `recyclingOperationCodes=${c}`)
            .join('&')

          const { statusCode, result } = await server.inject({
            method: 'POST',
            url: BASE_URL,
            headers: postHeaders,
            payload
          })

          expect(statusCode).toBe(statusCodes.badRequest)
          expect(result).toContain('Select R3, R4 or R5')
        }
      )

      test.each([
        ['R3', 'R12'],
        ['R4', 'R13']
      ])(
        '%s alone, and %s alone with R12/R13 attached, are both allowed',
        async (codeA, codeB) => {
          const { statusCode, headers } = await server.inject({
            method: 'POST',
            url: BASE_URL,
            headers: postHeaders,
            payload: `recyclingOperationCodes=${codeA}&recyclingOperationCodes=${codeB}`
          })

          expect(statusCode).toBe(statusCodes.redirect)
          expect(headers.location).toBe(NEXT_URL)
        }
      )

      test('allows R3 alone with no R12/R13 present (R12/R13 are optional now)', async () => {
        const { statusCode, headers } = await server.inject({
          method: 'POST',
          url: BASE_URL,
          headers: postHeaders,
          payload: 'recyclingOperationCodes=R3'
        })

        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(NEXT_URL)
      })

      test('allows the full R3+R4+R5+R12+R13 combination', async () => {
        const { statusCode, headers } = await server.inject({
          method: 'POST',
          url: BASE_URL,
          headers: postHeaders,
          payload:
            'recyclingOperationCodes=R3&recyclingOperationCodes=R4&recyclingOperationCodes=R5&recyclingOperationCodes=R12&recyclingOperationCodes=R13'
        })

        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(NEXT_URL)
      })
    })
  })

  describe('materialType branching (unit)', () => {
    test.each([
      ['Aluminium', ['R4', 'R12', 'R13']],
      ['Fibre', ['R3', 'R5', 'R12', 'R13']],
      ['Glass', ['R5', 'R12', 'R13']],
      ['Paper', ['R3', 'R12', 'R13']],
      ['Plastic', ['R3', 'R12', 'R13']],
      ['Steel', ['R4', 'R12', 'R13']],
      ['Wood', ['R3', 'R12', 'R13']]
    ])(
      'shows only %s codes for materialType %s',
      async (materialType, expectedCodes) => {
        const mockH = makeMockH()
        const data = await addOrsRecyclingOperationGetController.handler(
          makeMockRequest(materialType),
          mockH
        )

        expect(data.options.map((o) => o.value).sort()).toEqual(
          [...expectedCodes].sort()
        )
      }
    )

    test('shows all codes when materialType is unset (graceful fallback)', async () => {
      const mockH = makeMockH()
      const data = await addOrsRecyclingOperationGetController.handler(
        makeMockRequest(null),
        mockH
      )

      expect(data.options.map((o) => o.value).sort()).toEqual(
        ['R3', 'R4', 'R5', 'R12', 'R13'].sort()
      )
    })

    test('re-displays only the new materialType codes after it changes, dropping stale selections', async () => {
      const mockH = makeMockH()
      const data = await addOrsRecyclingOperationGetController.handler(
        makeMockRequest('Wood', { recyclingOperationCodes: ['R4', 'R12'] }),
        mockH
      )

      expect(data.options.map((o) => o.value).sort()).toEqual(
        ['R3', 'R12', 'R13'].sort()
      )
      expect(data.options.find((o) => o.value === 'R12').checked).toBe(true)
    })

    test('POST rejects a code that is valid overall but not applicable to the current materialType', async () => {
      const mockH = makeMockH()
      const data = await addOrsRecyclingOperationPostController.handler(
        makeMockRequest('Wood', {}, { recyclingOperationCodes: 'R4' }),
        mockH
      )

      expect(mockH.redirect).not.toHaveBeenCalled()
      expect(data.error).toBeTruthy()
    })

    // RA-884: the message names only the material's own R3/R4/R5 codes.
    test.each([
      ['Plastic', 'Select R3'],
      ['Paper', 'Select R3'],
      ['Wood', 'Select R3'],
      ['Aluminium', 'Select R4'],
      ['Steel', 'Select R4'],
      ['Glass', 'Select R5'],
      ['Fibre', 'Select R3 or R5'],
      [null, 'Select R3, R4 or R5']
    ])(
      'POST with only R12 for materialType %s asks to "%s"',
      async (materialType, message) => {
        const mockH = makeMockH()
        const data = await addOrsRecyclingOperationPostController.handler(
          makeMockRequest(materialType, {}, { recyclingOperationCodes: 'R12' }),
          mockH
        )

        expect(mockH.redirect).not.toHaveBeenCalled()
        expect(data.error).toBe(message)
      }
    )

    test.each([
      ['Glass', 'Dewiswch R5'],
      ['Fibre', 'Dewiswch R3 neu R5'],
      [null, 'Dewiswch R3, R4 neu R5']
    ])(
      'POST in Welsh with only R13 for materialType %s asks to "%s"',
      async (materialType, message) => {
        const mockH = makeMockH()
        const data = await addOrsRecyclingOperationPostController.handler(
          {
            ...makeMockRequest(
              materialType,
              {},
              { recyclingOperationCodes: 'R13' }
            ),
            path: `/cy${BASE_URL}`
          },
          mockH
        )

        expect(data.error).toBe(message)
      }
    )

    test('POST accepts a code that is applicable to the current materialType', async () => {
      const mockH = makeMockH()
      await addOrsRecyclingOperationPostController.handler(
        makeMockRequest('Wood', {}, { recyclingOperationCodes: 'R3' }),
        mockH
      )

      expect(mockH.redirect).toHaveBeenCalledWith(NEXT_URL)
    })
  })
})
