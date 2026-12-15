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
// RA-659: the change application, on the manage path.
const CHANGE_APPLICATION =
  '/manage/50018/R26EX0500180001PL/Plastic/change-application'

function siteEntry(overrides = {}) {
  return {
    siteId: 900182,
    orsId: '002',
    accreditationStatus: 'Registered',
    pendingRequestId: null,
    pendingRequestStatus: null,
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
      baselCodes: ['B3011'],
      rejectedLoadsArrangements: 'Returned',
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

// Conditions of export are asked only of steel and aluminium.
function makeView({ sites, active, requests, materialType = 'Plastic' } = {}) {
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
    materialType,
    accreditationReference: 'A26EX0500180001PL',
    year: 2026,
    sites: sites ?? [
      siteEntry({
        siteId: 900181,
        orsId: '001',
        accreditationStatus: 'Approved',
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

    // RA-902: a refusal goes back to the list with the reason, shown once.
    test.each([404, 409])(
      'AC09: a site the backend refuses with %i (accredited, submitted, or the draft sites fixed by an earlier send) goes back to the list',
      async (status) => {
        mockGet(makeView())
        vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(status))
        const response = await server.inject({
          method: 'POST',
          url: `${BASE}/sites/900182`
        })
        expect(response.headers.location).toBe(MANAGE)
      }
    )

    test('summary: locked fields have no action, never-filled fields say Add information', async () => {
      mockGet(makeView({ materialType: 'Steel' }))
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

    // RA-902: BES evidence is offered for a site that doesn't need it too.
    describe('optional BES evidence', () => {
      const optional = (overrides = {}) =>
        requestSite({
          besEvidenceRequired: false,
          besEvidenceOffered: true,
          missingFields: [],
          isComplete: true,
          ...overrides
        })

      test('summary: an offered, not required, BES row says Add information and is not tagged', async () => {
        mockGet(makeView({ active: [optional()] }))
        const { result } = await server.inject(`${BASE}/add/900182`)

        expect(result).toContain('data-testid="row-bes-evidence"')
        expect(result).toMatch(
          /data-testid="row-bes-evidence-action">Add information/
        )
        expect(result).toContain('data-testid="row-bes-evidence-not-provided"')
        expect(result).not.toContain('data-testid="row-bes-evidence-missing"')
      })

      test('summary: a site not offered BES has no BES row', async () => {
        mockGet(makeView({ active: [optional({ besEvidenceOffered: false })] }))
        const { result } = await server.inject(`${BASE}/add/900182`)

        expect(result).not.toContain('data-testid="row-bes-evidence"')
      })

      test('Continue without a file goes on', async () => {
        mockGet(makeView({ active: [optional()] }))
        const { statusCode } = await server.inject({
          method: 'POST',
          url: `${BASE}/add/900182`
        })

        expect(statusCode).toBe(statusCodes.redirect)
      })

      test('a file added is listed with Delete and the row says Change', async () => {
        mockGet(makeView({ active: [optional(WITH_FILE)] }))
        const { result } = await server.inject(`${BASE}/add/900182`)

        expect(result).toMatch(/data-testid="filename-f1">bes\.pdf/)
        expect(result).toContain('data-testid="delete-file-button-f1"')
        expect(result).toMatch(/data-testid="row-bes-evidence-action">Change/)
      })

      test('the BES upload page opens for it', async () => {
        mockGet(makeView({ active: [optional()] }))
        const { statusCode, result } = await server.inject(
          `${BASE}/add/900182/bes-evidence`
        )

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="upload-form"')
      })

      test('a required site still blocks Continue', async () => {
        mockGet(
          makeView({
            active: [
              optional({
                besEvidenceRequired: true,
                missingFields: ['besEvidence'],
                isComplete: false
              })
            ]
          })
        )
        const { statusCode, result } = await server.inject({
          method: 'POST',
          url: `${BASE}/add/900182`
        })

        expect(statusCode).toBe(statusCodes.badRequest)
        expect(result).toContain('data-testid="row-bes-evidence-missing"')
      })
    })

    // RA-902: a row the operator can't complete here is not tagged as missing.
    test('summary: an ORS with no contact details shows Not provided on those rows, and the tag stays on rows with a link', async () => {
      const bare = makeView({ materialType: 'Steel' })
      bare.sites[1].site = {
        ...bare.sites[1].site,
        contactName: '',
        contactEmail: '',
        contactPhone: ''
      }
      mockGet(bare)
      const { result } = await server.inject(`${BASE}/add/900182`)

      for (const row of ['contact-name', 'contact-email', 'contact-phone']) {
        expect(result).toContain(`data-testid="row-${row}-not-provided"`)
        expect(result).not.toContain(`data-testid="row-${row}-missing"`)
      }
      expect(result).toContain('data-testid="row-conditions-of-export-missing"')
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

    // Conditions of export apply to steel and aluminium only.
    test('summary: for another material there is no conditions of export row', async () => {
      mockGet(
        makeView({ active: [requestSite({ missingFields: ['besEvidence'] })] })
      )
      const { result } = await server.inject(`${BASE}/add/900182`)

      expect(result).not.toContain('data-testid="row-conditions-of-export')
      expect(result).toContain('data-testid="row-bes-evidence"')
    })

    test.each(['Steel', 'Aluminium'])(
      'summary: for %s the conditions of export row shows',
      async (materialType) => {
        mockGet(makeView({ materialType }))
        const { result } = await server.inject(`${BASE}/add/900182`)

        expect(result).toContain('data-testid="row-conditions-of-export"')
      }
    )

    test('summary: a field the operator filled in this request says Change', async () => {
      mockGet(
        makeView({
          materialType: 'Steel',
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

    // Basel/OECD codes and rejected loads, as re-accreditation asks.
    test('summary: Basel codes and rejected loads the ORS holds are locked', async () => {
      mockGet(makeView())
      const { result } = await server.inject(`${BASE}/add/900182`)

      expect(result).toMatch(/data-testid="row-basel-codes-value">\s*B3011\s*</)
      expect(result).toMatch(
        /data-testid="row-repatriated-loads-value">\s*Returned\s*</
      )
      expect(result).not.toContain('data-testid="row-basel-codes-action"')
      expect(result).not.toContain('data-testid="row-repatriated-loads-action"')
    })

    test('summary: Basel codes and rejected loads the ORS lacks say Add information and are required', async () => {
      const missing = makeView({
        active: [
          requestSite({
            effective: { country: 'Denmark' },
            missingFields: ['baselCodes', 'rejectedLoadsArrangements']
          })
        ]
      })
      missing.sites[1].lockedFields = ['country']
      mockGet(missing)
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182`
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toMatch(
        /data-testid="row-basel-codes-action">Add information/
      )
      expect(result).toContain(`href="${BASE}/add/900182/basel-codes"`)
      expect(result).toMatch(
        /data-testid="row-repatriated-loads-action">Add information/
      )
      expect(result).toContain(`href="${BASE}/add/900182/rejected-loads"`)
      expect(result).toContain('href="#row-basel-codes"')
      expect(result).toContain('href="#row-repatriated-loads"')
      expect(result).toContain('Add the Basel Convention and OECD codes')
      expect(result).toContain(
        'Add the arrangements for rejected or returned loads'
      )
    })

    test('summary: Basel codes and rejected loads given in this request say Change', async () => {
      const answered = makeView({
        active: [
          requestSite({
            answers: {
              baselCodes: ['A1181', 'GC030'],
              rejectedLoadsArrangements: 'Back to the UK'
            },
            effective: {
              country: 'Denmark',
              baselCodes: ['A1181', 'GC030'],
              rejectedLoadsArrangements: 'Back to the UK'
            }
          })
        ]
      })
      answered.sites[1].lockedFields = ['country']
      mockGet(answered)
      const page = await server.inject(`${BASE}/add/900182`)
      expect(page.result).toMatch(/data-testid="row-basel-codes-action">Change/)
      expect(page.result).toMatch(
        /data-testid="row-basel-codes-value">\s*A1181, GC030\s*</
      )
      expect(page.result).toMatch(
        /data-testid="row-repatriated-loads-value">\s*Back to the UK\s*</
      )
    })

    test('AC02: Continue with missing information stays on the summary and identifies each field', async () => {
      mockGet(makeView({ materialType: 'Steel' }))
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
      expect(headers.location).toBe(CHANGE_APPLICATION)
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

    // RA-875: Remove on the change application takes the site out and
    // returns there, including when there is nothing left to remove.
    test.each([
      ['removed', () => vi.spyOn(apiClient, 'delete').mockResolvedValue({})],
      [
        'already gone',
        () => vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(404))
      ],
      [
        'fixed by an earlier send',
        () => vi.spyOn(apiClient, 'delete').mockRejectedValue(apiError(409))
      ]
    ])(
      'Remove from the change application (%s) returns to the change application',
      async (_, mockDelete) => {
        mockGet(makeView())
        const del = mockDelete()
        const { statusCode, headers } = await server.inject({
          method: 'POST',
          url: `${BASE}/add/900182/cancel?from=change-application`
        })
        expect(del).toHaveBeenCalledWith(
          expect.stringMatching(/\/requests\/current\/sites\/900182$/)
        )
        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(CHANGE_APPLICATION)
      }
    )

    test('Cancel with an unknown origin returns to the list', async () => {
      mockGet(makeView())
      vi.spyOn(apiClient, 'delete').mockResolvedValue({})
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/cancel?from=https%3A%2F%2Fevil.example`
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
      mockGet(makeView({ materialType: 'Steel' }))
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
      mockGet(makeView({ materialType: 'Steel' }))
      const { statusCode } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/conditions-of-export`,
        payload: {}
      })
      expect(statusCode).toBe(statusCodes.badRequest)
    })

    test('conditions of export refused without a named field stays on the page with a general message', async () => {
      mockGet(makeView({ materialType: 'Steel' }))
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

    // Conditions of export apply to steel and aluminium only.
    test('conditions of export: for another material the step goes back to the summary without saving', async () => {
      mockGet(
        makeView({ active: [requestSite({ missingFields: ['besEvidence'] })] })
      )
      const patch = vi.spyOn(apiClient, 'patch')

      const page = await server.inject(
        `${BASE}/add/900182/conditions-of-export`
      )
      const posted = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/conditions-of-export`,
        payload: { conditionsOfExport: 'yes' }
      })

      expect(page.headers.location).toBe(`${BASE}/add/900182`)
      expect(posted.headers.location).toBe(`${BASE}/add/900182`)
      expect(patch).not.toHaveBeenCalled()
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

  // The application journey's Basel/OECD code and repatriated-loads
  // pages, for an ORS that holds neither.
  describe('Basel codes and rejected loads steps', () => {
    function unlockedView(answers = {}) {
      const view = makeView({
        active: [
          requestSite({
            answers,
            effective: { country: 'Denmark', ...answers },
            missingFields: ['baselCodes', 'rejectedLoadsArrangements']
          })
        ]
      })
      view.sites[1].lockedFields = ['country']
      return view
    }

    test.each(['basel-codes', 'rejected-loads'])(
      'the %s step of an ORS that holds the answer redirects to the summary',
      async (step) => {
        mockGet(makeView())
        const patch = vi.spyOn(apiClient, 'patch')
        const page = await server.inject(`${BASE}/add/900182/${step}`)
        const posted = await server.inject({
          method: 'POST',
          url: `${BASE}/add/900182/${step}`,
          payload: {}
        })
        expect(page.headers.location).toBe(`${BASE}/add/900182`)
        expect(posted.headers.location).toBe(`${BASE}/add/900182`)
        expect(patch).not.toHaveBeenCalled()
      }
    )

    test('Basel codes renders the application page with the answers given, back to the summary', async () => {
      mockGet(unlockedView({ baselCodes: ['A1181', 'GC030'] }))
      const { statusCode, result } = await server.inject(
        `${BASE}/add/900182/basel-codes`
      )
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('[data-testid="basel-code-1-input"]').val()).toBe('A1181')
      expect($('[data-testid="basel-code-2-input"]').val()).toBe('GC030')
      expect($('[data-testid="add-code-button"]').length).toBe(1)
      expect($('[data-testid="cancel-link"]').attr('href')).toBe(
        `${BASE}/add/900182`
      )
    })

    test('Basel codes: Add another code shows a further field, up to 3', async () => {
      mockGet(unlockedView())
      const patch = vi.spyOn(apiClient, 'patch')
      const { result } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/basel-codes`,
        payload: {
          action: 'addCode',
          visibleCount: '2',
          'code-0': 'A1181',
          'code-1': 'GC030'
        }
      })
      const $ = cheerio.load(result)
      expect($('[data-testid="basel-code-3-input"]').length).toBe(1)
      expect($('[data-testid="add-code-button"]').length).toBe(0)
      expect(patch).not.toHaveBeenCalled()
    })

    test.each([
      [{ 'code-0': '' }, 'Enter at least one Basel Convention or OECD code'],
      [{ 'code-0': 'XYZ' }, 'Enter a valid Basel Convention or OECD code'],
      [
        { 'code-0': 'A1181', 'code-1': 'a1181', visibleCount: '2' },
        'You have entered this code more than once'
      ]
    ])(
      'Basel codes validates as the application does (%o)',
      async (fields, message) => {
        mockGet(unlockedView())
        const patch = vi.spyOn(apiClient, 'patch')
        const { statusCode, result } = await server.inject({
          method: 'POST',
          url: `${BASE}/add/900182/basel-codes`,
          payload: { action: 'continue', visibleCount: '1', ...fields }
        })
        expect(statusCode).toBe(statusCodes.badRequest)
        expect(result).toContain(message)
        expect(patch).not.toHaveBeenCalled()
      }
    )

    test('Basel codes patches the codes given and returns to the summary', async () => {
      mockGet(unlockedView())
      const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/basel-codes`,
        payload: {
          action: 'continue',
          visibleCount: '3',
          'code-0': 'a1181',
          'code-1': '',
          'code-2': 'GC030'
        }
      })
      expect(patch).toHaveBeenCalledWith(
        expect.stringMatching(/\/requests\/current\/sites\/900182$/),
        { baselCodes: ['A1181', 'GC030'] }
      )
      expect(headers.location).toBe(`${BASE}/add/900182`)
    })

    test('Basel codes shows the backend refusal on the page', async () => {
      mockGet(unlockedView())
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(
          400,
          JSON.stringify({ errors: { baselCodes: ['Already recorded'] } })
        )
      )
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/basel-codes`,
        payload: { action: 'continue', visibleCount: '1', 'code-0': 'A1181' }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Already recorded')
    })

    test('rejected loads renders the application page with the answer given', async () => {
      mockGet(unlockedView({ rejectedLoadsArrangements: 'Back to the UK' }))
      const { statusCode, result } = await server.inject(
        `${BASE}/add/900182/rejected-loads`
      )
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('[data-testid="repatriated-loads-textarea"]').val()).toBe(
        'Back to the UK'
      )
      expect($('[data-testid="cancel-link"]').attr('href')).toBe(
        `${BASE}/add/900182`
      )
    })

    test.each([
      ['', 'Describe the arrangements for loads that are rejected'],
      [Array(501).fill('word').join(' '), '500 words or fewer']
    ])(
      'rejected loads validates as the application does',
      async (text, message) => {
        mockGet(unlockedView())
        const patch = vi.spyOn(apiClient, 'patch')
        const { statusCode, result } = await server.inject({
          method: 'POST',
          url: `${BASE}/add/900182/rejected-loads`,
          payload: { repatriatedLoads: text }
        })
        expect(statusCode).toBe(statusCodes.badRequest)
        expect(result).toContain(message)
        expect(patch).not.toHaveBeenCalled()
      }
    )

    test('rejected loads patches the arrangements and returns to the summary', async () => {
      mockGet(unlockedView())
      const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/add/900182/rejected-loads`,
        payload: { repatriatedLoads: '  Back to the UK  ' }
      })
      expect(patch).toHaveBeenCalledWith(expect.any(String), {
        rejectedLoadsArrangements: 'Back to the UK'
      })
      expect(headers.location).toBe(`${BASE}/add/900182`)
    })
  })

  // RA-659: the change application, declaration, payment and submitted pages
  // moved to the manage path (see manage/change-application).
  describe('moved pages', () => {
    test.each([
      ['requests', CHANGE_APPLICATION],
      ['declaration', `${CHANGE_APPLICATION}/declaration`],
      ['submitted', `${CHANGE_APPLICATION}/submitted`]
    ])('GET %s redirects to the manage path', async (page, target) => {
      mockGet(makeView())
      const { statusCode, headers } = await server.inject(`${BASE}/${page}`)
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(target)
    })

    test.each(['requests', 'declaration'])(
      'a form left open on the old %s page posts on to the manage path',
      async (page) => {
        mockGet(makeView())
        const { statusCode, headers } = await server.inject({
          method: 'POST',
          url: `${BASE}/${page}`
        })
        expect(statusCode).toBe(statusCodes.temporaryRedirect)
        expect(headers.location).toBe(
          page === 'requests'
            ? CHANGE_APPLICATION
            : `${CHANGE_APPLICATION}/declaration`
        )
      }
    )

    test('keeps the query, so BES refusals and the submitted request carry over', async () => {
      mockGet(makeView())
      const { headers } = await server.inject(
        `${BASE}/requests?maxFiles=900182&duplicateFilename=900182,900184`
      )
      expect(headers.location).toBe(
        `${CHANGE_APPLICATION}?maxFiles=900182&duplicateFilename=900182%2C900184`
      )
    })

    test('keeps the Welsh locale', async () => {
      mockGet(makeView())
      // RA-600's submitted pages take only a request id.
      const id = '7a1c2d0e-0000-4000-8000-000000000001'
      const { headers } = await server.inject(
        `/cy${BASE}/submitted?request=${id}`
      )
      expect(headers.location).toBe(
        `/cy${CHANGE_APPLICATION}/submitted?request=${id}`
      )
    })

    test('is 404 when the application is not a granted exporter accreditation', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(apiError(409))
      const { statusCode } = await server.inject(`${BASE}/requests`)
      expect(statusCode).toBe(statusCodes.notFound)
    })
  })
})

// RA-698 AC05/AC09: an open query holds only the queried ORS, by the
// one-active-change rule; every other ORS can still be added to the
// accreditation.
describe('while the regulator has a query open on another ORS (RA-698)', () => {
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

  // ORS 004 is queried in a submitted request; 002 is in the draft.
  function queriedView() {
    const queried = {
      requestId: 'req-0',
      changeType: 'add-overseas-site',
      status: 'Submitted',
      sites: [
        requestSite({
          siteId: 900184,
          orsId: '004',
          siteName: 'Bergen factory',
          itemId: '6f1c2d0e-0000-4000-8000-000000900184',
          status: 'Queried'
        })
      ]
    }
    const view = makeView()
    return {
      ...view,
      sites: view.sites.map((site) =>
        site.siteId === 900184
          ? {
              ...site,
              pendingRequestId: 'req-0',
              pendingRequestStatus: 'Submitted'
            }
          : site
      ),
      requests: [...view.requests, queried],
      pendingOrsIds: ['002', '004'],
      hasOpenQuery: true
    }
  }

  test('the Add to accreditation summary of another ORS renders', async () => {
    mockGet(queriedView())
    const { statusCode, result } = await server.inject(`${BASE}/add/900182`)

    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toContain('Add to accreditation: Denmark PR (002)')
    expect(result).toContain('data-testid="cancel-link"')
  })

  test('another registered ORS can be added to the draft', async () => {
    mockGet(queriedView())
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({})
    const { statusCode, headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/sites/900182`
    })

    expect(post).toHaveBeenCalled()
    expect(statusCode).toBe(statusCodes.redirect)
    expect(headers.location).toBe(`${BASE}/add/900182`)
  })

  test('the moved change application page still redirects to the manage path', async () => {
    mockGet(queriedView())
    const { statusCode, headers } = await server.inject(`${BASE}/requests`)

    expect(statusCode).toBe(statusCodes.redirect)
    expect(headers.location).toBe(CHANGE_APPLICATION)
  })

  // Deployed sessions started before the number was stored have only ReEx's
  // id, so the link still 404s until the operator comes back in through the
  // manage page.
  test('a session without the organisation number falls back to the view ReEx id', async () => {
    organisationNumberSeed.disable()
    mockGet(queriedView())
    vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(409))

    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/sites/900182`
    })

    expect(headers.location).toBe(
      '/manage/reex-org-50018/R26EX0500180001PL/Plastic/overseas-sites'
    )
  })
})
