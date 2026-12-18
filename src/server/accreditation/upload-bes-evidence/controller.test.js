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
import {
  validateFileExtension,
  parseDate,
  isDateBlank,
  ALLOWED_EXTENSIONS,
  MAX_FILE_BYTES
} from './controller.js'
import { initUpload } from '../../common/helpers/upload/init-upload.js'

vi.mock('../../common/helpers/upload/init-upload.js', () => ({
  initUpload: vi.fn()
}))

const APPLICATION_ID = 'app-bes-001'
const SITE_ID = '900001'

function makeApplication(overrides = {}) {
  return {
    applicationId: APPLICATION_ID,
    organisationId: 'test-operator-id',
    materialType: 'Plastic',
    year: 2027,
    isExporter: true,
    overseasSites: {
      sectionStatus: 'InProgress',
      sites: [
        {
          siteId: 900001,
          siteName: 'Site Alpha',
          siteAddress: '123 Test St',
          country: 'Germany',
          isEu: true,
          isOecd: true,
          besEvidence: { besEvidenceUploads: [] }
        }
      ]
    },
    besEvidence: { sectionStatus: 'NotStarted' },
    ...overrides
  }
}

function makeApplicationWithUpload(overrides = {}) {
  return makeApplication({
    overseasSites: {
      sectionStatus: 'InProgress',
      sites: [
        {
          siteId: 900001,
          siteName: 'Site Alpha',
          siteAddress: '123 Test St',
          country: 'Germany',
          isEu: true,
          isOecd: true,
          besEvidence: {
            besEvidenceUploads: [
              {
                fileId: 'file-bes-001',
                filename: 'evidence.pdf',
                besEvidenceValidFromDate: '2026-01-01T00:00:00Z',
                besEvidenceExpiryDate: '2027-01-01T00:00:00Z'
              }
            ]
          }
        }
      ]
    },
    ...overrides
  })
}

describe('#validateFileExtension', () => {
  test('returns true for all allowed extensions', () => {
    ALLOWED_EXTENSIONS.forEach((ext) => {
      expect(validateFileExtension(`file.${ext}`)).toBe(true)
    })
  })

  test('returns true for uppercase extension', () => {
    expect(validateFileExtension('file.PDF')).toBe(true)
  })

  test('returns false for disallowed extension', () => {
    expect(validateFileExtension('file.exe')).toBe(false)
  })

  test('returns false for undefined', () => {
    expect(validateFileExtension(undefined)).toBe(false)
  })

  test('returns false for filename with no extension', () => {
    expect(validateFileExtension('filenodot')).toBe(false)
  })
})

describe('#parseDate', () => {
  test('returns a Date for valid inputs', () => {
    const d = parseDate('1', '11', '2026')
    expect(d).toBeInstanceOf(Date)
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(10)
    expect(d.getDate()).toBe(1)
  })

  test('returns null for non-numeric inputs', () => {
    expect(parseDate('x', '11', '2026')).toBeNull()
    expect(parseDate('1', 'y', '2026')).toBeNull()
  })

  test('returns null for invalid calendar date (Feb 31)', () => {
    expect(parseDate('31', '2', '2026')).toBeNull()
  })
})

describe('#isDateBlank', () => {
  test('returns true when all three fields are empty', () => {
    expect(isDateBlank('', '', '')).toBe(true)
  })

  test('returns true when all three fields are undefined', () => {
    expect(isDateBlank(undefined, undefined, undefined)).toBe(true)
  })

  test('returns true when fields are only whitespace', () => {
    expect(isDateBlank(' ', '  ', '')).toBe(true)
  })

  test('returns false when any field has a value', () => {
    expect(isDateBlank('1', '', '')).toBe(false)
    expect(isDateBlank('', '11', '')).toBe(false)
    expect(isDateBlank('', '', '2026')).toBe(false)
  })
})

describe('#MAX_FILE_BYTES', () => {
  test('is exactly 20MB', () => {
    expect(MAX_FILE_BYTES).toBe(20 * 1024 * 1024)
  })
})

