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

const APP = 'a26000000000000000050018'
const BASE = `/accreditation/manage-overseas-sites/${APP}`
// RA-425's Manage overseas reprocessing sites page for makeView()'s
// accreditation, where the journey starts and returns.
const MANAGE = '/manage/50018/R26EX0500180001PL/Plastic/overseas-sites'

function siteEntry(overrides = {}) {
  return {
    siteId: 900182,
    orsId: '002',
    accreditationStatus: 'Registered',
    pendingRequestId: null,
    pendingRequestStatus: null,
    lockedFields: ['country', 'coordinates', 'operationCodes'],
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
      repatriatedLoads: 'Returned'
    },
    ...overrides
  }
}

function requestSite(overrides = {}) {
  return {
    siteId: 900182,
    orsId: '002',
    siteName: 'Denmark PR',
    answers: {},
    effective: {
      country: 'Denmark',
      coordinates: '55.1, 10.2',
      operationCodes: ['R3'],
      conditionsOfExport: null
    },
    besEvidenceRequired: true,
    besEvidence: null,
    missingFields: ['conditionsOfExport', 'besEvidence'],
    isComplete: false,
    itemId: '6f1c2d0e-0000-4000-8000-000000900182',
    changeType: 'add-overseas-site',
    status: 'InProgress',
    validFrom: null,
    withdrawnAt: null,
    ...overrides
  }
}

// The backend's charge for n sites (pence).
function chargeOf(n) {
  return {
    chargeableSites: n,
    chargePerSitePence: 32800,
    totalPence: n * 32800
  }
}

function makeView({ sites, active, requests } = {}) {
  const activeRequest =
    active === null
      ? null
      : {
          requestId: 'req-1',
          changeType: 'add-overseas-site',
          status: 'InProgress',
          sites: active ?? [requestSite()],
          isComplete: (active ?? [requestSite()]).every((s) => s.isComplete),
          charge: chargeOf((active ?? [requestSite()]).length),
          tonnageBandUpgrade: null
        }
  return {
    // ReEx's id, as the backend sends it; /manage takes the number.
    organisationId: 'reex-org-50018',
    applicationId: APP,
    registrationId: 'aaa000000000000000050018',
    registrationReference: 'R26EX0500180001PL',
    materialType: 'Plastic',
    accreditationReference: 'A26EX0500180001PL',
    year: 2026,
    sites: sites ?? [
      siteEntry({
        siteId: 900181,
        orsId: '001',
        accreditationStatus: 'Accredited',
        site: { siteName: 'Rotterdam Recycling', country: 'Netherlands' }
      }),
      siteEntry({
        pendingRequestStatus: active === null ? null : 'InProgress'
      }),
      siteEntry({
        siteId: 900184,
        orsId: '004',
        lockedFields: ['country'],
        site: { siteName: 'Bergen factory', country: 'Norway' }
      })
    ],
    activeRequest,
    requests: requests ?? (activeRequest ? [activeRequest] : []),
    pendingOrsIds: active === null ? [] : ['002']
  }
}

function mockGet(view, application = {}) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (endpoint) => {
    if (endpoint.startsWith('/api/v1/accreditation-changes/')) {
      return view
    }
    return {
      applicationId: APP,
      orgId: 50018,
      material: 'plastic',
      wasteProcessingType: 'exporter',
      applicationStatus: 'Approved',
      ...application
    }
  })
}

const WITH_FILE = {
  besEvidence: { besEvidenceUploads: [{ fileId: 'f1', filename: 'bes.pdf' }] }
}

function apiError(status, response) {
  return Object.assign(new Error(`HTTP ${status}`), { status, response })
}

