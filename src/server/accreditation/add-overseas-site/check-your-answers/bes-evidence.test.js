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

// RA-903: managing a saved site's BES evidence from its check-your-answers page.
const APP = 'app-cya-bes-site'
const CYA_URL = `/accreditation/add-overseas-site/${APP}/check-your-answers`
const SELECT_URL = `/accreditation/select-overseas-sites/${APP}`
const EDIT_URL = `${SELECT_URL}/edit/900001`
const UPLOAD_URL = `/accreditation/upload-bes-evidence/${APP}/900001`
const EVIDENCE_CYA_URL = `/accreditation/cya-evidence-for-overseas-site/${APP}/900001`
const SITE_LIST_URL = `/accreditation/select-overseas-sites/${APP}`
const OLD_EVIDENCE_LIST_URL = `/accreditation/upload-evidence-for-overseas-site/${APP}`
const FORM = 'application/x-www-form-urlencoded'

const file = (fileId) => ({
  fileId,
  filename: `${fileId}.pdf`,
  besEvidenceValidFromDate: '2026-01-01T00:00:00Z'
})

function makeSite(uploads = [file('file-a'), file('file-b')]) {
  return {
    siteId: 900001,
    orsId: '001',
    siteName: 'Hanoi Recycling',
    addressLine1: 'Unit 1',
    townOrCity: 'Hanoi',
    country: 'Vietnam',
    coordinates: '21.0285, 105.8542',
    contactName: 'Jane Smith',
    contactEmail: 'jane@example.com',
    operationCodes: ['R3'],
    code1: 'A1181',
    repatriatedLoads: 'Details',
    selected: true,
    besEvidence: { besEvidenceUploads: uploads }
  }
}

function makeApplication({
  applicationStatus = 'Queried',
  overseas = 'Queried',
  bes = 'Completed',
  site = makeSite()
} = {}) {
  return {
    applicationId: APP,
    applicationStatus,
    overseasSites: { sectionStatus: overseas, sites: [site] },
    besEvidence: { sectionStatus: bes }
  }
}

