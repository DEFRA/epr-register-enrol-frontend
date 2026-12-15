import * as cheerio from 'cheerio'
import { describe, test, expect, vi } from 'vitest'

import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import {
  MANAGE_URL,
  approvedRegistration,
  makeManageApp,
  registrationOnlyExporter
} from '../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../common/test-helpers/manage-page.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

// RA-497: the tonnage band upgrade journey on the manage path, for an
// exporter or a reprocessor with an Approved current-year accreditation.

const ENTRY = `${MANAGE_URL}/upgrade-tonnage`
const BAND = `${ENTRY}/band`
const TOP_BAND = `${ENTRY}/top-band`
const REVIEW = `${ENTRY}/review`
const CANCEL = `${ENTRY}/cancel`
const DECLARATION = `${ENTRY}/declaration`
const APP = 'app-current'
const API = `/api/v1/accreditation-changes/reex-org-123/${APP}/tonnage-band-upgrade`
const DRAFT_API = `${API}/requests/current`
const REQ = '7a1c2d0e-0000-4000-8000-0000000000a1'
// Spec AC6: the submitted application page, as the landing's View and pay.
const UNPAID_APPLICATION = `${MANAGE_URL}/change-applications/${REQ}`
const PENDING_LIST = `${MANAGE_URL}/change-requests?type=upgrade-tonnage-band`

function apiError(status, response) {
  return Object.assign(new Error(`HTTP ${status}`), { status, response })
}

const noneState = {
  state: 'None',
  requestId: null,
  currentBand: 'UpTo500',
  currentBandAssumed: false,
  higherBands: ['UpTo5000', 'UpTo10000', 'Over10000']
}

// Spec AC17: no band recorded, so the backend assumes Up to 500 tonnes.
const assumedState = { ...noneState, currentBandAssumed: true }

const ASSUMED_BANNER =
  'We do not have a tonnage band recorded for this accreditation, so we have shown it as Up to 500 tonnes. If this is wrong, contact your regulator before you continue.'

function draftRequest(overrides = {}) {
  return {
    requestId: REQ,
    status: 'InProgress',
    sites: [],
    tonnageBandUpgrade: {
      itemId: 'item-tonnage',
      changeType: 'upgrade-tonnage-band',
      status: 'InProgress',
      fromBand: 'UpTo500',
      requestedBand: 'UpTo5000',
      caseManagementReference: null,
      charge: {
        bandDifferencePence: 163800,
        adminFeePence: 10000,
        totalPence: 173800
      }
    },
    charge: { chargeableSites: 0, chargePerSitePence: 0, totalPence: 173800 },
    ...overrides
  }
}

/**
 * The manage page's reads, the upgrade's state and its draft (a 404 when
 * `draft` is null), routed by URL.
 */
function mockReads({
  state = noneState,
  draft = null,
  registration = approvedRegistration,
  apps = [makeManageApp({ orgId: 50018, wasteProcessingType: 'reprocessor' })]
} = {}) {
  const orThrow = (value) => {
    if (value instanceof Error) {
      throw value
    }
    return value
  }
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url.startsWith('/api/v1/registrations/')) {
      return registration
    }
    if (url === API) {
      return orThrow(state)
    }
    if (url === DRAFT_API) {
      return orThrow(draft ?? apiError(statusCodes.notFound))
    }
    const lastSegment = url.split('/').pop()
    return apps.find((app) => app.id === lastSegment) ?? apps
  })
}

const testIdText = ($, testId) =>
  $(`[data-testid="${testId}"]`).first().text().replace(/\s+/g, ' ').trim()