describe('#uploadBesEvidenceController', () => {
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
    vi.mocked(initUpload).mockResolvedValue({
      fileUploadId: 'stub-test-id',
      uploadUrl: 'http://stub/upload/stub-test-id',
      statusUrl: 'http://stub/status/stub-test-id'
    })
    global.fetch = vi.fn().mockResolvedValue({ ok: true })
  })

  const boundary = 'test-boundary-bes'
  const multipartContentType = `multipart/form-data; boundary=${boundary}`

  function buildMultipartPayload({
    filename = 'evidence.pdf',
    contentType = 'application/pdf',
    fileBytes = Buffer.from('fake-content'),
    validFromDay = '1',
    validFromMonth = '11',
    validFromYear = '2026',
    validToDay = '30',
    validToMonth = '11',
    validToYear = '2027'
  } = {}) {
    const CRLF = '\r\n'
    const buffers = []

    buffers.push(
      Buffer.from(
        `--${boundary}${CRLF}` +
          `Content-Disposition: form-data; name="action"${CRLF}` +
          CRLF +
          `uploadFile${CRLF}`
      )
    )

    if (filename !== '') {
      buffers.push(
        Buffer.from(
          `--${boundary}${CRLF}` +
            `Content-Disposition: form-data; name="file"; filename="${filename}"${CRLF}` +
            `Content-Type: ${contentType}${CRLF}` +
            CRLF
        )
      )
      buffers.push(fileBytes)
      buffers.push(Buffer.from(CRLF))
    } else {
      buffers.push(
        Buffer.from(
          `--${boundary}${CRLF}` +
            `Content-Disposition: form-data; name="file"; filename=""${CRLF}` +
            `Content-Type: application/octet-stream${CRLF}` +
            CRLF +
            CRLF
        )
      )
    }

    for (const [name, value] of [
      ['validFromDay', validFromDay],
      ['validFromMonth', validFromMonth],
      ['validFromYear', validFromYear],
      ['validToDay', validToDay],
      ['validToMonth', validToMonth],
      ['validToYear', validToYear]
    ]) {
      buffers.push(
        Buffer.from(
          `--${boundary}${CRLF}` +
            `Content-Disposition: form-data; name="${name}"${CRLF}` +
            CRLF +
            `${value}${CRLF}`
        )
      )
    }

    buffers.push(Buffer.from(`--${boundary}--${CRLF}`))
    return Buffer.concat(buffers)
  }

  describe('GET /accreditation/upload-bes-evidence/{applicationId}/{siteId}', () => {
    test('redirects to query-task-list when application is Queried and BES evidence section has not been started', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'NotStarted' }
        })
      )

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/query-task-list/${APPLICATION_ID}`
      )
    })

    test('back link goes to the site list outside a query', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
      })

      expect(result).toMatch(
        new RegExp(
          `href="/accreditation/select-overseas-sites/${APPLICATION_ID}"[^>]*data-testid="back-link"`
        )
      )
    })

    test('back link goes to the evidence list while queried', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'Queried' }
        })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
      })

      expect(result).toMatch(
        new RegExp(
          `href="/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}"[^>]*data-testid="back-link"`
        )
      )
    })

    test('returns 200 with page heading including site name', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="page-heading"')
      expect(result).toContain(
        'Upload broadly equivalent standards evidence for'
      )
      expect(result).toContain('Site Alpha')
    })

    test('renders file upload input and date fields', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
      })

      expect(result).toContain('data-testid="file-input"')
      expect(result).toContain('data-testid="valid-from-date"')
      expect(result).toContain('data-testid="valid-to-date"')
    })

    test('returns 500 when API fetch fails', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('API down'))

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="error-summary"')
    })

    test('returns 200 in Welsh locale', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: `/cy/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain(
        '[Welsh] Upload broadly equivalent standards evidence for'
      )
    })

    test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
      'renders read-only (200, not a redirect), without the upload form, when application is locked (%s) and BES evidence section is not Queried',
      async (applicationStatus) => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(
          makeApplication({
            applicationStatus,
            besEvidence: { sectionStatus: 'Completed' }
          })
        )

        const { statusCode, result } = await server.inject({
          method: 'GET',
          url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
        })

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="read-only-notice"')
        expect(result).not.toContain('data-testid="upload-form"')
      }
    )
  })

  describe('POST /accreditation/upload-bes-evidence/{applicationId}/{siteId} — saveAndComeLater', () => {
    test('redirects to task list', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        payload: { action: 'saveAndComeLater' }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toContain(
        `/accreditation/task-list/${APPLICATION_ID}`
      )
    })

    test('returns 500 when GET application fails', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('API down'))

      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        payload: { action: 'saveAndComeLater' }
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="error-summary"')
    })
  })

  describe('POST /accreditation/upload-bes-evidence/{applicationId}/{siteId} — uploadFile', () => {
    test('redirects to query-task-list when application is Queried and BES evidence section has not been started, without initiating an upload', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'NotStarted' }
        })
      )

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload()
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/query-task-list/${APPLICATION_ID}`
      )
      expect(initUpload).not.toHaveBeenCalled()
    })

    test('returns 400 when no file selected', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload({ filename: '' })
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="file-error"')
      expect(result).toContain('Select a file to upload')
    })

    test('returns 400 when file exceeds the maximum size', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload({
          fileBytes: Buffer.alloc(MAX_FILE_BYTES + 1, 'a')
        })
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="file-error"')
    })

    test('returns 400 for invalid file extension', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload({ filename: 'malware.exe' })
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="file-error"')
    })

    // RA-571 AC01/AC03
    test('returns 400 when the filename has already been uploaded to this site', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          overseasSites: {
            sectionStatus: 'InProgress',
            sites: [
              {
                siteId: 900001,
                siteName: 'Site Alpha',
                besEvidence: {
                  besEvidenceUploads: [
                    { fileId: 'existing', filename: 'evidence.pdf' }
                  ]
                }
              }
            ]
          }
        })
      )

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload({ filename: 'evidence.pdf' })
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="file-error"')
      expect(result).toContain('already been uploaded')
    })

    // RA-571: "within a single application submission" spans every overseas
    // site, not just the one being uploaded to.
    test('returns 400 when the filename has already been uploaded to a different site', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          overseasSites: {
            sectionStatus: 'InProgress',
            sites: [
              {
                siteId: 900001,
                siteName: 'Site Alpha',
                besEvidence: { besEvidenceUploads: [] }
              },
              {
                siteId: 900002,
                siteName: 'Site Beta',
                besEvidence: {
                  besEvidenceUploads: [
                    { fileId: 'existing', filename: 'Evidence Rafa.pdf' }
                  ]
                }
              }
            ]
          }
        })
      )

      // RA-571 AC02: same base name, different extension — still a duplicate.
      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload({
          filename: 'Evidence Rafa.docx',
          contentType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        })
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('already been uploaded')
    })

    describe('RA-605 max files per site', () => {
      const MAX_MESSAGE =
        'You can only upload a maximum of 10 files as evidence of broadly equivalent standards.'

      function appWithUploads(count, infected = 0) {
        return makeApplication({
          overseasSites: {
            sectionStatus: 'InProgress',
            sites: [
              {
                siteId: 900001,
                siteName: 'Site Alpha',
                besEvidence: {
                  besEvidenceUploads: Array.from({ length: count }, (_, i) => ({
                    fileId: `file-${i}`,
                    filename: `existing-${i}.pdf`,
                    scanStatus: i < infected ? 'Infected' : 'Clean'
                  }))
                }
              }
            ]
          }
        })
      }

      function postFile() {
        return server.inject({
          method: 'POST',
          url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
          headers: { 'Content-Type': multipartContentType },
          payload: buildMultipartPayload()
        })
      }

      test('accepts the 10th file', async () => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(appWithUploads(9))

        const { statusCode } = await postFile()

        expect(statusCode).toBe(statusCodes.redirect)
      })

      test('rejects the 11th file with the max files message', async () => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(appWithUploads(10))

        const { statusCode, result } = await postFile()

        expect(statusCode).toBe(statusCodes.badRequest)
        expect(result).toContain(MAX_MESSAGE)
      })

      test('does not count infected files towards the cap', async () => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(appWithUploads(10, 1))

        const { statusCode } = await postFile()

        expect(statusCode).toBe(statusCodes.redirect)
      })

      test('GET shows the max files message when reason=maxFiles', async () => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

        const { result } = await server.inject({
          method: 'GET',
          url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}?reason=maxFiles`
        })

        expect(result).toContain(MAX_MESSAGE)
      })
    })

    test('returns 400 for missing valid-from date', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload({
          validFromDay: 'x',
          validFromMonth: 'y',
          validFromYear: 'z'
        })
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="valid-from-error"')
    })

    test('returns 400 for non-numeric valid-to date', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload({
          validToDay: 'x',
          validToMonth: 'y',
          validToYear: 'z'
        })
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="valid-to-error"')
      expect(result).toContain('Enter a valid date')
    })

    test('valid-to date is optional and can be left blank', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload({
          validToDay: '',
          validToMonth: '',
          validToYear: ''
        })
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toContain(
        `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`
      )
      expect(initUpload).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({ besEvidenceExpiryDate: null })
        })
      )
    })

    test('returns 400 when valid-to is before valid-from', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload({
          validFromDay: '1',
          validFromMonth: '11',
          validFromYear: '2027',
          validToDay: '1',
          validToMonth: '1',
          validToYear: '2026'
        })
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="valid-to-error"')
      expect(result).toContain('The end date must be after the start date')
    })

    test('valid file and dates initiates CDP upload and redirects to status page', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload()
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toContain(
        `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`
      )
    })

    test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
      'redirects back to this page without initiating an upload when application is locked (%s) and BES evidence section is not Queried',
      async (applicationStatus) => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(
          makeApplication({
            applicationStatus,
            besEvidence: { sectionStatus: 'Completed' }
          })
        )

        const { statusCode, headers } = await server.inject({
          method: 'POST',
          url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
          headers: { 'Content-Type': multipartContentType },
          payload: buildMultipartPayload()
        })

        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(
          `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
        )
        expect(initUpload).not.toHaveBeenCalled()
      }
    )

    test('CDP redirect response (opaqueredirect) is treated as a successful upload', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 302,
        type: 'opaqueredirect'
      })

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload()
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toContain(
        `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`
      )
    })

    test('literal 3xx response with a non-opaque type (CDP proxy) is treated as a successful upload', async () => {
      // Regression guard: when routed through CDP's outbound proxy, fetch's
      // manual-redirect-to-opaque-response conversion doesn't reliably happen, so the
      // real 302/type 'basic' comes through instead of type 'opaqueredirect'. This
      // must still be treated as success, not a failure.
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 302,
        type: 'basic'
      })

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload()
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toContain(
        `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`
      )
    })

    test('genuine CDP proxy failure still returns 500 with uploadError', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        type: 'basic'
      })

      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload()
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="file-error"')
      expect(result).toContain('unable to upload the file')
    })

    test('initUpload failure returns 500 with uploadError', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
      vi.mocked(initUpload).mockRejectedValueOnce(new Error('CDP unavailable'))

      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload()
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="file-error"')
    })

    test('CDP redirect response from proxy upload is treated as success, not failure', async () => {
      // Regression guard: cdp-uploader's /upload-and-scan responds with a redirect meant for
      // an end-user's browser, not our server-to-server proxy fetch. Previously this was
      // treated as a failure (since a 3xx isn't `ok`), causing every real upload to 500 and
      // never reach the status page at all.
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 302,
        type: 'opaqueredirect'
      })

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload()
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toContain(
        `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`
      )
      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ redirect: 'manual' })
      )
    })

    test.each([
      ['Vietnamese diacritics', 'Báo cáo kiểm tra ẻ.pdf'],
      ['CJK only', '报告.pdf'],
      ['emoji', '🚀 evidence.pdf']
    ])(
      'RA-619: a file named with %s reaches CDP and redirects to the status page',
      async (_label, filename) => {
        // The stand-in runs fetch()'s real header validation (new Headers), which is
        // what threw "Cannot convert argument to a ByteString" in production, and fakes
        // only the network. Replacing fetch wholesale with a bare mock cannot catch this.
        vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
        global.fetch = vi.fn(async (_url, options) => {
          Object.fromEntries(new Headers(options.headers ?? {}))
          return { ok: false, status: 302, type: 'basic' }
        })

        const { statusCode, headers } = await server.inject({
          method: 'POST',
          url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
          headers: { 'Content-Type': multipartContentType },
          payload: buildMultipartPayload({ filename })
        })

        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toContain(
          `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`
        )
        expect(global.fetch.mock.calls[0][1].body.get('file').name).toBe(
          filename
        )
      }
    )

    test('genuine non-2xx/3xx proxy response still returns 500 with uploadError', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 })

      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload()
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="file-error"')
    })
  })

  describe('GET /accreditation/upload-bes-evidence/{applicationId}/{siteId}/status', () => {
    async function getStatusCookie() {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
      const postResponse = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`,
        headers: { 'Content-Type': multipartContentType },
        payload: buildMultipartPayload()
      })
      const raw = postResponse.headers['set-cookie']
      return Array.isArray(raw) ? raw[0].split(';')[0] : raw.split(';')[0]
    }

    test('renders polling page with default processing status when not yet ready', async () => {
      const cookie = await getStatusCookie()
      vi.spyOn(apiClient, 'get').mockResolvedValue({ uploadStatus: 'pending' })

      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
        headers: { Cookie: cookie }
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="status-message"')
      expect(result).toContain('<meta http-equiv="refresh" content="2">')
    })

    describe('when the backend has no record of the upload (404)', () => {
      const notFound = () =>
        vi.spyOn(apiClient, 'get').mockRejectedValue(
          Object.assign(new Error('API request failed: 404 Not Found'), {
            status: 404
          })
        )

      test('stops polling and offers to upload the file again', async () => {
        const cookie = await getStatusCookie()
        notFound()

        const { statusCode, result } = await server.inject({
          method: 'GET',
          url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
          headers: { Cookie: cookie }
        })

        expect(statusCode).toBe(statusCodes.notFound)
        expect(result).not.toContain('http-equiv="refresh"')
        expect(result).toContain('We could not find your file upload')
        expect(result).toContain(
          'Your upload may have expired or not finished, so your file has not been saved.'
        )
        expect(result).toContain(
          `href="${`/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`}" class="govuk-link" data-testid="upload-again-link">Upload your file again</a>`
        )
      })

      test('shows the Welsh page on the /cy route', async () => {
        const cookie = await getStatusCookie()
        notFound()

        const { statusCode, result } = await server.inject({
          method: 'GET',
          url: `/cy${`/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`}`,
          headers: { Cookie: cookie }
        })

        expect(statusCode).toBe(statusCodes.notFound)
        expect(result).not.toContain('http-equiv="refresh"')
        expect(result).toContain('[Welsh] We could not find your file upload')
        expect(result).toContain('[Welsh] Upload your file again')
      })

      test('shows the same page again on a refresh, as the session entry is kept', async () => {
        const cookie = await getStatusCookie()
        notFound()
        const inject = () =>
          server.inject({
            method: 'GET',
            url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
            headers: { Cookie: cookie }
          })

        await inject()
        const { statusCode, result } = await inject()

        expect(statusCode).toBe(statusCodes.notFound)
        expect(result).toContain('We could not find your file upload')
      })
    })

    test('still returns a 502 for any other backend failure', async () => {
      const cookie = await getStatusCookie()
      vi.spyOn(apiClient, 'get').mockRejectedValue(
        Object.assign(new Error('API request failed: 500'), { status: 500 })
      )

      const { statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
        headers: { Cookie: cookie }
      })

      expect(statusCode).toBe(502)
    })

    test('renders polling page reflecting an explicit processing status', async () => {
      const cookie = await getStatusCookie()
      vi.spyOn(apiClient, 'get').mockResolvedValue({
        uploadStatus: 'pending',
        processingStatus: 'pending'
      })

      const { statusCode, result } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
        headers: { Cookie: cookie }
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="status-message"')
    })

    test('redirects back to the upload form when CDP reports a form error', async () => {
      const cookie = await getStatusCookie()
      vi.spyOn(apiClient, 'get').mockResolvedValue({
        uploadStatus: 'ready',
        form: { file: { hasError: true } }
      })

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
        headers: { Cookie: cookie }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}`
      )
    })

    test('saves the file record for a validated file and redirects to upload-more-evidence', async () => {
      const cookie = await getStatusCookie()
      vi.spyOn(apiClient, 'get').mockResolvedValue({
        uploadStatus: 'ready',
        processingStatus: 'validated',
        form: {
          file: {
            filename: 'evidence.pdf',
            contentType: 'application/pdf',
            fileId: 'file-validated',
            s3Key: 'a/b/c',
            s3Bucket: 'bucket-1'
          }
        }
      })
      const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({})

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
        headers: { Cookie: cookie }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/upload-more-evidence/${APPLICATION_ID}/${SITE_ID}`
      )
      // Scan status/file identity are derived server-side from fileUploadId (H6) —
      // the frontend no longer sends filename/contentType/scanStatus itself.
      expect(postSpy).toHaveBeenCalledWith(
        expect.stringContaining('/bes-evidence/files'),
        expect.objectContaining({
          fileUploadId: expect.any(String),
          besEvidenceValidFromDate: expect.any(String),
          besEvidenceExpiryDate: expect.any(String)
        })
      )
    })

    test('still saves the file record and redirects when processing status is not validated', async () => {
      const cookie = await getStatusCookie()
      vi.spyOn(apiClient, 'get').mockResolvedValue({
        uploadStatus: 'ready',
        processingStatus: 'rejected',
        form: {
          file: {
            filename: 'virus.pdf',
            detectedContentType: 'application/pdf',
            fileId: 'file-rejected'
          }
        }
      })
      const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({})

      const { statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
        headers: { Cookie: cookie }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(postSpy).toHaveBeenCalledWith(
        expect.stringContaining('/bes-evidence/files'),
        expect.objectContaining({
          fileUploadId: expect.any(String)
        })
      )
    })

    test('redirects back to the upload form with reason=maxFiles when the backend rejects with MaxFilesExceeded', async () => {
      const cookie = await getStatusCookie()
      vi.spyOn(apiClient, 'get').mockResolvedValue({
        uploadStatus: 'ready',
        processingStatus: 'validated',
        form: { file: { filename: 'evidence.pdf', fileId: 'file-validated' } }
      })
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        Object.assign(new Error('Rejected'), {
          status: 422,
          response: JSON.stringify({ code: 'MaxFilesExceeded' })
        })
      )

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
        headers: { Cookie: cookie }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}?reason=maxFiles`
      )
    })

    test('redirects back to the upload form with reason=duplicateFilename when the backend rejects with DuplicateFilename, which shows the duplicate message', async () => {
      const cookie = await getStatusCookie()
      vi.spyOn(apiClient, 'get').mockResolvedValue({
        uploadStatus: 'ready',
        processingStatus: 'validated',
        form: { file: { filename: 'evidence.pdf', fileId: 'file-validated' } }
      })
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        Object.assign(new Error('Rejected'), {
          status: 422,
          response: JSON.stringify({ code: 'DuplicateFilename' })
        })
      )

      const { headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
        headers: { Cookie: cookie }
      })

      expect(headers.location).toBe(
        `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}?reason=duplicateFilename`
      )
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())
      const page = await server.inject(headers.location)
      expect(page.result).toContain(
        'A file with this name has already been uploaded. Please rename the file so that each uploaded document has a unique filename'
      )
    })

    test('still redirects to upload-more-evidence when saving the file record fails', async () => {
      const cookie = await getStatusCookie()
      vi.spyOn(apiClient, 'get').mockResolvedValue({
        uploadStatus: 'ready',
        processingStatus: 'validated',
        form: {
          file: {
            filename: 'evidence.pdf',
            contentType: 'application/pdf',
            fileId: 'file-validated'
          }
        }
      })
      vi.spyOn(apiClient, 'post').mockRejectedValue(new Error('save failed'))

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/status`,
        headers: { Cookie: cookie }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/upload-more-evidence/${APPLICATION_ID}/${SITE_ID}`
      )
    })
  })

  describe('GET /accreditation/upload-bes-evidence/{applicationId}/{siteId}/amend/{fileId}', () => {
    test('returns 200 with the existing file dates pre-filled', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplicationWithUpload())

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="amend-form"')
      expect(result).toContain('evidence.pdf')
      expect(result).toContain('value="1"')
      expect(result).toContain('value="2026"')
    })

    test('redirects to the review page when the file does not exist', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplicationWithUpload())

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/does-not-exist`
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/cya-evidence-for-overseas-site/${APPLICATION_ID}/${SITE_ID}`
      )
    })

    test('redirects to query-task-list when application is Queried and BES evidence section has not been started', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplicationWithUpload({
          applicationStatus: 'Queried',
          besEvidence: { sectionStatus: 'NotStarted' }
        })
      )

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/query-task-list/${APPLICATION_ID}`
      )
    })

    test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
      'redirects to the review page when application is locked (%s) and BES evidence section is not Queried',
      async (applicationStatus) => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(
          makeApplicationWithUpload({
            applicationStatus,
            besEvidence: { sectionStatus: 'Completed' }
          })
        )

        const { statusCode, headers } = await server.inject({
          method: 'GET',
          url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`
        })

        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(
          `/accreditation/cya-evidence-for-overseas-site/${APPLICATION_ID}/${SITE_ID}`
        )
      }
    )

    test('returns 500 when API fetch fails', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('API down'))

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="error-summary"')
    })
  })

  describe('POST /accreditation/upload-bes-evidence/{applicationId}/{siteId}/amend/{fileId}', () => {
    test('returns 400 when valid-from is invalid', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplicationWithUpload())

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`,
        payload: {
          validFromDay: '',
          validFromMonth: '',
          validFromYear: '',
          validToDay: '',
          validToMonth: '',
          validToYear: ''
        }
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="valid-from-error"')
    })

    test('returns 400 when valid-to is before valid-from', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplicationWithUpload())

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`,
        payload: {
          validFromDay: '1',
          validFromMonth: '11',
          validFromYear: '2027',
          validToDay: '1',
          validToMonth: '1',
          validToYear: '2026'
        }
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="valid-to-error"')
    })

    test('valid dates update the file and redirect to the review page', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplicationWithUpload())
      const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`,
        payload: {
          validFromDay: '2',
          validFromMonth: '11',
          validFromYear: '2026',
          validToDay: '',
          validToMonth: '',
          validToYear: ''
        }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/cya-evidence-for-overseas-site/${APPLICATION_ID}/${SITE_ID}`
      )
      expect(patchSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          '/overseas-sites/900001/bes-evidence/files/file-bes-001'
        ),
        expect.objectContaining({
          besEvidenceValidFromDate: expect.any(String),
          besEvidenceExpiryDate: null
        })
      )
    })

    test('redirects to the review page when the file does not exist', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplicationWithUpload())

      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/does-not-exist`,
        payload: {
          validFromDay: '2',
          validFromMonth: '11',
          validFromYear: '2026'
        }
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/cya-evidence-for-overseas-site/${APPLICATION_ID}/${SITE_ID}`
      )
    })

    test('returns 500 when the update fails', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplicationWithUpload())
      vi.spyOn(apiClient, 'patch').mockRejectedValue(new Error('API down'))

      const { result, statusCode } = await server.inject({
        method: 'POST',
        url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`,
        payload: {
          validFromDay: '2',
          validFromMonth: '11',
          validFromYear: '2026'
        }
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="error-summary"')
    })

    test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
      'redirects back to this page without updating when application is locked (%s) and BES evidence section is not Queried',
      async (applicationStatus) => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(
          makeApplicationWithUpload({
            applicationStatus,
            besEvidence: { sectionStatus: 'Completed' }
          })
        )
        const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({})

        const { statusCode, headers } = await server.inject({
          method: 'POST',
          url: `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`,
          payload: {
            validFromDay: '2',
            validFromMonth: '11',
            validFromYear: '2026'
          }
        })

        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(
          `/accreditation/upload-bes-evidence/${APPLICATION_ID}/${SITE_ID}/amend/file-bes-001`
        )
        expect(patchSpy).not.toHaveBeenCalled()
      }
    )
  })
})
