import { beforeEach, describe, test, expect, vi } from 'vitest'

import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { operatorCanAccessOrganisation } from '../../common/helpers/reex-organisation-service.js'
import { stubApiClient } from '../../common/stub-api-client.js'
import { persistentStubApiClient } from '../../common/persistentStubApiClient.js'
import {
  MANAGE_EXPORTER_ORG,
  exporterRegistrationNumber
} from '../../common/constants/test-orgs.js'
import { currentYear } from '../../common/helpers/currentYear.js'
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

// Read before any test spies on apiClient, which in tests is this same client.
const persistentGet = persistentStubApiClient.get

// RA-659: the change application, declaration, payment and submitted pages
// on the manage path, read through the registration-scoped endpoints.
const PAGE = `${MANAGE_URL}/change-application`
const DECLARATION = `${PAGE}/declaration`
const PAYMENT = `${PAGE}/payment`
const SUBMITTED = `${PAGE}/submitted`
const MANAGE_SITES = `${MANAGE_URL}/overseas-sites`
const SUBMITTED_APPLICATIONS = `${MANAGE_URL}/change-applications`
const APP = 'app-current'
const ITEM_BASE = `/accreditation/manage-overseas-sites/${APP}`
const REGISTRATION_API = `/api/v1/accreditation-changes/reex-org-123/registrations/${REGISTRATION_ID}/${MATERIAL}`

function requestSite(overrides = {}) {
  return {
    siteId: 900182,
    orsId: '002',
    siteName: 'Denmark PR',
    answers: {},
    effective: {
      addressLine1: 'Ejbyvvej',
      country: 'Denmark',
      coordinates: '55.1, 10.2',
      operationCodes: ['R3'],
      conditionsOfExport: null
    },
    missingFields: ['conditionsOfExport', 'besEvidence'],
    isComplete: false,
    itemId: '6f1c2d0e-0000-4000-8000-000000900182',
    changeType: 'add-overseas-site',
    status: 'InProgress',
    accreditationApplicationId: APP,
    ...overrides
  }
}

const complete = (overrides = {}) =>
  requestSite({ isComplete: true, missingFields: [], ...overrides })

const update = complete({
  siteId: 900181,
  orsId: '001',
  siteName: 'Rotterdam Recycling',
  changeType: 'update-overseas-site',
  selected: true
})

// The backend's charge for n sites (pence).
const chargeOf = (n) => ({
  chargeableSites: n,
  chargePerSitePence: 32800,
  totalPence: n * 32800
})

function draftOf(sites, charged = sites.filter((s) => !isUpdate(s)).length) {
  return {
    requestId: 'req-1',
    status: 'InProgress',
    sites,
    isComplete: sites.every((s) => s.isComplete),
    charge: chargeOf(charged),
    tonnageBandUpgrade: null
  }
}

function isUpdate(site) {
  return site.changeType === 'update-overseas-site'
}

function apiError(status, response) {
  return Object.assign(new Error(`HTTP ${status}`), { status, response })
}

/**
 * The manage page's reads, the registration view and the registration's
 * draft (a 404 when `draft` is null), routed by URL.
 */