describe('#upgradeTonnage (RA-497)', () => {
  const page = setupManagePageServer()
  const { get } = page
  const post = (url, payload = {}) =>
    page.server.inject({ method: 'POST', url, payload })

  describe('access', () => {
    test.each([ENTRY, BAND, TOP_BAND, REVIEW, DECLARATION])(
      'GET %s is 404 while in-year changes are off, without reading data',
      async (url) => {
        page.setInYearChangesEnabled(false)
        const spy = mockReads()
        const { statusCode } = await get(url)
        expect(statusCode).toBe(statusCodes.notFound)
        expect(spy).not.toHaveBeenCalled()
      }
    )

    test('is 404 for a registration-only operator', async () => {
      mockReads({ registration: registrationOnlyExporter, apps: [] })
      const { statusCode } = await get(ENTRY)
      expect(statusCode).toBe(statusCodes.notFound)
    })
  })

  describe('the Upgrade tonnage link (Spec AC6)', () => {
    test.each([
      ['None', null, BAND],
      ['TopBand', null, TOP_BAND],
      ['Draft', REQ, REVIEW],
      ['Unpaid', REQ, UNPAID_APPLICATION],
      [
        'Pending',
        REQ,
        `${MANAGE_URL}/change-requests?type=upgrade-tonnage-band`
      ]
    ])('%s goes to its page', async (state, requestId, location) => {
      mockReads({ state: { ...noneState, state, requestId } })
      const { statusCode, headers } = await get(ENTRY)
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(location)
    })

    test('works for an exporter too', async () => {
      mockReads({ apps: [makeManageApp({ orgId: 50018 })] })
      const { headers } = await get(ENTRY)
      expect(headers.location).toBe(BAND)
    })

    test('keeps the Welsh prefix', async () => {
      mockReads()
      const { headers } = await get(`/cy${ENTRY}`)
      expect(headers.location).toBe(`/cy${BAND}`)
    })

    test.each([ENTRY, BAND, REVIEW])(
      'AC17: an accreditation the backend will not upgrade says so on %s, not a redirect',
      async (url) => {
        mockReads({
          state: apiError(statusCodes.conflict),
          draft: draftRequest()
        })
        const { statusCode, result } = await get(url)
        expect(statusCode).toBe(statusCodes.ok)
        const $ = cheerio.load(result)
        expect(testIdText($, 'cannot-upgrade-heading')).toBe(
          'You cannot upgrade your tonnage band'
        )
        expect(testIdText($, 'page-caption')).toBe(
          'Acme Recycling Ltd (2027, Plastic)'
        )
        expect(testIdText($, 'cannot-upgrade-body')).toBe(
          'Contact your regulator if you think you should be able to.'
        )
        expect($('[data-testid=return-home]').attr('href')).toBe(MANAGE_URL)
        expect(testIdText($, 'return-home')).toBe('Return to home')
      }
    )

    test('AC17: the cannot upgrade page keeps the Welsh prefix', async () => {
      mockReads({ state: apiError(statusCodes.conflict) })
      const { statusCode, result } = await get(`/cy${ENTRY}`)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('[data-testid=return-home]').attr('href')).toBe(
        `/cy${MANAGE_URL}`
      )
      expect(testIdText($, 'cannot-upgrade-heading')).toBe(
        '[Welsh] You cannot upgrade your tonnage band'
      )
    })

    test('a backend failure shows the service problem page', async () => {
      mockReads({ state: apiError(statusCodes.serviceUnavailable) })
      const { statusCode } = await get(ENTRY)
      expect(statusCode).toBe(statusCodes.internalServerError)
    })
  })
  describe('band selection', () => {
    test('AC02: shows the current band and a radio for each higher band only', async () => {
      mockReads({
        state: {
          ...noneState,
          currentBand: 'UpTo5000',
          higherBands: ['UpTo10000', 'Over10000']
        }
      })
      const { statusCode, result } = await get(BAND)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect(testIdText($, 'page-heading')).toBe('Upgrade tonnage')
      expect(testIdText($, 'page-caption')).toBe(
        'Acme Recycling Ltd (2027, Plastic)'
      )
      expect(testIdText($, 'current-band')).toBe(
        'Your current tonnage is Up to 5,000 tonnes'
      )
      expect($('[data-testid=current-band] strong').text()).toBe(
        'Up to 5,000 tonnes'
      )
      const radios = $('input[name=requestedBand]')
      expect(radios.map((_, el) => $(el).val()).get()).toEqual([
        'UpTo10000',
        'Over10000'
      ])
      expect(testIdText($, 'band-label-UpTo10000')).toBe('Up to 10,000 tonnes')
      expect(radios.filter('[checked]')).toHaveLength(0)
      expect(testIdText($, 'continue-button')).toBe('Save and continue')
      expect($('[data-testid=back-link]').attr('href')).toBe(MANAGE_URL)
    })

    test('a draft has its band selected', async () => {
      mockReads({
        state: { ...noneState, state: 'Draft', requestId: REQ },
        draft: draftRequest()
      })
      const { result } = await get(BAND)
      const $ = cheerio.load(result)
      expect($('input[name=requestedBand][checked]').val()).toBe('UpTo5000')
      expect($('[data-testid=back-link]').attr('href')).toBe(REVIEW)
    })

    test.each([
      ['TopBand', TOP_BAND],
      ['Unpaid', UNPAID_APPLICATION],
      ['Pending', PENDING_LIST]
    ])('%s is not offered a band', async (state, location) => {
      mockReads({ state: { ...noneState, state, requestId: REQ } })
      const { headers } = await get(BAND)
      expect(headers.location).toBe(location)
    })

    test.each([
      [{}],
      [{ requestedBand: 'UpTo500' }],
      [{ requestedBand: 'nonsense' }]
    ])(
      'AC06: Save and continue without a higher band says so (%o)',
      async (payload) => {
        mockReads()
        const save = vi.spyOn(apiClient, 'post')
        const { statusCode, result } = await post(BAND, payload)
        expect(statusCode).toBe(statusCodes.badRequest)
        const $ = cheerio.load(result)
        expect($('[data-testid=error-summary] a').text().trim()).toBe(
          'Select a higher tonnage band'
        )
        expect($('[data-testid=error-summary] a').attr('href')).toBe(
          '#requestedBand'
        )
        expect(testIdText($, 'field-error')).toBe(
          'Error: Select a higher tonnage band'
        )
        expect($('title').text()).toMatch(/^\s*Error: Upgrade tonnage/)
        expect(save).not.toHaveBeenCalled()
      }
    )

    test('starts the draft with the band and goes on to the review', async () => {
      mockReads()
      const save = vi.spyOn(apiClient, 'post').mockResolvedValue(draftRequest())
      const { headers } = await post(BAND, { requestedBand: 'UpTo10000' })
      expect(save).toHaveBeenCalledWith(DRAFT_API, {
        requestedBand: 'UpTo10000'
      })
      expect(headers.location).toBe(REVIEW)
    })

    test('changes a draft’s band', async () => {
      mockReads({ state: { ...noneState, state: 'Draft', requestId: REQ } })
      const save = vi
        .spyOn(apiClient, 'patch')
        .mockResolvedValue(draftRequest())
      const { headers } = await post(BAND, { requestedBand: 'Over10000' })
      expect(save).toHaveBeenCalledWith(DRAFT_API, {
        requestedBand: 'Over10000'
      })
      expect(headers.location).toBe(REVIEW)
    })

    test('the backend refusing the band shows the error', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        apiError(
          statusCodes.badRequest,
          JSON.stringify({
            errors: { requestedBand: ['Select a higher tonnage band'] }
          })
        )
      )
      const { statusCode, result } = await post(BAND, {
        requestedBand: 'UpTo5000'
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(testIdText(cheerio.load(result), 'field-error')).toBe(
        'Error: Select a higher tonnage band'
      )
    })

    test('an upgrade that can no longer start goes back to the link', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        apiError(statusCodes.conflict)
      )
      const { headers } = await post(BAND, { requestedBand: 'UpTo5000' })
      expect(headers.location).toBe(ENTRY)
    })

    test('a backend failure saving is not hidden', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        apiError(statusCodes.internalServerError)
      )
      const { statusCode } = await post(BAND, { requestedBand: 'UpTo5000' })
      expect(statusCode).toBe(statusCodes.internalServerError)
    })
  })
  describe('assumed band (Spec AC17)', () => {
    test.each([
      ['the band page', BAND],
      ['the review page', REVIEW]
    ])('%s warns that the band was assumed', async (_, url) => {
      mockReads({ state: assumedState, draft: draftRequest() })
      const { statusCode, result } = await get(url)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      const banner = $('[data-testid=assumed-band-banner]')
      expect(banner).toHaveLength(1)
      expect(banner.hasClass('govuk-notification-banner--success')).toBe(false)
      expect(
        banner.find('.govuk-notification-banner__title').text().trim()
      ).toBe('Important')
      expect(
        banner
          .find('.govuk-notification-banner__content')
          .text()
          .replace(/\s+/g, ' ')
          .trim()
      ).toBe(ASSUMED_BANNER)
    })

    test.each([
      ['the band page', BAND],
      ['the review page', REVIEW]
    ])('%s has no warning when the band was recorded', async (_, url) => {
      mockReads({ draft: draftRequest() })
      const { result } = await get(url)
      const $ = cheerio.load(result)
      expect($('[data-testid=assumed-band-banner]')).toHaveLength(0)
    })

    test('the warning is in Welsh on the Welsh page', async () => {
      mockReads({ state: assumedState })
      const { result } = await get(`/cy${BAND}`)
      const $ = cheerio.load(result)
      expect(testIdText($, 'assumed-band-banner')).toContain(
        `[Welsh] ${ASSUMED_BANNER}`
      )
    })
  })

  describe('top band (Figma 1:6563)', () => {
    test('AC03: says there is no higher band, with the band and a way home', async () => {
      mockReads({
        state: {
          ...noneState,
          state: 'TopBand',
          currentBand: 'Over10000',
          higherBands: []
        }
      })
      const { statusCode, result } = await get(TOP_BAND)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect(testIdText($, 'page-heading')).toBe(
        "You're already on the highest tonnage band"
      )
      expect(testIdText($, 'page-caption')).toBe(
        'Acme Recycling Ltd (2027, Plastic)'
      )
      expect(testIdText($, 'row-band-label')).toBe('Your tonnage band')
      expect(testIdText($, 'row-band-value')).toBe('More than 10,000 tonnes')
      expect(testIdText($, 'no-higher-band')).toBe(
        "You cannot upgrade your tonnage band because there's no higher band for this accreditation."
      )
      expect(testIdText($, 'contact-regulator')).toBe(
        'If you think your band is wrong, contact your regulator.'
      )
      expect($('[data-testid=return-home]').attr('href')).toBe(MANAGE_URL)
      expect(testIdText($, 'return-home')).toBe('Return to home')
      expect($('[data-testid=back-link]').attr('href')).toBe(MANAGE_URL)
    })

    test('is not shown below the top band', async () => {
      mockReads()
      const { headers } = await get(TOP_BAND)
      expect(headers.location).toBe(BAND)
    })
  })
  describe('review (AC08)', () => {
    // Figma 1:6235: the in-year change application page, before the declaration.
    test('shows the upgrade as the in-year change application page does, with a way to change the band', async () => {
      mockReads({ draft: draftRequest() })
      const { statusCode, result } = await get(REVIEW)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect(testIdText($, 'page-heading')).toBe('In-year change application')
      expect($('[data-testid=page-heading]').hasClass('govuk-heading-xl')).toBe(
        true
      )
      expect(testIdText($, 'page-caption')).toBe(
        'Acme Recycling Ltd (2027, Plastic)'
      )
      expect($('hr.govuk-section-break--visible')).toHaveLength(1)
      const status = $('[data-testid=request-status]')
      expect(status.text().trim()).toBe('Draft')
      expect(status.hasClass('govuk-tag--grey')).toBe(true)
      expect(testIdText($, 'application-sites-heading')).toBe('Tonnage band')
      const row = $('[data-testid="application-site"]')
      expect(row).toHaveLength(1)
      expect(row.find('strong').first().text()).toBe('Up to 5,000 tonnes')
      expect(row.text()).toContain('Current tonnage band: Up to 500 tonnes')
      expect(testIdText($, 'request-type-item-tonnage')).toBe('Upgrade tonnage')
      expect(testIdText($, 'site-charge')).toBe('£1,738.00')
      expect($('[data-testid=site-view-link]')).toHaveLength(0)
      expect($('[data-testid=change-band-link]').attr('href')).toBe(BAND)
      expect(testIdText($, 'change-band-link')).toBe('Change new tonnage band')
      expect(testIdText($, 'admin-fee-notice')).toBe(
        'There’s a £100 admin charge for tonnage band upgrades.'
      )
      expect(testIdText($, 'outstanding-total')).toBe('£1,738.00')
      expect($('[data-testid=outstanding-charge]').text()).not.toContain(
        'submitted'
      )
      expect($('[data-testid=charges]')).toHaveLength(0)
      expect($('[data-testid=band-summary]')).toHaveLength(0)
      expect(testIdText($, 'continue-button')).toBe('Continue')
      expect(
        $('[data-testid=cancel-button]').closest('form').attr('action')
      ).toBe(CANCEL)
      expect(testIdText($, 'cancel-button')).toBe('Cancel')
      expect($('[data-testid=back-link]').attr('href')).toBe(BAND)
    })

    test('is in Welsh on the Welsh page', async () => {
      mockReads({ draft: draftRequest() })
      const { result } = await get(`/cy${REVIEW}`)
      const $ = cheerio.load(result)
      expect(testIdText($, 'application-sites-heading')).toBe(
        '[Welsh] Tonnage band'
      )
      expect($('[data-testid=change-band-link]').attr('href')).toBe(
        `/cy${BAND}`
      )
    })

    test('with no draft goes back to the link', async () => {
      mockReads()
      const { headers } = await get(REVIEW)
      expect(headers.location).toBe(ENTRY)
    })

    test('a backend failure reading the state shows the service problem page', async () => {
      mockReads({
        state: apiError(statusCodes.serviceUnavailable),
        draft: draftRequest()
      })
      const { statusCode } = await get(REVIEW)
      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('a backend failure reading the draft is not hidden', async () => {
      mockReads({ draft: apiError(statusCodes.internalServerError) })
      const { statusCode } = await get(REVIEW)
      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('Continue goes on to the declaration', async () => {
      mockReads({ draft: draftRequest() })
      const { headers } = await post(REVIEW)
      expect(headers.location).toBe(DECLARATION)
    })

    test('Continue with no draft goes back to the link', async () => {
      mockReads()
      const { headers } = await post(REVIEW)
      expect(headers.location).toBe(ENTRY)
    })
  })

  describe('cancel', () => {
    test('cancels the draft and returns to the manage page', async () => {
      mockReads()
      const cancel = vi.spyOn(apiClient, 'delete').mockResolvedValue(null)
      const { headers } = await post(CANCEL)
      expect(cancel).toHaveBeenCalledWith(DRAFT_API)
      expect(headers.location).toBe(MANAGE_URL)
    })

    test('with no draft returns to the manage page', async () => {
      mockReads()
      vi.spyOn(apiClient, 'delete').mockRejectedValue(
        apiError(statusCodes.notFound)
      )
      const { headers } = await post(CANCEL)
      expect(headers.location).toBe(MANAGE_URL)
    })

    test('a draft Case Management may hold goes back to the link', async () => {
      mockReads()
      vi.spyOn(apiClient, 'delete').mockRejectedValue(
        apiError(statusCodes.conflict)
      )
      const { headers } = await post(CANCEL)
      expect(headers.location).toBe(ENTRY)
    })
  })
  describe('declaration', () => {
    test('AC05: the existing declaration page, back to the review', async () => {
      mockReads({ draft: draftRequest() })
      const { statusCode, result } = await get(DECLARATION)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('[data-testid="declaration-bullets"]')).toHaveLength(1)
      expect(testIdText($, 'page-caption')).toBe(
        'Acme Recycling Ltd (2027, Plastic)'
      )
      expect($('[data-testid=back-link]').attr('href')).toBe(REVIEW)
    })

    test('with no draft goes back to the link', async () => {
      mockReads()
      const { headers } = await get(DECLARATION)
      expect(headers.location).toBe(ENTRY)
    })

    test('requires a name and job title', async () => {
      mockReads()
      const submit = vi.spyOn(apiClient, 'post')
      const { statusCode, result } = await post(DECLARATION, {
        submitAction: 'submit'
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="full-name-error"')
      expect(result).toContain('data-testid="job-title-error"')
      expect(submit).not.toHaveBeenCalled()
    })

    test('save and come back later returns to the manage page', async () => {
      mockReads()
      const { headers } = await post(DECLARATION, {
        submitAction: 'saveAndComeLater'
      })
      expect(headers.location).toBe(MANAGE_URL)
    })

    test('AC07: submits the upgrade with the payment reference and goes on to pay for it', async () => {
      mockReads()
      const submit = vi.spyOn(apiClient, 'post').mockResolvedValue(
        draftRequest({
          status: 'Submitted',
          submissionReference: 'SUB-2027-0001'
        })
      )
      const { headers } = await post(DECLARATION, {
        fullName: ' Jane Smith ',
        jobTitle: 'Director'
      })
      expect(submit).toHaveBeenCalledWith(
        `${DRAFT_API}/submit`,
        expect.objectContaining({
          fullName: 'Jane Smith',
          jobTitle: 'Director',
          // England reprocessor, org 50018.
          paymentReference: 'PR/PK/REP/50018'
        }),
        { timeout: 20000 }
      )
      expect(headers.location).toBe(
        `${MANAGE_URL}/change-applications/${REQ}/pay`
      )
    })

    test('an exporter submits with its own payment reference', async () => {
      mockReads({ apps: [makeManageApp({ orgId: 50018 })] })
      const submit = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue(draftRequest({ status: 'Submitted' }))
      await post(DECLARATION, { fullName: 'Jane Smith', jobTitle: 'Director' })
      expect(submit.mock.calls[0][1].paymentReference).toBe('PR/PK/EXP/50018')
    })

    test('with no request in the reply goes back to the link', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockResolvedValue(null)
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(headers.location).toBe(ENTRY)
    })

    test.each([statusCodes.notFound, statusCodes.conflict])(
      'a %s at submit (nothing left to submit) goes back to the link',
      async (status) => {
        mockReads()
        vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(status))
        const { headers } = await post(DECLARATION, {
          fullName: 'Jane Smith',
          jobTitle: 'Director'
        })
        expect(headers.location).toBe(ENTRY)
      }
    )

    test('a request the backend cannot submit goes back to the review', async () => {
      mockReads()
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        apiError(statusCodes.unprocessableEntity)
      )
      const { headers } = await post(DECLARATION, {
        fullName: 'Jane Smith',
        jobTitle: 'Director'
      })
      expect(headers.location).toBe(REVIEW)
    })

    test.each([statusCodes.serviceUnavailable, statusCodes.badRequest])(
      'Spec AC9: a failed submit (%s) keeps the operator on the declaration with an error',
      async (status) => {
        mockReads()
        vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(status))
        const { statusCode, result } = await post(DECLARATION, {
          fullName: 'Jane Smith',
          jobTitle: 'Director'
        })
        expect(statusCode).toBe(statusCodes.internalServerError)
        const $ = cheerio.load(result)
        expect(testIdText($, 'error-summary')).toContain(
          'Sorry, there was a problem submitting your application. Please try again.'
        )
        expect($('#fullName').val()).toBe('Jane Smith')
        expect($('#jobTitle').val()).toBe('Director')
      }
    )
  })
})