describe('#manageOverseasSites (RA-492)', () => {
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

  // RA-492 pages are in-year changes, so behind RA-425's flag.
  test.each([
    ['GET', `${BASE}/requests`],
    ['POST', `${BASE}/sites/900182`],
    ['GET', `/cy${BASE}/add/900182`]
  ])('%s %s is 404 while in-year changes are off', async (method, url) => {
    vi.restoreAllMocks()
    setFeatureFlag('inYearChangesEnabled', false)
    const get = vi.spyOn(apiClient, 'get')
    const { statusCode } = await server.inject({ method, url })
    expect(statusCode).toBe(statusCodes.notFound)
    expect(get).not.toHaveBeenCalled()
  })

  describe('Add to accreditation', () => {
    test('AC01: POST adds the registered site to the draft and opens its summary', async () => {
      const post = vi.spyOn(apiClient, 'post').mockResolvedValue({})
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/sites/900182`
      })

      expect(post).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(
            `/accreditation-changes/[^/]+/${APP}/requests/current/sites$`
          )
        ),
        { siteId: 900182 }
      )
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(`${BASE}/add/900182`)
    })

    test('AC09: a site the backend refuses (accredited, submitted, or the draft sites fixed by an earlier send) goes back to the list', async () => {
      mockGet(makeView())
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(409))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/sites/900182`
      })
      expect(headers.location).toBe(MANAGE)
    })

    test('summary: locked fields have no action, never-filled fields say Add information', async () => {
      mockGet(makeView())
      const { statusCode, result } = await server.inject(`${BASE}/add/900182`)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('Add to accreditation: Denmark PR (002)')
      for (const row of ['location', 'coordinates', 'recycling-operation']) {
        expect(result).toContain(`data-testid="row-${row}"`)
        expect(result).not.toContain(`data-testid="row-${row}-action"`)
      }
      for (const row of ['site-name', 'contact-name', 'basel-codes']) {
        expect(result).not.toContain(`data-testid="row-${row}-action"`)
      }
      expect(result).toContain('data-testid="row-conditions-of-export-missing"')
      expect(result).toMatch(
        /data-testid="row-conditions-of-export-action">Add information/
      )
      expect(result).toContain(`href="${BASE}/add/900182/conditions-of-export"`)
      expect(result).toMatch(
        /data-testid="row-bes-evidence-action">Add information/
      )
      expect(result).toContain('Ejbyvvej, Denmark')
      // The Cancel link button inherits its font from its form.
      expect(
        cheerio
          .load(result)('[data-testid="cancel-link"]')
          .closest('form')
          .hasClass('govuk-body')
      ).toBe(true)
    })

    test('a backend failure adding a site is not hidden', async () => {
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(500))
      const { statusCode } = await server.inject({
        method: 'POST',
        url: `${BASE}/sites/900182`
      })
      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('summary: each uploaded BES file is listed with a Delete button', async () => {
      mockGet(makeView({ active: [requestSite(WITH_FILE)] }))
      const { result } = await server.inject(`${BASE}/add/900182`)
      expect(result).toMatch(/data-testid="filename-f1">bes.pdf/)
      expect(result).toContain(
        `action="${BASE}/add/900182/bes-evidence/f1/delete"`
      )
      expect(result).toContain('data-testid="delete-file-button-f1"')
      expect(result).toMatch(/data-testid="row-bes-evidence-action">Change/)
    })

    function viewWithHeldFiles(active) {
      return makeView({
        active,
        sites: [
          siteEntry({
            pendingRequestStatus: 'InProgress',
            site: {
              ...siteEntry().site,
              besEvidence: {
                besEvidenceUploads: [{ fileId: 'h1', filename: 'held.pdf' }]
              }
            }
          })
        ]
      })
    }

    test('summary: the site’s existing BES files are listed first, without a Delete button', async () => {
      mockGet(viewWithHeldFiles([requestSite(WITH_FILE)]))
      const { result } = await server.inject(`${BASE}/add/900182`)
      expect(result).toMatch(
        /data-testid="filename-h1">held\.pdf[\s\S]*data-testid="filename-f1">bes\.pdf/
      )
      expect(result).not.toContain('data-testid="delete-file-form-h1"')
      expect(result).not.toContain('/bes-evidence/h1/delete')
      expect(result).toContain('data-testid="delete-file-button-f1"')
      expect(result).toMatch(/data-testid="row-bes-evidence-action">Change/)
      expect(result).not.toContain('data-testid="row-bes-evidence-missing"')
    })

    test('summary: a request file the site already holds is listed once, without a Delete button', async () => {
      mockGet(
        viewWithHeldFiles([
          requestSite({
            besEvidence: {
              besEvidenceUploads: [{ fileId: 'h1', filename: 'held.pdf' }]
            }
          })
        ])
      )
      const { result } = await server.inject(`${BASE}/add/900182`)
      expect(result.match(/data-testid="filename-h1"/g)).toHaveLength(1)
      expect(result).not.toContain('data-testid="delete-file-form-h1"')
    })

    test('summary: with only the site’s files and evidence still required, the row lists them and is missing', async () => {
      mockGet(viewWithHeldFiles([requestSite()]))
      const { result } = await server.inject(`${BASE}/add/900182`)
      expect(result).toMatch(/data-testid="filename-h1">held\.pdf/)
      expect(result).toContain('data-testid="row-bes-evidence-missing"')
      expect(result).toMatch(
        /data-testid="row-bes-evidence-action">Add information/
      )
    })

    test('summary: with only the site’s files and no evidence required, the row lists them and is not missing', async () => {
      mockGet(
        viewWithHeldFiles([
          requestSite({ besEvidenceRequired: false, missingFields: [] })
        ])
      )
      const { result } = await server.inject(`${BASE}/add/900182`)
      expect(result).toMatch(/data-testid="filename-h1">held\.pdf/)
      expect(result).not.toContain('data-testid="row-bes-evidence-missing"')
    })

    // 3bb.49: a site the backend refused at submit for its BES files, linked
    // from the requests page, shows the upload page's message on the row.
    test.each([
      [
        'maxFiles',
        'You can only upload a maximum of 10 files as evidence of broadly equivalent standards.'
      ],
      [
        'duplicateFilename',
        'A file with this name has already been uploaded. Please rename the file so that each uploaded document has a unique filename'
      ]
    ])(
      "summary: reason=%s shows that refusal's message on the BES evidence row",
      async (reason, message) => {
        mockGet(makeView({ active: [requestSite(WITH_FILE)] }))
        const { statusCode, result } = await server.inject(
          `${BASE}/add/900182?reason=${reason}`
        )
        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="error-bes-evidence"')
        expect(result).toMatch(
          new RegExp(
            `data-testid="row-bes-evidence-error">[\\s\\S]*?${message.replace('.', '\\.')}`
          )
        )
      }
    )

    test('summary: an unknown reason shows no error', async () => {
      mockGet(makeView({ active: [requestSite(WITH_FILE)] }))
      const { result } = await server.inject(`${BASE}/add/900182?reason=other`)
      expect(result).not.toContain('data-testid="error-summary"')
    })

    test('removing a BES file deletes it from the request and returns to the summary', async () => {
      mockGet(makeView({ active: [requestSite(WITH_FILE)] }))
      const del = vi.spyOn(apiClient, 'delete').mockResolvedValue({})
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/bes-evidence/f1/delete`
      })
      expect(del).toHaveBeenCalledWith(
        expect.stringMatching(
          /\/requests\/current\/sites\/900182\/bes-evidence\/files\/f1$/
        )
      )
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(`${BASE}/add/900182`)
    })

    test('removing a BES file that has already gone returns to the summary', async () => {
      mockGet(makeView({ active: [requestSite(WITH_FILE)] }))
      vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(404))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/bes-evidence/f1/delete`
      })
      expect(headers.location).toBe(`${BASE}/add/900182`)
    })

    test('a failed BES file removal stays on the summary with the evidence page error', async () => {
      mockGet(makeView({ active: [requestSite(WITH_FILE)] }))
      vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(500))
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/bes-evidence/f1/delete`
      })
      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="error-bes-evidence"')
      expect(result).toContain(
        'Sorry, there was a problem deleting the file. Please try again.'
      )
      expect(result).toContain('data-testid="delete-file-button-f1"')
    })

    test('removing a BES file for a site not in the draft returns to the list', async () => {
      mockGet(makeView({ active: null }))
      const del = vi.spyOn(apiClient, 'delete')
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/bes-evidence/f1/delete`
      })
      expect(del).not.toHaveBeenCalled()
      expect(headers.location).toBe(MANAGE)
    })

    test('summary: a site without a country shows Missing information on the location row', async () => {
      const view = makeView({
        active: [requestSite({ effective: { country: null } })]
      })
      view.sites[1].lockedFields = []
      mockGet(view)
      const { result } = await server.inject(`${BASE}/add/900182`)
      expect(result).toContain('data-testid="row-location-missing"')
      expect(result).toMatch(
        /data-testid="row-location-action">Add information/
      )
    })

    // RA-697: an operator-entered ORS's siteAddress already ends with its
    // country.
    test('summary: the location row names the request country once', async () => {
      const view = makeView({
        active: [requestSite({ effective: { country: 'Germany' } })]
      })
      view.sites[1].site.siteAddress = 'Ejbyvvej, Denmark'
      mockGet(view)
      const { result } = await server.inject(`${BASE}/add/900182`)

      expect(result).toMatch(
        /data-testid="row-location-value">\s*Ejbyvvej, Germany\s*</
      )
    })

    test('summary: a field the operator filled in this request says Change', async () => {
      mockGet(
        makeView({
          active: [
            requestSite({
              answers: { conditionsOfExport: false },
              effective: {
                country: 'Denmark',
                coordinates: '55.1, 10.2',
                operationCodes: ['R3'],
                conditionsOfExport: false
              },
              besEvidenceRequired: false,
              missingFields: [],
              isComplete: true
            })
          ]
        })
      )
      const { result } = await server.inject(`${BASE}/add/900182`)

      expect(result).toMatch(
        /data-testid="row-conditions-of-export-action">Change/
      )
      expect(result).toMatch(
        /data-testid="row-conditions-of-export-value">\s*No\s*</
      )
      expect(result).not.toContain('data-testid="row-bes-evidence"')
    })

    test('AC02: Continue with missing information stays on the summary and identifies each field', async () => {
      mockGet(makeView())
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182`
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="error-summary"')
      expect(result).toContain('data-testid="error-conditions-of-export"')
      expect(result).toContain('href="#row-conditions-of-export"')
      expect(result).toContain('data-testid="error-bes-evidence"')
      expect(result).toContain('data-testid="row-bes-evidence-error"')
      expect(result).toContain(
        'Add whether the site meets the conditions of export'
      )
    })

    test('Continue with complete information goes to the accreditation requests', async () => {
      mockGet(
        makeView({
          active: [requestSite({ missingFields: [], isComplete: true })]
        })
      )
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182`
      })
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(`${BASE}/requests`)
    })

    test('AC09: the summary of a site not in the draft (e.g. submitted) redirects to the list', async () => {
      mockGet(
        makeView({
          active: null,
          sites: [siteEntry({ pendingRequestStatus: 'Submitted' })]
        })
      )
      const { statusCode, headers } = await server.inject(`${BASE}/add/900182`)
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(MANAGE)
    })

    test('Cancel of a site already gone from the draft still returns to the list', async () => {
      mockGet(makeView())
      vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(404))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/cancel`
      })
      expect(headers.location).toBe(MANAGE)
    })

    test('Cancel of a site fixed by an earlier send to the regulator returns to the list', async () => {
      mockGet(makeView())
      vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(409))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/cancel`
      })
      expect(headers.location).toBe(MANAGE)
    })

    test('a backend failure on Cancel is not hidden', async () => {
      vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(500))
      const { statusCode } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/cancel`
      })
      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('Continue on a site not in the draft returns to the list', async () => {
      mockGet(makeView({ active: null }))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182`
      })
      expect(headers.location).toBe(MANAGE)
    })

    test('Cancel removes the site from the draft', async () => {
      mockGet(makeView())
      const del = vi.spyOn(apiClient, 'delete').mockResolvedValue({})
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/cancel`
      })
      expect(del).toHaveBeenCalledWith(
        expect.stringMatching(/\/requests\/current\/sites\/900182$/)
      )
      expect(headers.location).toBe(MANAGE)
    })
  })

  describe('Add information steps', () => {
    test('a locked step redirects to the summary', async () => {
      mockGet(makeView())
      const { statusCode, headers } = await server.inject(
        `${BASE}/add/900182/recycling-operation`
      )
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(`${BASE}/add/900182`)
    })

    test('location shows a locked country as text and only patches coordinates', async () => {
      const view = makeView({
        active: [
          requestSite({
            siteId: 900184,
            orsId: '004',
            effective: { country: 'Norway' }
          })
        ]
      })
      view.sites[2].pendingRequestStatus = 'InProgress'
      mockGet(view)
      const page = await server.inject(`${BASE}/add/900184/location`)
      expect(page.result).toContain('data-testid="locked-country"')
      expect(page.result).not.toContain('data-testid="country-input"')
      expect(page.result).toContain('data-testid="coordinates-input"')

      const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900184/location`,
        payload: { country: 'France', coordinates: '59.913900, 10.752200' }
      })
      expect(patch).toHaveBeenCalledWith(
        expect.stringMatching(/\/requests\/current\/sites\/900184$/),
        { coordinates: '59.913900, 10.752200' }
      )
      expect(headers.location).toBe(`${BASE}/add/900184`)
    })

    test('location validates coordinates with the add-overseas-site rules', async () => {
      const view = makeView({
        active: [requestSite({ siteId: 900184, orsId: '004' })]
      })
      mockGet(view)
      const patch = vi.spyOn(apiClient, 'patch')
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900184/location`,
        payload: { coordinates: '' }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="error-summary"')
      expect(patch).not.toHaveBeenCalled()
    })

    test('conditions of export renders the add-overseas-site page and patches the answer', async () => {
      mockGet(makeView())
      const page = await server.inject(
        `${BASE}/add/900182/conditions-of-export`
      )
      expect(page.statusCode).toBe(statusCodes.ok)
      expect(page.result).toContain(`href="${BASE}/add/900182"`)

      const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/conditions-of-export`,
        payload: { conditionsOfExport: 'no' }
      })
      expect(patch).toHaveBeenCalledWith(expect.any(String), {
        conditionsOfExport: false
      })
      expect(headers.location).toBe(`${BASE}/add/900182`)
    })

    test('conditions of export requires an answer', async () => {
      mockGet(makeView())
      const { statusCode } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/conditions-of-export`,
        payload: {}
      })
      expect(statusCode).toBe(statusCodes.badRequest)
    })

    test('conditions of export refused without a named field stays on the page with a general message', async () => {
      mockGet(makeView())
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(400, JSON.stringify({ title: 'Bad request' }))
      )
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/conditions-of-export`,
        payload: { conditionsOfExport: 'yes' }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain(
        'This information could not be saved. Check it and try again.'
      )
    })

    test('recycling operation shows the backend rejection on the page', async () => {
      const view = makeView({
        active: [requestSite({ siteId: 900184, orsId: '004' })]
      })
      mockGet(view)
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(
          400,
          JSON.stringify({ errors: { OperationCodes: ['Not allowed'] } })
        )
      )
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900184/recycling-operation`,
        payload: { recyclingOperationCodes: ['R3'] }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Not allowed')
    })

    test('BES evidence renders the upload page and save-and-come-back returns to the summary', async () => {
      mockGet(makeView())
      const page = await server.inject(`${BASE}/add/900182/bes-evidence`)
      expect(page.statusCode).toBe(statusCodes.ok)
      expect(page.result).toContain('data-testid="upload-form"')

      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/bes-evidence`,
        payload: { action: 'saveAndComeLater' }
      })
      expect(headers.location).toBe(`${BASE}/add/900182`)
    })

    test('BES evidence without a file is rejected', async () => {
      mockGet(makeView())
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/bes-evidence`,
        payload: { action: 'uploadFile' }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="file-error"')
    })
  })

  describe('Accreditation requests', () => {
    test('returns 404 when the application is not a granted exporter accreditation', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(apiError(409))
      const { statusCode } = await server.inject(`${BASE}/requests`)
      expect(statusCode).toBe(statusCodes.notFound)
    })

    // RA-697: the backend lists a granted reprocessor's change requests, with
    // no sites; there is still nothing for this journey to add to.
    test('returns 404 for a granted reprocessor accreditation (no sites)', async () => {
      mockGet(makeView({ sites: [], active: null }))
      const { statusCode } = await server.inject(`${BASE}/requests`)
      expect(statusCode).toBe(statusCodes.notFound)
    })

    test('returns 404 for a view with no sites list', async () => {
      const { sites: _sites, ...view } = makeView({ active: null })
      mockGet(view)
      const { statusCode } = await server.inject(`${BASE}/requests`)
      expect(statusCode).toBe(statusCodes.notFound)
    })

    test('a backend failure loading the request is not hidden', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(apiError(500))
      const { statusCode } = await server.inject(`${BASE}/requests`)
      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('AC03/AC04/AC10: lists the draft sites, the per-ORS charge and total, and Add another request', async () => {
      mockGet(
        makeView({
          active: [
            requestSite({ isComplete: true }),
            requestSite({
              siteId: 900184,
              orsId: '004',
              siteName: 'Bergen factory',
              isComplete: true
            })
          ]
        })
      )
      const { statusCode, result } = await server.inject(`${BASE}/requests`)

      expect(statusCode).toBe(statusCodes.ok)
      // RA-717 (Figma "Request"): the application, its status, each row's
      // charge and the charge per new ORS, in whole pounds.
      expect(result).toMatch(
        /data-testid="page-heading">In year change application</
      )
      expect(result).toMatch(/data-testid="request-status">In progress</)
      expect(result).toContain('data-testid="request-row-002"')
      expect(result).toContain('data-testid="request-row-004"')
      expect(result).toMatch(
        /data-testid="request-type-002">Accreditation: new ORS</
      )
      expect(result).toMatch(/data-testid="request-charge-002">£328</)
      expect(result).toContain(
        'Each new overseas reprocessing site that you add to your 2026 accreditation for plastic (A26EX0500180001PL) is charged at £328.'
      )
      expect(result).toContain(
        'Payment details will be given after the application is submitted to the regulator.'
      )
      expect(result).toMatch(/data-testid="charge-total">£656</)
      expect(result).toMatch(
        /data-testid="add-another-request">Add to this application</
      )
      // RA-814: the first page of the combined table, with no page or anchor.
      expect(result).toMatch(
        new RegExp(`href="${MANAGE}"[^>]*data-testid="add-another-request"`)
      )
      expect(result).not.toContain('#registered')
      expect(result).toContain(`href="${BASE}/add/900184"`)
    })

    test('names each site country once in its address line', async () => {
      const view = makeView()
      view.sites[1].site.siteAddress = 'Ejbyvvej, Denmark'
      mockGet(view)
      const { result } = await server.inject(`${BASE}/requests`)

      expect(result).toMatch(
        /data-testid="request-site-name-002">[\s\S]*?<span[^>]*>Ejbyvvej, Denmark<\/span>/
      )
    })

    test('Continue with an incomplete site stays on the page and names it', async () => {
      mockGet(makeView())
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/requests`
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="error-request-002"')
      expect(result).toContain('Denmark PR (002) is missing information')
    })

    test('Continue with a complete request goes to the declaration', async () => {
      mockGet(makeView({ active: [requestSite({ isComplete: true })] }))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/requests`
      })
      expect(headers.location).toBe(`${BASE}/declaration`)
    })

    test('Continue with no draft returns to the list', async () => {
      mockGet(makeView({ active: null }))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/requests`
      })
      expect(headers.location).toBe(MANAGE)
    })

    test('with no draft there is nothing to continue', async () => {
      mockGet(makeView({ active: null }))
      const { result } = await server.inject(`${BASE}/requests`)
      expect(result).toContain('data-testid="no-requests"')
      expect(result).not.toContain('data-testid="continue-button"')
    })

    // 3bb.49: sites the backend refused at submit for their BES files.
    test('names each site refused at submit for its BES files, linking to its summary', async () => {
      mockGet(
        makeView({
          active: [
            requestSite({ isComplete: true }),
            requestSite({
              siteId: 900184,
              orsId: '004',
              siteName: 'Bergen factory',
              isComplete: true
            })
          ]
        })
      )
      const { statusCode, result } = await server.inject(
        `${BASE}/requests?maxFiles=900182&duplicateFilename=900184,999999`
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain(
        `href="${BASE}/add/900182?reason=maxFiles" data-testid="error-request-002-maxFiles">You can only upload a maximum of 10 files as evidence of broadly equivalent standards.`
      )
      expect(result).toContain(
        `href="${BASE}/add/900184?reason=duplicateFilename" data-testid="error-request-004-duplicateFilename">A file with this name has already been uploaded. Please rename the file so that each uploaded document has a unique filename`
      )
      expect(result).not.toContain('999999')
    })

    test('a site refused for both reasons gets an error for each, with distinct test ids', async () => {
      mockGet(makeView({ active: [requestSite({ isComplete: true })] }))
      const { result } = await server.inject(
        `${BASE}/requests?maxFiles=900182&duplicateFilename=900182`
      )

      expect(result).toContain('data-testid="error-request-002-maxFiles"')
      expect(result).toContain(
        'data-testid="error-request-002-duplicateFilename"'
      )
    })
  })

  describe('Declaration and payment', () => {
    test('AC05: the existing declaration page is shown for a complete request', async () => {
      mockGet(makeView({ active: [requestSite({ isComplete: true })] }))
      const { statusCode, result } = await server.inject(`${BASE}/declaration`)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="declaration-bullets"')
      expect(result).toContain('data-testid="full-name-input"')
    })

    test('the declaration is not reachable while the request is incomplete', async () => {
      mockGet(makeView())
      const { headers } = await server.inject(`${BASE}/declaration`)
      expect(headers.location).toBe(`${BASE}/requests`)
    })

    test('the declaration requires a name and job title', async () => {
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { submitAction: 'submit' }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="full-name-error"')
    })

    test('AC07: confirming submits the request and shows the payment page', async () => {
      mockGet(makeView())
      const post = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue({ charge: chargeOf(1) })
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(post).toHaveBeenCalledWith(
        expect.stringMatching(/\/requests\/current\/submit$/),
        expect.objectContaining({
          fullName: 'Jane Smith',
          jobTitle: 'Director',
          // The reference the payment page shows (England exporter, org 50018).
          paymentReference: 'PR/PK/EXP/50018'
        }),
        { timeout: 20000 }
      )
      expect(headers.location).toBe(`${BASE}/pay`)
    })

    test('a submit that lost to a concurrent submit (409) returns to the list', async () => {
      mockGet(makeView())
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(409))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(headers.location).toBe(MANAGE)
    })

    test('a submit with no draft (already submitted) returns to the list', async () => {
      mockGet(makeView())
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(404))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(headers.location).toBe(MANAGE)
    })

    test('a submit refused for BES files goes back to the requests page naming each site', async () => {
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        apiError(
          422,
          JSON.stringify({
            errors: {
              'sites[900182].besEvidenceMaxFiles': ['max'],
              'sites[900182].besEvidenceDuplicateFilename': ['dup'],
              'sites[900184].besEvidenceDuplicateFilename': ['dup'],
              'sites[900185].conditionsOfExport': ['missing']
            }
          })
        )
      )
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(headers.location).toBe(
        `${BASE}/requests?maxFiles=900182&duplicateFilename=900182%2C900184`
      )
    })

    test('an incomplete request at submit goes back to the requests page', async () => {
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(422))
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(headers.location).toBe(`${BASE}/requests`)
    })

    test('a failed submit keeps the operator on the declaration with an error', async () => {
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(503))
      const { statusCode } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('save and come back later returns to the manage page', async () => {
      mockGet(makeView())
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { submitAction: 'saveAndComeLater' }
      })
      expect(headers.location).toBe(MANAGE)
    })

    test('AC03/AC04: the payment page charges £328 per submitted ORS and no tonnage fee', async () => {
      const submitted = {
        requestId: 'req-1',
        changeType: 'add-overseas-site',
        status: 'Submitted',
        submittedBy: { fullName: 'Jane Smith', email: 'jane@example.com' },
        sites: [requestSite(), requestSite({ siteId: 900184, orsId: '004' })],
        charge: chargeOf(2)
      }
      mockGet(makeView({ active: null, requests: [submitted] }))
      const { statusCode, result } = await server.inject(`${BASE}/payment`)

      expect(statusCode).toBe(statusCodes.ok)
      // Figma V2 "Pay by bank transfer": the regulator's bank details only.
      expect(result).toContain('Pay by bank transfer')
      expect(result).toMatch(/data-testid="bank-amount">£656</)
      // Figma: the regulator's details, how long transfers take, and who to contact.
      expect(result).toContain('Regulator’s bank details')
      expect(result).toContain('Bank transfers can take 3 to 5 working days.')
      expect(result).toMatch(
        /data-testid="contact-regulator-name">Environment Agency</
      )
      expect(result).toContain(
        'Email: packagingnotifications@environment-agency.gov.uk'
      )
      expect(result).toMatch(/data-testid="return-home">Return to home page</)
      expect(result).not.toMatch(/accreditation for Plastic/)
      expect(result).not.toContain('jane@example.com')
    })

    test.each([
      [
        'the first choice of how to pay',
        'from=pay',
        `${BASE}/pay?request=req-1`
      ],
      [
        'the page GOV.UK Pay returned to',
        'from=return&token=test-return-token-0000000000000000000000',
        `${BASE}/payment/return/test-return-token-0000000000000000000000`
      ],
      ['the resumed choice', '', `${BASE}/pay?request=req-1&resume=1`],
      [
        'somewhere it does not know',
        'from=return&token=x',
        `${BASE}/pay?request=req-1&resume=1`
      ]
    ])('the bank transfer page goes back to %s', async (_, query, back) => {
      mockGet(
        makeView({
          active: null,
          requests: [
            {
              requestId: 'req-1',
              changeType: 'add-overseas-site',
              status: 'Submitted',
              submittedBy: { fullName: 'Jane Smith' },
              sites: [requestSite()],
              charge: chargeOf(1)
            }
          ]
        })
      )
      const { result } = await server.inject(`${BASE}/payment?${query}`)
      expect(
        cheerio.load(result)('[data-testid="back-link"]').attr('href')
      ).toBe(back)
    })

    test('the bank transfer page goes back to the dashboard when sent straight from the declaration, with no choice to go back to', async () => {
      mockGet(
        makeView({
          active: null,
          requests: [
            {
              requestId: 'req-1',
              changeType: 'add-overseas-site',
              status: 'Submitted',
              submittedBy: { fullName: 'Jane Smith' },
              sites: [requestSite()],
              charge: chargeOf(1)
            }
          ]
        })
      )
      const { result } = await server.inject(`${BASE}/payment?from=submitted`)
      const $ = cheerio.load(result)
      const back = $('[data-testid="back-link"]').attr('href')
      expect(back).toBe($('[data-testid="return-home"]').attr('href'))
      expect(back).toMatch(/^\/manage\/[^/]+\/R26EX0500180001PL\/Plastic$/)
    })

    // RA-697: a newer submitted tonnage band upgrade is not this payment.
    test('the payment page charges the latest submitted ORS request, not a tonnage one', async () => {
      const tonnage = {
        requestId: 'req-tonnage',
        changeType: 'upgrade-tonnage-band',
        status: 'Submitted',
        sites: [],
        charge: chargeOf(0),
        tonnageBandUpgrade: { status: 'Submitted', requestedBand: 'UpTo5000' }
      }
      const ors = {
        requestId: 'req-1',
        changeType: 'add-overseas-site',
        status: 'Submitted',
        submittedBy: { fullName: 'Jane Smith' },
        sites: [requestSite()],
        charge: chargeOf(1),
        tonnageBandUpgrade: null
      }
      mockGet(makeView({ active: null, requests: [tonnage, ors] }))
      const { statusCode, result } = await server.inject(`${BASE}/payment`)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(/data-testid="bank-amount">£328</)
    })

    test('the payment page redirects when nothing has been submitted', async () => {
      mockGet(makeView())
      const { headers } = await server.inject(`${BASE}/payment`)
      expect(headers.location).toBe(MANAGE)
    })
  })

  describe('RA-682: ORS updates on the requests and declaration pages', () => {
    const update = requestSite({
      siteId: 900181,
      orsId: '001',
      siteName: 'Rotterdam Recycling',
      changeType: 'update-overseas-site',
      missingFields: [],
      isComplete: true
    })

    function viewWith(active) {
      const view = makeView({ active })
      view.activeRequest.charge = chargeOf(
        active.filter((s) => s.changeType !== 'update-overseas-site').length
      )
      return view
    }

    test('an update is listed as an ORS update, opens its details and can be removed', async () => {
      mockGet(
        viewWith([update, requestSite({ isComplete: true, missingFields: [] })])
      )
      const { result } = await server.inject(`${BASE}/requests`)

      expect(result).toMatch(/data-testid="request-type-001">ORS update</)
      expect(result).toMatch(
        /data-testid="request-type-002">Accreditation: new ORS</
      )
      expect(result).toContain(
        `href="${BASE}/update/900181" data-testid="request-view-001"`
      )
      expect(result).toContain(`action="${BASE}/update/900181/cancel"`)
      expect(result).not.toContain('data-testid="request-remove-002"')
      expect(result).toContain('data-testid="charge-inset"')
    })

    // RA-676: a withdrawal is listed as one, opens its confirmation page, can be
    // removed, and adds no charge.
    test('a withdrawal is listed as an ORS withdrawal, opens its page and can be removed', async () => {
      const withdrawal = {
        ...update,
        changeType: 'withdraw-overseas-site'
      }
      // As the backend sends it: only an add is charged.
      const view = viewWith([withdrawal])
      view.activeRequest.charge = chargeOf(0)
      mockGet(view)
      const { result } = await server.inject(`${BASE}/requests`)

      expect(result).toMatch(
        /data-testid="request-type-001">Accreditation: ORS withdraw</
      )
      expect(result).toContain(
        `href="${BASE}/withdraw/900181" data-testid="request-view-001"`
      )
      expect(result).toContain(`action="${BASE}/update/900181/cancel"`)
      expect(result).not.toContain('data-testid="charge-inset"')
    })

    test('each row shows its own charge: a new ORS its per-site charge, an update - (Figma)', async () => {
      mockGet(
        viewWith([update, requestSite({ isComplete: true, missingFields: [] })])
      )
      const { result } = await server.inject(`${BASE}/requests`)
      const $ = cheerio.load(result)

      expect(
        $('[data-testid="requests-table"] th')
          .map((_, el) => $(el).text().trim())
          .get()
      ).toEqual(['ORS', 'Application type', 'Charge', 'Action'])
      expect($('[data-testid="request-charge-001"]').text()).toBe('-')
      expect($('[data-testid="request-charge-002"]').text()).toBe('£328')
    })

    test('AC05: a request of updates only shows no charge', async () => {
      mockGet(viewWith([update]))
      const { result } = await server.inject(`${BASE}/requests`)
      expect(result).not.toContain('data-testid="charge-inset"')
    })

    test('an incomplete update at Continue links to its details page', async () => {
      mockGet(
        viewWith([{ ...update, isComplete: false, missingFields: ['changes'] }])
      )
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/requests`
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain(`href="${BASE}/update/900181"`)
    })

    // The reference always goes; the backend keeps it only for a charged request.
    test('AC05/AC06: a submitted request with nothing to pay goes to the confirmation', async () => {
      mockGet(viewWith([update]))
      const post = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue({ charge: chargeOf(0) })
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })

      const [url, body] = post.mock.calls[0]
      expect(url).toMatch(/requests\/current\/submit$/)
      expect(body.paymentReference).toBe('PR/PK/EXP/50018')
      expect(headers.location).toBe(`${BASE}/submitted`)
    })

    test('a submitted request with an add goes to the payment page', async () => {
      vi.spyOn(apiClient, 'post').mockResolvedValue({ charge: chargeOf(1) })
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(headers.location).toBe(`${BASE}/pay`)
    })

    test('a submit with no request in its reply goes to the payment page', async () => {
      vi.spyOn(apiClient, 'post').mockResolvedValue(undefined)
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(headers.location).toBe(`${BASE}/pay`)
    })

    test('the declaration names the submitted request for the page after it', async () => {
      const requestId = '7a1c2d0e-0000-4000-8000-000000000004'
      vi.spyOn(apiClient, 'post').mockResolvedValue({
        requestId,
        charge: chargeOf(1)
      })
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(headers.location).toBe(`${BASE}/pay?request=${requestId}`)
    })

    // RA-718 AC07: SEPA and NIEA take no card payments, so their operators go
    // straight to the Pay by bank transfer page.
    test.each([
      [
        'a regulator that takes no card payments',
        false,
        'payment',
        '&from=submitted'
      ],
      ['a regulator that takes card payments', true, 'pay', '']
    ])(
      'a charged request for %s (cardAvailable %s) goes to the %s page',
      async (_, cardAvailable, page, from) => {
        const requestId = '7a1c2d0e-0000-4000-8000-000000000006'
        const get = vi
          .spyOn(apiClient, 'get')
          .mockImplementation(async (endpoint) =>
            endpoint.includes('/payment-status')
              ? { state: 'Outstanding', items: [], cardAvailable }
              : { applicationId: APP, orgId: 50018, nation: 'Scotland' }
          )
        vi.spyOn(apiClient, 'post').mockResolvedValue({
          requestId,
          charge: chargeOf(1)
        })
        const { headers } = await server.inject({
          method: 'POST',
          url: `${BASE}/declaration`,
          payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
        })
        expect(get).toHaveBeenCalledWith(
          expect.stringMatching(
            new RegExp(`/requests/${requestId}/payment-status\\?verify=false$`)
          ),
          { timeout: 20000 }
        )
        expect(headers.location).toBe(
          `${BASE}/${page}?request=${requestId}${from}`
        )
      }
    )

    test('a charged request whose payment status cannot be read goes to the pay page, which says so', async () => {
      const requestId = '7a1c2d0e-0000-4000-8000-000000000007'
      vi.spyOn(apiClient, 'get').mockImplementation(async (endpoint) => {
        if (endpoint.includes('/payment-status')) {
          throw apiError(503)
        }
        return { applicationId: APP, orgId: 50018 }
      })
      vi.spyOn(apiClient, 'post').mockResolvedValue({
        requestId,
        charge: chargeOf(1)
      })
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(headers.location).toBe(`${BASE}/pay?request=${requestId}`)
    })

    test('a request with nothing to pay does not read the payment status', async () => {
      const get = mockGet(viewWith([update]))
      vi.spyOn(apiClient, 'post').mockResolvedValue({
        requestId: 'req-1',
        charge: chargeOf(0)
      })
      await server.inject({
        method: 'POST',
        url: `${BASE}/declaration`,
        payload: { fullName: 'Jane Smith', jobTitle: 'Director' }
      })
      expect(get).not.toHaveBeenCalledWith(
        expect.stringContaining('/payment-status'),
        expect.anything()
      )
    })

    test('the payment page shows the request the declaration names, not the newest', async () => {
      const named = '7a1c2d0e-0000-4000-8000-000000000005'
      const newer = {
        requestId: '7a1c2d0e-0000-4000-8000-000000000006',
        status: 'Submitted',
        submittedBy: { fullName: 'Sam Lee', email: 'sam@example.com' },
        sites: [requestSite()],
        charge: chargeOf(1)
      }
      const mine = {
        requestId: named,
        status: 'Submitted',
        submittedBy: { fullName: 'Jane Smith', email: 'jane@example.com' },
        sites: [requestSite()],
        charge: chargeOf(1)
      }
      mockGet(makeView({ active: null, requests: [newer, mine] }))
      const { result } = await server.inject(`${BASE}/payment?request=${named}`)
      expect(result).toContain(`pay?request=${named}`)
    })

    test('AC05: the payment page passes over a newer submitted request with nothing to pay', async () => {
      const free = {
        requestId: 'req-free',
        changeType: 'add-overseas-site',
        status: 'Submitted',
        submittedBy: { fullName: 'Sam Lee', email: 'sam@example.com' },
        sites: [update],
        charge: chargeOf(0)
      }
      const charged = {
        requestId: 'req-charged',
        changeType: 'add-overseas-site',
        status: 'Submitted',
        submittedBy: { fullName: 'Jane Smith', email: 'jane@example.com' },
        sites: [requestSite()],
        charge: chargeOf(1)
      }
      mockGet(makeView({ active: null, requests: [free, charged] }))
      const { result } = await server.inject(`${BASE}/payment`)
      expect(result).toContain('pay?request=req-charged')
      expect(result).not.toContain('pay?request=req-free')
    })

    test('with no charged request submitted the payment page goes back to Manage ORS', async () => {
      mockGet(
        makeView({
          active: null,
          requests: [
            {
              requestId: 'req-free',
              status: 'Submitted',
              sites: [update],
              charge: chargeOf(0)
            }
          ]
        })
      )
      const { headers } = await server.inject(`${BASE}/payment`)
      expect(headers.location).toBe(MANAGE)
    })
  })
})

describe('while the regulator has a query open (RA-698)', () => {
  let server
  let organisationNumberSeed

  beforeAll(async () => {
    server = await createServer()
    organisationNumberSeed = seedOrganisationNumber(server, '50018')
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.restoreAllMocks()
    organisationNumberSeed.enable()
    setFeatureFlag('inYearChangesEnabled', true)
  })

  // Deployed sessions started before the number was stored have only ReEx's
  // id, so the link still 404s until the operator comes back in through the
  // manage page.
  test('a session without the organisation number falls back to the view ReEx id', async () => {
    organisationNumberSeed.disable()
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      ...makeView(),
      hasOpenQuery: true
    })

    const response = await server.inject({
      method: 'GET',
      url: `${BASE}/requests`
    })

    expect(response.headers.location).toBe(
      '/manage/reex-org-50018/R26EX0500180001PL/Plastic'
    )
  })

  test('every page of the journey goes back to the manage page', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      ...makeView(),
      hasOpenQuery: true
    })

    const response = await server.inject({
      method: 'GET',
      url: `${BASE}/requests`
    })

    expect(response.statusCode).toBe(statusCodes.redirect)
    expect(response.headers.location).toBe(
      '/manage/50018/R26EX0500180001PL/Plastic'
    )
  })

  test('lets the page through when the view cannot be read', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('down'))

    const response = await server.inject({
      method: 'GET',
      url: `${BASE}/requests`
    })

    expect(response.statusCode).not.toBe(statusCodes.redirect)
  })
})
