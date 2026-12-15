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
import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { config } from '../../../config/config.js'
import { besEvidenceRequired, evidenceStatus } from './controller.js'

const APPLICATION_ID = 'app-uel-001'

const SITE_WITH_EVIDENCE = {
  siteId: 900001,
  siteName: 'Site Alpha',
  siteAddress: '123 Test St',
  country: 'Germany',
  isEu: true,
  isOecd: true,
  besEvidence: {
    besEvidenceUploads: [
      {
        fileId: 'file001',
        filename: 'evidence.pdf',
        besEvidenceValidFromDate: '2026-01-01T00:00:00Z',
        besEvidenceExpiryDate: '2027-01-01T00:00:00Z'
      }
    ]
  }
}

const SITE_WITHOUT_EVIDENCE = {
  siteId: 900002,
  siteName: 'Site Beta',
  siteAddress: '456 Test Ave',
  country: 'Chad',
  isEu: false,
  isOecd: false,
  besEvidence: { besEvidenceUploads: [] }
}

function makeApplication(overrides = {}) {
  return {
    applicationId: APPLICATION_ID,
    organisationId: 'test-operator-id',
    materialType: 'Plastic',
    year: 2027,
    isExporter: true,
    overseasSites: {
      sectionStatus: 'InProgress',
      sites: [SITE_WITH_EVIDENCE, SITE_WITHOUT_EVIDENCE]
    },
    besEvidence: { sectionStatus: 'NotStarted' },
    ...overrides
  }
}

const t = (key) => key.split('.').pop()

describe('#besEvidenceRequired', () => {
  test('returns true for non-EU non-OECD site', () => {
    expect(besEvidenceRequired({ isEu: false, isOecd: false })).toBe(true)
  })

  test('returns false for EU site', () => {
    expect(besEvidenceRequired({ isEu: true, isOecd: false })).toBe(false)
  })

  test('returns false for OECD site', () => {
    expect(besEvidenceRequired({ isEu: false, isOecd: true })).toBe(false)
  })

  test('returns false for EU+OECD site', () => {
    expect(besEvidenceRequired({ isEu: true, isOecd: true })).toBe(false)
  })

  test('returns false for non-EU non-OECD site with conditionsOfExport true', () => {
    expect(
      besEvidenceRequired({
        isEu: false,
        isOecd: false,
        conditionsOfExport: true
      })
    ).toBe(false)
  })

  test('returns true for non-EU non-OECD site with conditionsOfExport false', () => {
    expect(
      besEvidenceRequired({
        isEu: false,
        isOecd: false,
        conditionsOfExport: false
      })
    ).toBe(true)
  })

  test('returns false for EU site regardless of conditionsOfExport', () => {
    expect(
      besEvidenceRequired({
        isEu: true,
        isOecd: false,
        conditionsOfExport: true
      })
    ).toBe(false)
    expect(
      besEvidenceRequired({
        isEu: true,
        isOecd: false,
        conditionsOfExport: false
      })
    ).toBe(false)
  })

  test('returns false for OECD site regardless of conditionsOfExport', () => {
    expect(
      besEvidenceRequired({
        isEu: false,
        isOecd: true,
        conditionsOfExport: true
      })
    ).toBe(false)
    expect(
      besEvidenceRequired({
        isEu: false,
        isOecd: true,
        conditionsOfExport: false
      })
    ).toBe(false)
  })
})

describe('#evidenceStatus', () => {
  test('returns Not required for EU when isEu', () => {
    const result = evidenceStatus({ isEu: true, isOecd: true }, t)
    expect(result.text).toBe('notRequiredEu')
    expect(result.tagClass).toBe('govuk-tag--blue')
  })

  test('returns Not required for OECD when isOecd but not isEu', () => {
    const result = evidenceStatus({ isEu: false, isOecd: true }, t)
    expect(result.text).toBe('notRequiredOecd')
    expect(result.tagClass).toBe('govuk-tag--blue')
  })

  test('returns Uploaded when non-EU non-OECD with evidence', () => {
    const result = evidenceStatus(
      {
        isEu: false,
        isOecd: false,
        besEvidence: { besEvidenceUploads: [{ fileId: 'f1' }] }
      },
      t
    )
    expect(result.text).toBe('evidenceUploaded')
    expect(result.tagClass).toBe('govuk-tag--green')
  })

  test('returns Not uploaded when non-EU non-OECD without evidence', () => {
    const result = evidenceStatus(
      { isEu: false, isOecd: false, besEvidence: { besEvidenceUploads: [] } },
      t
    )
    expect(result.text).toBe('evidenceNotUploaded')
    expect(result.tagClass).toBe('govuk-tag--grey')
  })
})