function mockReads({
  draft = null,
  view = {},
  registration = approvedRegistration,
  apps = [makeManageApp({ orgId: 50018, overseasSites: { sites: [] } })]
} = {}) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url.startsWith('/api/v1/registrations/')) {
      return registration
    }
    if (url === `${REGISTRATION_API}/requests/current`) {
      if (draft instanceof Error) {
        throw draft
      }
      if (!draft) {
        throw apiError(404)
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

describe('#changeApplication (RA-659)', () => {
  const page = setupManagePageServer()
  const { get } = page
  const post = (url, payload) =>
    page.server.inject({ method: 'POST', url, payload })

  test.each([PAGE, DECLARATION, SUBMITTED])(
    'GET %s is 404 while in-year changes are off, without reading data',
    async (url) => {
      page.setInYearChangesEnabled(false)
      const spy = mockReads()
      const { statusCode } = await get(url)
      expect(statusCode).toBe(statusCodes.notFound)
      expect(spy).not.toHaveBeenCalled()
    }
  )

  test('returns 404 for a registration-only reprocessor', async () => {
    mockReads({ registration: registrationOnlyReprocessor, apps: [] })
    const { statusCode } = await get(
      `/manage/org-123/${registrationOnlyReprocessor.registrationNumber}/Glass/change-application`
    )
    expect(statusCode).toBe(statusCodes.notFound)
  })

  // RA-698 AC05/AC09: an open query holds only the queried ORS, so
  // the change application, its declaration and submitted pages still render.
  describe('while the regulator has a query open on another ORS (RA-698)', () => {
    const queriedRequest = {
      requestId: 'req-0',
      status: 'Submitted',
      submissionReference: 'SUB-2026-0007',
      sites: [
        complete({
          siteId: 900184,
          orsId: '004',
          siteName: 'Bergen factory',
          status: 'Queried'
        })
      ],
      charge: { chargeableSites: 0 }
    }
    const view = { hasOpenQuery: true, requests: [queriedRequest] }

    test('the change application renders', async () => {
      mockReads({ draft: draftOf([complete()]), view })
      const { statusCode, result } = await get(PAGE)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        /data-testid="page-heading">In-year change application</
      )
    })

    test('the declaration renders', async () => {
      mockReads({ draft: draftOf([complete()]), view })
      const { statusCode, result } = await get(DECLARATION)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="declaration-bullets"')
    })

    test('the submitted page renders', async () => {
      mockReads({ view })
      const { statusCode, result } = await get(SUBMITTED)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="submitted-reference"')
    })
  })

  // RA-938: a registration-only operator's registration that is not imported
  // into our DB has a registration view that 404s, so there is nothing to
  // change yet: back to the (empty) Manage ORS list.
  describe('a registration not imported (RA-938)', () => {
    test.each([
      ['GET', PAGE],
      ['POST', PAGE],
      ['GET', DECLARATION],
      ['POST', DECLARATION],
      ['GET', PAYMENT],
      ['GET', SUBMITTED]
    ])('%s %s redirects to the Manage ORS list', async (method, url) => {
      registrationOnly({ draft: draftOf([complete()]), view: apiError(404) })
      const { statusCode, headers } = await page.server.inject({ method, url })
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(MANAGE_SITES)
    })

    test('redirects even when the draft read fails too', async () => {
      registrationOnly({ draft: apiError(500), view: apiError(404) })
      const { statusCode, headers } = await get(PAGE)
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(MANAGE_SITES)
    })

    test('any other failure reading the view is not hidden', async () => {
      registrationOnly({ view: apiError(500) })
      const { statusCode } = await get(PAGE)
      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test("an accredited operator's view 404 is not hidden", async () => {
      mockReads({ view: apiError(404) })
      const { statusCode } = await get(PAGE)
      expect(statusCode).toBe(statusCodes.internalServerError)
    })
  })

  describe('change application', () => {
    test('AC03/AC04/AC10: lists the draft sites, the per-ORS charge and total, and Add to this application', async () => {
      const spy = mockReads({
        draft: draftOf([
          complete(),
          complete({ siteId: 900184, orsId: '004', siteName: 'Bergen' })
        ])
      })
      const { statusCode, result } = await get(PAGE)

      expect(statusCode).toBe(statusCodes.ok)
      expect(spy).toHaveBeenCalledWith(`${REGISTRATION_API}/requests/current`)
      expect(result).toContain('data-testid="request-row-002"')
      expect(result).toContain('data-testid="request-row-004"')
      expect(result).toMatch(
        /data-testid="request-site-name-002">[\s\S]*?<span[^>]*>Ejbyvvej, Denmark<\/span>/
      )
      // RA-717 (Figma "Request"): one Draft status for the application,
      // each row's charge and the charge per new ORS, in whole pounds.
      expect(result).toMatch(
        /govuk-tag--grey" data-testid="request-status">Draft</
      )
      expect(result).not.toContain('data-testid="request-status-002"')
      expect(result).toMatch(/data-testid="request-charge-002">£328.00</)
      expect(result).toContain(
        'Each new overseas reprocessing site that you add to your 2027 accreditation for plastic (A27EX0500180001PL) is charged at £328.00.'
      )
      expect(result).toContain(
        'Payment details will be given after the application is submitted to the regulator.'
      )
      expect(result).toMatch(/data-testid="charge-total">£656.00</)
      expect(result).toMatch(
        /data-testid="page-heading">In-year change application</
      )
      expect(result).toMatch(/<th[^>]*>Application type<\/th>/)
      expect(result).toMatch(
        new RegExp(
          `href="${MANAGE_SITES}"[^>]*data-testid="add-another-request">Add to this application<`
        )
      )
      expect(result).toMatch(
        new RegExp(`href="${MANAGE_SITES}"[^>]*data-testid="back-link"`)
      )
      expect(result).toContain(`href="${ITEM_BASE}/add/900184"`)
    })

    // RA-676: a withdrawal opens its own page and is taken out by its remove.
    test('a withdrawal opens its page and can be removed', async () => {
      mockReads({
        draft: draftOf([{ ...update, changeType: 'withdraw-overseas-site' }])
      })
      const { result } = await get(PAGE)

      expect(result).toMatch(
        /data-testid="request-type-001">Withdraw approved ORS</
      )
      expect(result).toContain(
        `href="${ITEM_BASE}/withdraw/900181" data-testid="request-view-001"`
      )
      expect(result).toContain(`action="${ITEM_BASE}/update/900181/cancel"`)
      expect(result).toContain('data-testid="request-charge-001">-<')
    })

    test('RA-682: an update opens its details, can be removed, and alone shows no charge', async () => {
      mockReads({ draft: draftOf([update]) })
      const { result } = await get(PAGE)

      expect(result).toMatch(
        /data-testid="request-type-001">Update approved ORS</
      )
      expect(result).toContain(
        `href="${ITEM_BASE}/update/900181" data-testid="request-view-001"`
      )
      expect(result).toContain(`action="${ITEM_BASE}/update/900181/cancel"`)
      expect(result).not.toContain('data-testid="charge-inset"')
    })

    // RA-875 (Q46/Q47): adding a registered ORS to the accreditation is taken
    // out by the same red Remove, and comes back to this page.
    test('an add to accreditation item has the red Remove button, returning here', async () => {
      mockReads({ draft: draftOf([complete()]) })
      const { result } = await get(PAGE)

      expect(result).toMatch(
        new RegExp(
          `<form method="post" action="${ITEM_BASE}/add/900182/cancel\\?from=change-application"[\\s\\S]*?` +
            'select-overseas-sites-link-button--red[^>]*data-testid="request-remove-002">Remove<span class="govuk-visually-hidden"> Denmark PR</span></button>'
        )
      )
    })

    test('links each item to its own accreditation’s step pages', async () => {
      mockReads({
        draft: draftOf([complete({ accreditationApplicationId: 'app-other' })])
      })
      const { result } = await get(PAGE)
      expect(result).toContain(
        'href="/accreditation/manage-overseas-sites/app-other/add/900182"'
      )
    })

    test('with no draft there is nothing to continue', async () => {
      mockReads()
      const { statusCode, result } = await get(PAGE)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        /data-testid="no-requests">You have no in-year change applications in progress\.</
      )
      expect(result).not.toContain('data-testid="continue-button"')
    })

    test('is served to a registration-only exporter', async () => {
      registrationOnly()
      const { statusCode, result } = await get(PAGE)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="no-requests"')
    })

    test('a backend failure reading the draft is not hidden', async () => {
      mockReads({ draft: apiError(500) })
      const { statusCode } = await get(PAGE)
      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('Continue with an incomplete site stays on the page and names it', async () => {
      mockReads({ draft: draftOf([requestSite(), update]) })
      const { statusCode, result } = await post(PAGE)
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Denmark PR (002) is missing information')
      expect(result).toContain(
        `href="${ITEM_BASE}/add/900182" data-testid="error-request-002"`
      )
    })

    // RA-935: an approved ORS update is incomplete while a required answer
    // the ORS holds none of is still to be added.
    test('Continue with an update still missing its Basel codes names it, linking to the ORS', async () => {
      mockReads({
        draft: draftOf([
          { ...update, isComplete: false, missingFields: ['baselCodes'] }
        ])
      })
      const { statusCode, result } = await post(PAGE)
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain(
        'Rotterdam Recycling (001) is missing information'
      )
      expect(result).toContain(
        `href="${ITEM_BASE}/update/900181" data-testid="error-request-001"`
      )
    })

    // RA-935: an update that changes nothing is not missing information.
    describe('an update that changes nothing', () => {
      const unchanged = (overrides = {}) => ({
        ...update,
        isComplete: false,
        missingFields: ['changes'],
        ...overrides
      })
      const REGISTERED_ORS = `${MANAGE_URL}/update-registered-ors/003`
      const unchangedRegistered = () =>
        unchanged({
          siteId: 900183,
          orsId: '003',
          siteName: 'Porto Plastics',
          selected: false,
          accreditationApplicationId: null
        })

      test('an approved ORS update says so, linking to the ORS', async () => {
        mockReads({ draft: draftOf([unchanged()]) })
        const { statusCode, result } = await post(PAGE)
        expect(statusCode).toBe(statusCodes.badRequest)
        expect(result).toContain(
          `<a href="${ITEM_BASE}/update/900181" data-testid="error-request-001">You have not made any changes to Rotterdam Recycling (001)</a>`
        )
        expect(result).not.toContain('is missing information')
      })

      test('a registered ORS update says so, linking to its details page', async () => {
        registrationOnly({ draft: draftOf([unchangedRegistered()], 0) })
        const { statusCode, result } = await post(PAGE)
        expect(statusCode).toBe(statusCodes.badRequest)
        expect(result).toContain(
          `<a href="${REGISTERED_ORS}" data-testid="error-request-003">You have not made any changes to Porto Plastics (003)</a>`
        )
      })

      test('in Welsh, it says so in Welsh, linking to the Welsh details page', async () => {
        registrationOnly({ draft: draftOf([unchangedRegistered()], 0) })
        const { statusCode, result } = await post(`/cy${PAGE}`)
        expect(statusCode).toBe(statusCodes.badRequest)
        expect(result).toContain(
          `<a href="/cy${REGISTERED_ORS}" data-testid="error-request-003">[Welsh] You have not made any changes to Porto Plastics (003)</a>`
        )
      })

      test('with answers missing too, it still says so', async () => {
        mockReads({
          draft: draftOf([
            unchanged({ missingFields: ['changes', 'baselCodes'] })
          ])
        })
        const { statusCode, result } = await post(PAGE)
        expect(statusCode).toBe(statusCodes.badRequest)
        expect(result).toContain(
          `<a href="${ITEM_BASE}/update/900181" data-testid="error-request-001">You have not made any changes to Rotterdam Recycling (001)</a>`
        )
        expect(result).not.toContain('is missing information')
      })
    })

    test('Continue with a complete request goes to the declaration', async () => {
      mockReads({ draft: draftOf([complete()]) })
      const { headers } = await post(PAGE)
      expect(headers.location).toBe(DECLARATION)
    })

    test('Continue with no draft returns to Manage ORS', async () => {
      mockReads()
      const { headers } = await post(PAGE)
      expect(headers.location).toBe(MANAGE_SITES)
    })

    // RA-495: sites the backend refused at submit for their BES files.
    test('names each site refused at submit for its BES files, linking to its summary', async () => {
      mockReads({
        draft: draftOf([
          complete(),
          complete({ siteId: 900184, orsId: '004', siteName: 'Bergen' })
        ])
      })
      const { result } = await get(
        `${PAGE}?maxFiles=900182&duplicateFilename=900184,900182,999999`
      )

      expect(result).toContain(
        `href="${ITEM_BASE}/add/900182?reason=maxFiles" data-testid="error-request-002-maxFiles">You can only upload a maximum of 10 files`
      )
      expect(result).toContain(
        `href="${ITEM_BASE}/add/900184?reason=duplicateFilename" data-testid="error-request-004-duplicateFilename">`
      )
      expect(result).toContain(
        'data-testid="error-request-002-duplicateFilename"'
      )
      expect(result).not.toContain('999999')
    })
  })

  describe('declaration', () => {
    test('AC05: the existing declaration page, back to the change application', async () => {
      mockReads({ draft: draftOf([complete()]) })
      const { statusCode, result } = await get(DECLARATION)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="declaration-bullets"')
      expect(result).toMatch(
        new RegExp(`href="${PAGE}"[^>]*data-testid="back-link"`)
      )
    })

    test('is not reachable while the request is incomplete', async () => {
      mockReads({ draft: draftOf([requestSite()]) })
      const { headers } = await get(DECLARATION)
      expect(headers.location).toBe(PAGE)
    })

    test('requires a name and job title', async () => {
      mockReads()
      const { statusCode, result } = await post(DECLARATION, {
        submitAction: 'submit'
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="full-name-error"')
    })

    test('save and come back later returns to Manage ORS', async () => {
      mockReads()
      const { headers } = await post(DECLARATION, {
        submitAction: 'saveAndComeLater'
      })
      expect(headers.location).toBe(MANAGE_SITES)
    })

    test('AC07: submits the registration’s draft and, with a charge, goes on to choose how to pay for it (RA-718)', async () => {
      mockReads()
      const requestId = '7a1c2d0e-0000-4000-8000-000000000004'
      const submit = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue({ requestId, charge: chargeOf(1) })
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })

      expect(submit).toHaveBeenCalledWith(
        `${REGISTRATION_API}/requests/current/submit`,
        expect.objectContaining({
          fullName: 'Jane Smith',
          jobTitle: 'Director',
          // The reference the payment page shows (England exporter, org 50018).
          paymentReference: 'PR/PK/EXP/50018'
        }),
        { timeout: 20000 }
      )
      expect(headers.location).toBe(
        `${SUBMITTED_APPLICATIONS}/${requestId}/pay`
      )
    })

    // RA-900 AC01: whether or not the regulator takes card payments, the
    // submitted page decides how to pay, so submitting never reads the
    // payment status.
    test('with a charge goes to the submitted page without reading the payment status', async () => {
      const spy = mockReads()
      const requestId = '7a1c2d0e-0000-4000-8000-000000000007'
      vi.spyOn(apiClient, 'post').mockResolvedValue({
        requestId,
        charge: chargeOf(1)
      })
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(headers.location).toBe(
        `${SUBMITTED_APPLICATIONS}/${requestId}/pay`
      )
      expect(
        spy.mock.calls.filter(([url]) => url.includes('/payment-status'))
      ).toEqual([])
    })

    test('AC05/AC06: with nothing to pay goes to the confirmation', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockResolvedValue({
        requestId: 'req-2',
        charge: chargeOf(0)
      })
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(headers.location).toBe(`${SUBMITTED}?request=req-2`)
    })

    test('with no request in the reply goes to the pay page for the newest charged one', async () => {
      const requestId = '7a1c2d0e-0000-4000-8000-00000000000a'
      mockReads({
        view: {
          requests: [
            { requestId: 'free', status: 'Submitted', charge: chargeOf(0) },
            { requestId, status: 'Submitted', charge: chargeOf(1) }
          ]
        }
      })
      vi.spyOn(apiClient, 'post').mockResolvedValue(undefined)
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(headers.location).toBe(
        `${SUBMITTED_APPLICATIONS}/${requestId}/pay`
      )
    })

    test('with no request in the reply and none charged found goes back to Manage ORS', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockResolvedValue(undefined)
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(headers.location).toBe(MANAGE_SITES)
    })

    test('with no request in the reply and the submitted requests unreadable goes back to Manage ORS', async () => {
      const spy = mockReads()
      const reads = spy.getMockImplementation()
      let viewReads = 0
      spy.mockImplementation(async (url, ...rest) => {
        if (url === REGISTRATION_API && ++viewReads > 1) {
          throw apiError(500)
        }
        return reads(url, ...rest)
      })
      vi.spyOn(apiClient, 'post').mockResolvedValue(undefined)
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(viewReads).toBe(2)
      expect(headers.location).toBe(MANAGE_SITES)
    })

    test('a registration-only operator submits with no payment reference', async () => {
      registrationOnly()
      const submit = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue({ requestId: 'req-3', charge: chargeOf(0) })
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(submit.mock.calls[0][1].paymentReference).toBeNull()
      expect(headers.location).toBe(`${SUBMITTED}?request=req-3`)
    })

    test.each([404, 409])(
      'a submit with nothing left to submit (%s) returns to Manage ORS',
      async (status) => {
        mockReads()
        vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(status))
        const { headers } = await post(DECLARATION, {
          fullName: 'Jane Smith',
          jobTitle: 'Director'
        })
        expect(headers.location).toBe(MANAGE_SITES)
      }
    )

    test('a submit refused for BES files goes back to the change application naming each site', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        apiError(
          422,
          JSON.stringify({
            errors: {
              'sites[900182].besEvidenceMaxFiles': ['max'],
              'sites[900184].besEvidenceDuplicateFilename': ['dup'],
              'sites[900185].conditionsOfExport': ['missing']
            }
          })
        )
      )
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(headers.location).toBe(
        `${PAGE}?maxFiles=900182&duplicateFilename=900184`
      )
    })

    test('an incomplete request at submit goes back to the change application', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(422))
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(headers.location).toBe(PAGE)
    })

    test('a failed submit keeps the operator on the declaration with an error', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(503))
      const { statusCode, result } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('value="Jane Smith"')
    })
  })

  // RA-600 / RA-659: this old address goes on to Pay by bank transfer, under the
  // change request (its own tests are in manage-overseas-sites).
  describe('payment', () => {
    const named = '7a1c2d0e-0000-4000-8000-000000000005'
    const newest = '7a1c2d0e-0000-4000-8000-000000000006'
    const charged = (requestId) => ({
      requestId,
      status: 'Submitted',
      charge: chargeOf(1)
    })

    test('goes to Pay by bank transfer for the request named', async () => {
      mockReads({ view: { requests: [charged(newest), charged(named)] } })
      const { headers } = await get(`${PAYMENT}?request=${named}`)
      expect(headers.location).toBe(
        `${SUBMITTED_APPLICATIONS}/${named}/bank-transfer`
      )
    })

    test('with no request named goes to the newest charged one', async () => {
      mockReads({
        view: {
          requests: [
            { requestId: 'free', status: 'Submitted', charge: chargeOf(0) },
            charged(newest)
          ]
        }
      })
      const { headers } = await get(PAYMENT)
      expect(headers.location).toBe(
        `${SUBMITTED_APPLICATIONS}/${newest}/bank-transfer`
      )
    })

    test('with no charged request goes back to the manage page', async () => {
      mockReads()
      const { headers } = await get(PAYMENT)
      expect(headers.location).toBe(MANAGE_URL)
    })

    test('a registration-only operator has nothing to pay', async () => {
      registrationOnly()
      const { headers } = await get(PAYMENT)
      expect(headers.location).toBe(MANAGE_URL)
    })

    test('refuses a request that is not an id', async () => {
      mockReads()
      const { statusCode } = await get(`${PAYMENT}?request=nonsense`)
      expect(statusCode).toBe(statusCodes.badRequest)
    })
  })

  describe('submitted', () => {
    const WHAT_HAPPENS_NEXT =
      'A regulator will assess your application and email you when they&#39;ve made their determination.'

    test('AC06: shows the newest free request, not a newer charged one', async () => {
      mockReads({
        view: {
          requests: [
            {
              status: 'Submitted',
              submissionReference: 'SUB-2026-0009',
              sites: [{ caseManagementReference: 'IYC-ORS-2026-00009' }],
              charge: { chargeableSites: 1 }
            },
            { status: 'Submitted', sites: [], charge: { chargeableSites: 0 } },
            {
              status: 'Submitted',
              submissionReference: 'SUB-2026-0007',
              sites: [
                { caseManagementReference: 'IYC-ORS-2026-00007' },
                { caseManagementReference: 'IYC-ORS-2026-00008' }
              ],
              charge: { chargeableSites: 0 }
            }
          ]
        }
      })
      const { result } = await get(SUBMITTED)
      expect(result).toMatch(/<title>\s*Change application submitted \|/)
      expect(result).toContain(
        '<h1 class="govuk-panel__title">Change application submitted</h1>'
      )
      expect(result).toContain('SUB-2026-0007')
      expect(result).not.toContain('SUB-2026-0009')
    })

    // Figma submit-confirmation: the submission's one reference, then what
    // happens next and three links, with no back link.
    test('shows the submission reference, what happens next and the links', async () => {
      mockReads({
        view: {
          requests: [
            {
              status: 'Submitted',
              submissionReference: 'SUB-2026-0007',
              sites: [
                { caseManagementReference: 'IYC-ORS-2026-00007' },
                { caseManagementReference: 'IYC-ORS-2026-00008' }
              ],
              charge: { chargeableSites: 0 }
            }
          ]
        }
      })
      const { result } = await get(SUBMITTED)
      expect(result).toMatch(
        /Your reference number:<br>\s*<strong data-testid="submitted-reference">SUB-2026-0007<\/strong>/
      )
      expect(result).not.toContain('IYC-ORS-2026-00007')
      expect(result).toContain('What happens next')
      expect(result).toContain(WHAT_HAPPENS_NEXT)
      expect(result).toContain('What you can do now')
      expect(result).toContain(
        `href="${MANAGE_URL}/change-requests" data-testid="check-status-link">Check the status of your change application`
      )
      expect(result).toContain(
        `href="${MANAGE_SITES}" data-testid="make-another-change-link">Make another change`
      )
      expect(result).toMatch(
        new RegExp(
          `href="${MANAGE_URL}" data-testid="return-home-link">Return to home<`
        )
      )
      expect(result).not.toContain('data-testid="back-link"')
    })

    test('shows the request the declaration names, for a registration-only operator too', async () => {
      const id = '7a1c2d0e-0000-4000-8000-000000000002'
      registrationOnly({
        view: {
          requests: [
            {
              requestId: '7a1c2d0e-0000-4000-8000-000000000003',
              status: 'Submitted',
              submissionReference: 'SUB-2026-0011',
              sites: [{ caseManagementReference: 'IYC-ORS-2026-00011' }],
              charge: { chargeableSites: 0 }
            },
            {
              requestId: id,
              status: 'Submitted',
              submissionReference: 'SUB-2026-0010',
              sites: [{ caseManagementReference: 'IYC-ORS-2026-00010' }],
              charge: { chargeableSites: 0 }
            }
          ]
        }
      })
      const { result } = await get(`${SUBMITTED}?request=${id}`)
      expect(result).toContain('SUB-2026-0010')
      expect(result).not.toContain('SUB-2026-0011')
    })

    // RA-835: every free request ends with the same determination text, once,
    // and none shows the new ORS paragraph (removed from the Figma).
    test.each([
      ['updates only', ['update-overseas-site']],
      ['withdrawals only', ['withdraw-overseas-site']],
      [
        'updates and withdrawals',
        ['update-overseas-site', 'withdraw-overseas-site']
      ],
      ['a new registered ORS', ['add-new-overseas-site']],
      [
        'an update and a new registered ORS',
        ['update-overseas-site', 'add-new-overseas-site']
      ]
    ])('what happens next for %s', async (_name, changeTypes) => {
      mockReads({
        view: {
          requests: [
            {
              status: 'Submitted',
              submissionReference: 'SUB-2026-0020',
              sites: changeTypes.map((changeType) => ({ changeType })),
              charge: { chargeableSites: 0 }
            }
          ]
        }
      })
      const { result } = await get(SUBMITTED)
      const textsOf = (testId) =>
        [
          ...result.matchAll(
            new RegExp(`data-testid="${testId}">([^<]*)<`, 'g')
          )
        ].map(([, text]) => text)
      expect(textsOf('submitted-next')).toEqual([WHAT_HAPPENS_NEXT])
      expect(result).not.toContain('cannot issue PERNs')
    })

    test('with nothing submitted goes back to Manage ORS', async () => {
      mockReads()
      const { headers } = await get(SUBMITTED)
      expect(headers.location).toBe(MANAGE_SITES)
    })
  })

  // RA-659: a new ORS, free and with no ORS id until it is submitted, in the
  // same application as accreditation items.
  describe('new registered ORSs', () => {
    const NEW_ITEM = 'cccccccc-0000-4000-8000-000000000001'
    const NEW_SITE = `${MANAGE_URL}/new-overseas-site/${NEW_ITEM}`
    const newOrs = (overrides = {}) =>
      complete({
        siteId: -1,
        orsId: null,
        siteName: 'Lisbon Plastics',
        itemId: NEW_ITEM,
        changeType: 'add-new-overseas-site',
        selected: false,
        accreditationApplicationId: null,
        effective: { addressLine1: '1 Rua Nova', country: 'Portugal' },
        ...overrides
      })

    test('lists it as New registered ORS, with charge "-", View and Remove, beside a charged item', async () => {
      mockReads({ draft: draftOf([newOrs(), complete()], 1) })
      const { result } = await get(PAGE)

      expect(result).toMatch(
        new RegExp(
          `data-testid="request-site-name-${NEW_ITEM}"><strong>Lisbon Plastics</strong><br><span[^>]*>1 Rua Nova, Portugal<`
        )
      )
      expect(result).toContain(
        `data-testid="request-type-${NEW_ITEM}">New registered ORS<`
      )
      expect(result).toContain(`data-testid="request-charge-${NEW_ITEM}">-<`)
      expect(result).toContain(
        `href="${NEW_SITE}/check-your-answers" data-testid="request-view-${NEW_ITEM}"`
      )
      expect(result).toContain(`action="${NEW_SITE}/remove"`)
      expect(result).toContain(
        'data-testid="request-type-002">Add registered ORS to accreditation<'
      )
      expect(result).toContain('data-testid="request-charge-002">£328.00<')
      expect(result).toMatch(/data-testid="charge-total">£328.00</)
    })

    test('alone, it shows no charge', async () => {
      registrationOnly({ draft: draftOf([newOrs()], 0) })
      const { result } = await get(PAGE)

      expect(result).toContain(`data-testid="request-row-${NEW_ITEM}"`)
      expect(result).not.toContain('data-testid="charge-inset"')
    })

    test('AC03: an incomplete one is named, without an ORS id, linking to its answers', async () => {
      registrationOnly({
        draft: draftOf(
          [newOrs({ isComplete: false, missingFields: ['contactName'] })],
          0
        )
      })
      const { statusCode, result } = await post(PAGE, {})

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain(
        `<a href="${NEW_SITE}/check-your-answers" data-testid="error-request-${NEW_ITEM}">Lisbon Plastics is missing information</a>`
      )
    })

    test('a BES refusal naming it links to its answers', async () => {
      registrationOnly({ draft: draftOf([newOrs()], 0) })
      const { statusCode, result } = await get(`${PAGE}?maxFiles=-1`)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain(
        `href="${NEW_SITE}/check-your-answers?reason=maxFiles"`
      )
    })

    test('a complete one goes on to the declaration', async () => {
      registrationOnly({ draft: draftOf([newOrs()], 0) })
      const { headers } = await post(PAGE, {})

      expect(headers.location).toBe(DECLARATION)
    })
  })

  // A new ORS added to the accreditation is charged as an add.
  describe('new approved ORSs (RA-667)', () => {
    const APPROVED_ITEM = 'dddddddd-0000-4000-8000-000000000001'
    const REGISTERED_ITEM = 'dddddddd-0000-4000-8000-000000000002'
    const newOrs = (itemId, selected, siteName) =>
      complete({
        siteId: selected ? -1 : -2,
        orsId: null,
        siteName,
        itemId,
        changeType: 'add-new-overseas-site',
        selected,
        accreditationApplicationId: selected ? APP : null,
        effective: { addressLine1: '1 Rua Nova', country: 'Portugal' }
      })
    const mixed = () =>
      draftOf(
        [
          newOrs(APPROVED_ITEM, true, 'Lisbon Plastics'),
          newOrs(REGISTERED_ITEM, false, 'Porto Plastics')
        ],
        1
      )

    test('a mixed application shows £328.00 for the approved one, "-" for the registered one, and a total of £328.00', async () => {
      mockReads({ draft: mixed() })
      const { result } = await get(PAGE)

      expect(result).toContain(
        `data-testid="request-type-${APPROVED_ITEM}">New approved ORS<`
      )
      expect(result).toContain(
        `data-testid="request-charge-${APPROVED_ITEM}">£328.00<`
      )
      expect(result).toContain(
        `data-testid="request-type-${REGISTERED_ITEM}">New registered ORS<`
      )
      expect(result).toContain(
        `data-testid="request-charge-${REGISTERED_ITEM}">-<`
      )
      expect(result).toContain('data-testid="charge-inset"')
      expect(result).toMatch(/data-testid="charge-total">£328.00</)
    })

    test('submitting it sends the payment reference and goes on to pay', async () => {
      mockReads({ draft: mixed() })
      const requestId = '7a1c2d0e-0000-4000-8000-000000000667'
      const submit = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue({ requestId, charge: chargeOf(1) })
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })

      expect(submit).toHaveBeenCalledWith(
        `${REGISTRATION_API}/requests/current/submit`,
        expect.objectContaining({ paymentReference: 'PR/PK/EXP/50018' }),
        { timeout: 20000 }
      )
      expect(headers.location).toBe(
        `${SUBMITTED_APPLICATIONS}/${requestId}/pay`
      )
    })
  })
})

// The frontend stub API serves the registration's draft (read
// only), so the change application shows it in stub mode too.
describe('#changeApplication with the frontend stub API', () => {
  const { get } = setupManagePageServer()

  beforeEach(() => {
    vi.useRealTimers()
    vi.spyOn(apiClient, 'get').mockImplementation((url) =>
      url.startsWith('/api/v1/accreditation-changes/')
        ? persistentGet(url)
        : stubApiClient.get(url)
    )
    operatorCanAccessOrganisation.mockResolvedValue(true)
  })

  test("lists org 50018's draft, its In progress new ORSs included", async () => {
    const { statusCode, result } = await get(
      `/manage/${MANAGE_EXPORTER_ORG.orgId}/${exporterRegistrationNumber(currentYear(), MANAGE_EXPORTER_ORG.orgId)}/Plastic/change-application`
    )

    expect(statusCode).toBe(statusCodes.ok)
    const siteNames = [
      ...result.matchAll(
        /data-testid="request-site-name-[^"]+"><strong>([^<]+)</g
      )
    ].map((match) => match[1])
    expect(siteNames).toEqual([
      'Dragon Recyclers (004)',
      'Surabaya Plastic Recovery PT',
      'Valencia Reciclaje SL'
    ])
  })
})