describe('RA-903: BES evidence on the site check-your-answers page', () => {
  let server
  let getApplication
  let deleteFile

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.restoreAllMocks()
    getApplication = vi
      .spyOn(accreditationApiService, 'getApplication')
      .mockResolvedValue(makeApplication())
    deleteFile = vi
      .spyOn(accreditationApiService, 'deleteBesEvidenceFile')
      .mockResolvedValue({})
  })

  // Keeps the session across requests, as a browser would.
  function browser() {
    let cookie = ''
    return async (url, payload) => {
      const response = await server.inject({
        method: payload === undefined ? 'GET' : 'POST',
        url,
        headers: {
          'x-test-user-type': 'operator',
          ...(payload === undefined ? {} : { 'content-type': FORM }),
          ...(cookie ? { cookie } : {})
        },
        payload
      })
      const raw = response.headers['set-cookie']
      if (raw) {
        cookie = (Array.isArray(raw) ? raw[0] : raw).split(';')[0]
      }
      return response
    }
  }

  async function changingSite() {
    const visit = browser()
    await visit(EDIT_URL)
    return visit
  }

  // "Add to application" on a registered site that isn't in the application.
  async function addingRegisteredSite() {
    const visit = browser()
    await visit(`${SELECT_URL}/promote/900001`)
    return visit
  }

  const changeCountry = (visit) =>
    visit(
      `/accreditation/add-overseas-site/${APP}/site-location`,
      'addressLine1=Unit+1&townOrCity=Delhi&country=India&coordinates=28.6139%2C+77.2090'
    )

  describe('GET', () => {
    test('shows the status, files and actions for a saved site in a query', async () => {
      const visit = await changingSite()

      const { result } = await visit(CYA_URL)

      expect(result).toContain('data-testid="bes-section"')
      expect(result).toContain('data-testid="bes-status"')
      expect(result).toContain('data-testid="bes-file-file-a"')
      expect(result).toContain(`${UPLOAD_URL}/amend/file-a?from=site-cya`)
      expect(result).toContain('data-testid="bes-remove-file-a"')
      expect(result).toContain(`href="${UPLOAD_URL}?from=site-cya"`)
    })

    test('has no section for a site being created', async () => {
      const { result } = await browser()(CYA_URL)

      expect(result).not.toContain('data-testid="bes-section"')
    })

    test('has no section when adding a registered site to the application', async () => {
      const visit = await addingRegisteredSite()

      const { statusCode, result } = await visit(CYA_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="summary-list"')
      expect(result).not.toContain('data-testid="bes-section"')
    })

    test('shows the section when the application is not queried', async () => {
      getApplication.mockResolvedValue(
        makeApplication({
          applicationStatus: 'InProgress',
          overseas: 'InProgress',
          bes: 'InProgress'
        })
      )
      const visit = await changingSite()

      const { statusCode, result } = await visit(CYA_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="bes-section"')
      expect(result).toContain('data-testid="bes-remove-file-a"')
      expect(result).toContain('data-testid="bes-upload-link"')
    })

    test('tags an infected file Rejected and shows the site as needing evidence', async () => {
      getApplication.mockResolvedValue(
        makeApplication({
          applicationStatus: 'InProgress',
          site: makeSite([{ ...file('file-a'), scanStatus: 'Infected' }])
        })
      )
      const visit = await changingSite()

      const { result } = await visit(CYA_URL)

      expect(result).toContain('data-testid="bes-rejected-file-a"')
      expect(result).toContain('Not uploaded')
    })

    test('hints that the only file is replaced by uploading first', async () => {
      getApplication.mockResolvedValue(
        makeApplication({ site: makeSite([file('file-a')]) })
      )
      const visit = await changingSite()

      const { result } = await visit(CYA_URL)

      expect(result).toContain('data-testid="bes-replace-first-hint"')
    })

    test('has no replace-first hint when there is more than one file', async () => {
      const visit = await changingSite()

      const { result } = await visit(CYA_URL)

      expect(result).not.toContain('data-testid="bes-replace-first-hint"')
    })

    // RA-915: saving a site no longer clears its BES uploads, so an unsaved
    // country change doesn't hold back the evidence.
    test('keeps every action while a country change is unsaved', async () => {
      const visit = await changingSite()
      await changeCountry(visit)

      const { result } = await visit(CYA_URL)

      expect(result).not.toContain('data-testid="bes-notice"')
      expect(result).toContain('data-testid="bes-remove-file-a"')
      expect(result).toContain(`${UPLOAD_URL}/amend/file-a?from=site-cya`)
      expect(result).toContain(`href="${UPLOAD_URL}?from=site-cya"`)
    })

    test('still renders the site when the saved record cannot be loaded', async () => {
      const visit = await changingSite()
      getApplication
        .mockResolvedValueOnce(makeApplication())
        .mockRejectedValue(new Error('down'))

      const { statusCode, result } = await visit(CYA_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).not.toContain('data-testid="bes-section"')
    })
  })

  describe('POST deleteBesFile', () => {
    const remove = (visit, fileId = 'file-a') =>
      visit(CYA_URL, `action=deleteBesFile-${fileId}`)

    test('removes the file and returns to the page', async () => {
      const visit = await changingSite()

      const response = await remove(visit)

      expect(deleteFile).toHaveBeenCalledWith(null, APP, 900001, 'file-a')
      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(response.headers.location).toBe(CYA_URL)
      const { result } = await visit(CYA_URL)
      expect(result).toContain('Hanoi Recycling')
    })

    test.each([
      ['the only file', makeSite([file('file-a')]), 'file-a'],
      ['an unknown file', makeSite(), 'nope']
    ])('refuses to remove %s', async (_, site, fileId) => {
      getApplication.mockResolvedValue(makeApplication({ site }))
      const visit = await changingSite()

      const response = await remove(visit, fileId)

      expect(response.statusCode).toBe(statusCodes.badRequest)
      expect(response.result).toContain('At least one BES evidence file')
      expect(deleteFile).not.toHaveBeenCalled()
    })

    test('goes to the site list when the application has locked', async () => {
      deleteFile.mockRejectedValue(
        Object.assign(new Error('locked'), { status: statusCodes.conflict })
      )
      const visit = await changingSite()

      const response = await remove(visit)

      expect(response.headers.location).toBe(SELECT_URL)
    })

    test('reports a failed delete', async () => {
      deleteFile.mockRejectedValue(new Error('boom'))
      const visit = await changingSite()

      const response = await remove(visit)

      expect(response.statusCode).toBe(statusCodes.internalServerError)
      expect(response.result).toContain('problem deleting the file')
    })

    test('removes the file when the application is not queried', async () => {
      getApplication.mockResolvedValue(
        makeApplication({
          applicationStatus: 'InProgress',
          overseas: 'InProgress',
          bes: 'InProgress'
        })
      )
      const visit = await changingSite()

      const response = await remove(visit)

      expect(response.headers.location).toBe(CYA_URL)
      expect(deleteFile).toHaveBeenCalledWith(null, APP, 900001, 'file-a')
    })

    test('removes the file while a country change is unsaved', async () => {
      const visit = await changingSite()
      await changeCountry(visit)

      const response = await remove(visit)

      expect(deleteFile).toHaveBeenCalledWith(null, APP, 900001, 'file-a')
      expect(response.headers.location).toBe(CYA_URL)
    })

    test('makes no call when adding a registered site to the application', async () => {
      const visit = await addingRegisteredSite()

      const response = await remove(visit)

      expect(response.headers.location).toBe(CYA_URL)
      expect(deleteFile).not.toHaveBeenCalled()
    })

    test('makes no call when neither overseas sites nor BES is queried', async () => {
      const visit = await changingSite()
      getApplication.mockResolvedValue(
        makeApplication({ overseas: 'Completed', bes: 'Completed' })
      )

      const response = await remove(visit)

      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(deleteFile).not.toHaveBeenCalled()
    })
  })

  describe('returning from the evidence pages', () => {
    const backTo = (url) =>
      new RegExp(`href="${url}"[^>]*data-testid="back-link"`)

    test.each([
      ['upload', `${UPLOAD_URL}`],
      ['amend', `${UPLOAD_URL}/amend/file-a`],
      ['evidence check-your-answers', EVIDENCE_CYA_URL]
    ])('the %s page links back to the site', async (_, page) => {
      const visit = await changingSite()
      await visit(`${UPLOAD_URL}?from=site-cya`)

      const { result } = await visit(page)

      expect(result).toMatch(backTo(CYA_URL))
    })

    test('confirming goes to the site list after "Save and come back later"', async () => {
      const visit = await changingSite()
      await visit(`${UPLOAD_URL}?from=site-cya`)

      await visit(UPLOAD_URL, 'action=saveAndComeLater')
      const response = await visit(EVIDENCE_CYA_URL, 'action=confirm')

      expect(response.headers.location).toBe(SITE_LIST_URL)
    })

    test('confirming the evidence returns to the site', async () => {
      const visit = await changingSite()
      await visit(`${UPLOAD_URL}/amend/file-a?from=site-cya`)

      const response = await visit(EVIDENCE_CYA_URL, 'action=confirm')

      expect(response.headers.location).toBe(CYA_URL)
    })

    test.each([
      ['the operator did not come from the site', []],
      ['the site page was visited again', [UPLOAD_URL, CYA_URL]],
      [
        'an old evidence list link was visited since',
        [UPLOAD_URL, OLD_EVIDENCE_LIST_URL]
      ]
    ])('confirming goes to the site list when %s', async (_, pages) => {
      const visit = await changingSite()
      for (const page of pages) {
        await visit(page === UPLOAD_URL ? `${page}?from=site-cya` : page)
      }

      const response = await visit(EVIDENCE_CYA_URL, 'action=confirm')

      expect(response.headers.location).toBe(SITE_LIST_URL)
    })
  })
})