describe('#uploadEvidenceListController', () => {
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

  describe('GET /accreditation/upload-evidence-for-overseas-site/{applicationId}', () => {
    test('returns 200 with page heading', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="page-heading"')
      expect(result).toContain(
        'Upload evidence of broadly equivalent standards'
      )
    })

    test('renders sites table with both sites', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="sites-table"')
      expect(result).toContain('Site Alpha')
      expect(result).toContain('Site Beta')
    })

    test('shows Not required for application status for EU site', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="evidence-status-900001"')
      expect(result).toContain('Not required for application')
    })

    test('shows not-uploaded evidence status for non-EU non-OECD site', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="evidence-status-900002"')
      expect(result).toContain('Not uploaded')
    })

    test('site with existing evidence links to the review page to view/amend/delete it', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="upload-link-900001"')
      expect(result).toContain(
        `/accreditation/cya-evidence-for-overseas-site/${APPLICATION_ID}/900001`
      )
      expect(result).toContain('Amend evidence')
    })

    test('non-EU non-OECD site without evidence has an upload link', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="upload-link-900002"')
      expect(result).toContain(
        `/accreditation/upload-bes-evidence/${APPLICATION_ID}/900002`
      )
      expect(result).toContain('Upload evidence')
    })

    test('shows no-sites message when overseasSites.sites is empty', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          overseasSites: { sectionStatus: 'NotStarted', sites: [] }
        })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="no-sites-message"')
      expect(result).not.toContain('data-testid="sites-table"')
    })

    test('handles sites with null optional fields gracefully', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          overseasSites: {
            sectionStatus: 'InProgress',
            sites: [{ siteId: 900003 }]
          }
        })
      )

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="sites-table"')
      expect(result).toContain('data-testid="evidence-status-900003"')
      expect(result).toContain('Not uploaded')
    })

    test('handles null overseasSites.sites gracefully', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          overseasSites: { sectionStatus: 'NotStarted', sites: null }
        })
      )

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="no-sites-message"')
    })

    test('back link points to task list', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="back-link"')
      expect(result).toContain(`/accreditation/task-list/${APPLICATION_ID}`)
    })

    test('returns 500 when API fetch fails', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('API down'))

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="error-summary"')
    })

    test('redirects to query-task-list when application is Queried and BES evidence section has not been started', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'NotStarted' }
        })
      )

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/query-task-list/${APPLICATION_ID}`
      )
    })

    test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
      'renders read-only (200, not a redirect) when application is locked (%s) and BES evidence section is not Queried',
      async (applicationStatus) => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(
          makeApplication({
            applicationStatus,
            besEvidence: { sectionStatus: 'Completed' }
          })
        )

        const { statusCode, result } = await server.inject({
          method: 'GET',
          url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
        })

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="read-only-notice"')
      }
    )

    test('renders read-only, without upload links, when application is Queried and BES evidence section is Completed', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'Completed' }
        })
      )

      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="read-only-notice"')
      expect(result).not.toContain('data-testid="continue-form"')
      expect(result).not.toContain('data-testid="upload-link-900001"')
      expect(result).toContain(
        `href="/accreditation/query-task-list/${APPLICATION_ID}"`
      )
    })

    test('does not render the regulator-query banner for a read-only section, even though another section is Queried', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Queried' },
          query: { queryNote: 'Please break down the price support spend.' }
        })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(result).not.toContain('data-testid="regulator-query-banner"')
      expect(result).not.toContain('Please break down the price support spend.')
    })

    test('renders the sites table and the query banner, without the officer note, when the BES evidence section itself is Queried', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'Queried' },
          query: { queryNote: 'Please provide updated BES evidence.' }
        })
      )

      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="sites-table"')
      // RA-590: the banner still tells the operator the section is
      // queried, but must not carry the officer's free-text note.
      expect(result).toContain('data-testid="regulator-query-banner"')
      expect(result).not.toContain('data-testid="query-note"')
      // the record still carries the note, so assert on the whole
      // response rather than on the removed element alone.
      expect(result).not.toContain('Please provide updated BES evidence.')
    })

    test('is editable when only the overseas sites were queried, because the pair is answered together', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          overseasSites: {
            ...makeApplication().overseasSites,
            sectionStatus: 'Queried'
          },
          besEvidence: { sectionStatus: 'Completed' }
        })
      )

      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).not.toContain('data-testid="read-only-notice"')
      expect(result).toContain('data-testid="continue-form"')
      expect(result).toContain('data-testid="upload-link-900001"')
    })

    test('hides the regulator-query banner when REGULATOR_QUERY_TEXT_DISABLED is true', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'Queried' },
          query: { queryNote: 'Please provide updated BES evidence.' }
        })
      )
      const originalConfigGet = config.get.bind(config)
      const configSpy = vi
        .spyOn(config, 'get')
        .mockImplementation((key) =>
          key === 'regulatorQuery.textDisabled' ? true : originalConfigGet(key)
        )

      try {
        const { result } = await server.inject({
          method: 'GET',
          url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
        })

        expect(result).not.toContain('data-testid="regulator-query-banner"')
        expect(result).not.toContain('Please provide updated BES evidence.')
      } finally {
        configSpy.mockRestore()
      }
    })

    test('returns 200 in Welsh locale', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: `/cy/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain(
        '[Welsh] Upload evidence of broadly equivalent standards'
      )
    })
  })

  describe('POST /accreditation/upload-evidence-for-overseas-site/{applicationId}', () => {
    test('redirects to query-task-list when application is Queried and BES evidence section has not been started, without patching', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'NotStarted' }
        })
      )
      const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/query-task-list/${APPLICATION_ID}`
      )
      expect(patchSpy).not.toHaveBeenCalled()
    })

    test('accepts the POST when only the overseas sites were queried, because the pair is answered together', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          overseasSites: {
            ...makeApplication().overseasSites,
            sectionStatus: 'Queried'
          },
          besEvidence: { sectionStatus: 'Completed' }
        })
      )
      vi.spyOn(apiClient, 'patch').mockResolvedValue({})

      const { headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(headers.location).not.toBe(
        `/accreditation/query-task-list/${APPLICATION_ID}`
      )
    })

    test('redirects to query-task-list when application is Queried and BES evidence section is not, without patching', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'Completed' }
        })
      )
      const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/query-task-list/${APPLICATION_ID}`
      )
      expect(patchSpy).not.toHaveBeenCalled()
    })

    test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
      'redirects back to this page when application is locked (%s) and BES evidence section is not Queried, without patching',
      async (applicationStatus) => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(
          makeApplication({
            applicationStatus,
            besEvidence: { sectionStatus: 'Completed' }
          })
        )
        const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})

        const { statusCode, headers } = await server.inject({
          method: 'POST',
          url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
          payload: {}
        })

        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(
          `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
        )
        expect(patchSpy).not.toHaveBeenCalled()
      }
    )

    test('returns 500 when GET application fails on POST', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('API down'))

      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="error-summary"')
    })

    test('patches BES evidence section as Completed when all required sites have evidence', async () => {
      const allComplete = makeApplication({
        overseasSites: {
          sectionStatus: 'InProgress',
          sites: [
            SITE_WITH_EVIDENCE,
            {
              ...SITE_WITHOUT_EVIDENCE,
              besEvidence: {
                besEvidenceUploads: [{ fileId: 'f1', filename: 'ev.pdf' }]
              }
            }
          ]
        }
      })
      vi.spyOn(apiClient, 'get').mockResolvedValue(allComplete)
      const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toContain(
        `/accreditation/task-list/${APPLICATION_ID}`
      )
      expect(patchSpy).toHaveBeenCalledWith(
        expect.stringContaining(`${APPLICATION_ID}/bes-evidence`),
        { sectionStatus: 'Completed' }
      )
    })

    test('saveAndComeLater patches InProgress status and skips the incomplete-evidence check', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
      const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: { submitAction: 'saveAndComeLater' }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toContain(
        `/accreditation/task-list/${APPLICATION_ID}`
      )
      expect(patchSpy).toHaveBeenCalledWith(
        expect.stringContaining(`${APPLICATION_ID}/bes-evidence`),
        { sectionStatus: 'InProgress' }
      )
    })

    test('returns 400 when non-EU non-OECD site has no evidence', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="error-summary"')
      expect(result).toContain('must have evidence uploaded')
    })

    test('allows complete when only EU/OECD sites exist (no evidence needed)', async () => {
      const euOnly = makeApplication({
        overseasSites: {
          sectionStatus: 'InProgress',
          sites: [SITE_WITH_EVIDENCE]
        }
      })
      vi.spyOn(apiClient, 'get').mockResolvedValue(euOnly)
      vi.spyOn(apiClient, 'patch').mockResolvedValue({})

      const { statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(statusCode).toBe(statusCodes.redirect)
    })

    test('returns 500 service-problem page when PATCH fails with server error', async () => {
      const allComplete = makeApplication({
        overseasSites: {
          sectionStatus: 'InProgress',
          sites: [SITE_WITH_EVIDENCE]
        }
      })
      vi.spyOn(apiClient, 'get').mockResolvedValue(allComplete)
      const err = Object.assign(new Error('patch failed'), { status: 500 })
      vi.spyOn(apiClient, 'patch').mockRejectedValue(err)

      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="try-again-link"')
    })

    test('redirects back to this page (not a raw error) when the PATCH fails with a 409', async () => {
      const allComplete = makeApplication({
        overseasSites: {
          sectionStatus: 'InProgress',
          sites: [SITE_WITH_EVIDENCE]
        }
      })
      vi.spyOn(apiClient, 'get').mockResolvedValue(allComplete)
      const err = Object.assign(new Error('conflict'), { status: 409 })
      vi.spyOn(apiClient, 'patch').mockRejectedValue(err)

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
      )
    })

    test('returns 400 with inline save error when PATCH fails with a non-server, non-conflict status', async () => {
      const allComplete = makeApplication({
        overseasSites: {
          sectionStatus: 'InProgress',
          sites: [SITE_WITH_EVIDENCE]
        }
      })
      vi.spyOn(apiClient, 'get').mockResolvedValue(allComplete)
      const err = Object.assign(new Error('bad request'), { status: 422 })
      vi.spyOn(apiClient, 'patch').mockRejectedValue(err)

      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
        payload: {}
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="error-summary"')
    })
  })
})
