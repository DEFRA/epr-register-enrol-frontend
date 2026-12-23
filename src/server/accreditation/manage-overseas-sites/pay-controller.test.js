import { readFileSync } from 'node:fs'
import nunjucks from 'nunjucks'
import * as cheerio from 'cheerio'
import { beforeEach, describe, test, expect, vi } from 'vitest'
import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import {
  MANAGE_URL,
  approvedRegistration,
  makeManageApp,
  registrationOnlyExporter
} from '../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../common/test-helpers/manage-page.js'
import { nunjucksConfig } from '../../../config/nunjucks/nunjucks.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

// RA-600: the "submitted, how would you like to pay" page and GOV.UK Pay's
// return; RA-659: on the manage path, under the change request.

const APP = 'app-current'
const REQ = '7a1c2d0e-0000-4000-8000-000000000001'
const BASE = `${MANAGE_URL}/change-applications/${REQ}`
const TOKEN = 'test-return-token-0000000000000000000000'
const RETURN = `${BASE}/payment/return/${TOKEN}`
const backLink = (html) =>
  cheerio.load(html)('[data-testid="back-link"]').attr('href')

const CHARGE_PER_SITE_PENCE = 32800

function submittedRequest(sites = 1) {
  return {
    requestId: REQ,
    changeType: 'add-overseas-site',
    status: 'Submitted',
    submittedBy: { fullName: 'Jane Smith', email: 'jane@example.com' },
    sites: Array.from({ length: sites }, (_, i) => ({
      siteId: 900182 + i,
      itemId: `item-${i + 1}`,
      orsId: String(i + 2).padStart(3, '0'),
      siteName: `Site ${i + 1}`,
      changeType: 'add-overseas-site',
      effective: {
        siteName: `Site ${i + 1}`,
        addressLine1: `${i + 1} Harbour Road`,
        country: 'France'
      },
      caseManagementReference: `IYC-ORS-2026-0000${i + 1}`
    })),
    charge: {
      chargeableSites: sites,
      chargePerSitePence: CHARGE_PER_SITE_PENCE,
      totalPence: sites * CHARGE_PER_SITE_PENCE
    }
  }
}

// RA-835: a charged request that adds a new ORS to the accreditation. The
// Figma has no new ORS paragraph on any page, so none may be shown.
function newOrsRequest() {
  const request = submittedRequest()
  return {
    ...request,
    sites: request.sites.map((site) => ({
      ...site,
      changeType: 'add-new-overseas-site',
      selected: true
    }))
  }
}

function view(requests = [submittedRequest()]) {
  return {
    organisationId: '50018',
    organisationName: 'Manage Accreditation Test Ltd',
    applicationId: APP,
    registrationReference: 'R26EX0500180001PL',
    materialType: 'Plastic',
    accreditationReference: 'A26EX0500180001PL',
    year: 2026,
    sites: [{ siteId: 900182, orsId: '002', site: { siteName: 'Denmark PR' } }],
    activeRequest: null,
    requests,
    pendingOrsIds: []
  }
}

const CARD_LIMIT_PENCE = 5_000_000
const OVER_CARD_LIMIT_SITES =
  Math.floor(CARD_LIMIT_PENCE / CHARGE_PER_SITE_PENCE) + 1
const OUTSTANDING = { state: 'Outstanding', items: [] }

// RA-932: regulators that take no card payments, as mockGet options.
const NO_CARD_REGULATORS = [
  ['SEPA', { nation: 'Scotland' }],
  ['NIEA', { nation: 'NorthernIreland' }],
  [
    'EA with the card flag off',
    { status: { ...OUTSTANDING, cardAvailable: false } }
  ]
]

function mockGet({
  requests,
  nation = 'England',
  payment,
  status = OUTSTANDING,
  hasOpenQuery = false,
  registration = approvedRegistration
} = {}) {
  const app = makeManageApp({ orgId: 50018, nation })
  return vi.spyOn(apiClient, 'get').mockImplementation(async (endpoint) => {
    if (endpoint.startsWith('/api/v1/registrations/')) {
      return registration
    }
    if (endpoint.includes('/payment-status')) {
      if (status instanceof Error) {
        throw status
      }
      return {
        cardLimitPence: CARD_LIMIT_PENCE,
        // As the backend works it out: EA and NRW take card payments.
        cardAvailable: ['England', 'Wales'].includes(nation),
        ...status
      }
    }
    if (endpoint.includes('/payments/')) {
      if (payment instanceof Error) {
        throw payment
      }
      return payment
    }
    if (endpoint.startsWith('/api/v1/accreditation-changes/')) {
      return { ...view(requests), hasOpenQuery }
    }
    if (registration !== approvedRegistration) {
      return []
    }
    return endpoint.split('/').pop() === app.id ? app : [app]
  })
}

function apiError(status, title) {
  return Object.assign(new Error(`HTTP ${status}`), {
    status,
    response: title ? JSON.stringify({ title }) : ''
  })
}

const CARD_PAYMENT = {
  paymentId: 'p1',
  paid: true,
  finished: true,
  status: 'Succeeded',
  amountPence: 65600,
  paymentReference: 'PR/PK/EXP/50018',
  description: 'Application charges to add 2 new overseas reprocessing sites',
  regulatorCode: 'EA',
  paidAt: '2026-12-01T11:36:35Z',
  requestId: REQ,
  applications: [
    {
      itemId: 'item-1',
      label: 'Site 1 (002)',
      applicationReference: 'IYC-ORS-2026-00001',
      chargePence: 32800
    },
    {
      itemId: 'item-gone',
      label: 'Old Site (009)',
      applicationReference: 'IYC-ORS-2026-00002',
      chargePence: 32800
    }
  ]
}

describe('#pay (RA-600)', () => {
  const page = setupManagePageServer()
  const server = {
    inject: (options) => page.server.inject(options)
  }

  test('shows the submitted panel, the charges and both ways to pay', async () => {
    mockGet({ requests: [submittedRequest(2)] })
    const { statusCode, result } = await server.inject(`${BASE}/pay`)
    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toContain('IYC-ORS-2026-00001')
    const $ = cheerio.load(result)
    expect($('.govuk-panel__title').text().trim()).toBe(
      'Change application submitted'
    )
    // RA-717 (Figma): whole pounds, and the charge not in bold.
    expect($('[data-testid="charge"]').text()).toBe('£656.00')
    expect($('[data-testid="charge"] strong')).toHaveLength(0)
    expect($('[data-testid="total"]').text()).toBe('£656.00')
    // In its card, with no line under the Total row doubling the card's own.
    expect($('[data-testid="charges"] table').hasClass('app-card-table')).toBe(
      true
    )
    expect($('[data-testid="pay-later-button"]').text().trim()).toBe(
      'Save and come back later'
    )
    expect($('[data-testid="return-home"]')).toHaveLength(0)
    // Straight after submitting there is no declaration to go back to.
    expect($('[data-testid="back-link"]').attr('href')).toBe(MANAGE_URL)
    expect(result).toContain('data-testid="pay-by-card"')
    expect(result).toContain('data-testid="pay-by-bank-transfer"')
    // RA-900 AC06: with a choice to make, the button just continues.
    expect($('[data-testid="continue-button"]').text().trim()).toBe('Continue')
  })

  test('shows a batch by its submission reference alone', async () => {
    mockGet({
      requests: [
        { ...submittedRequest(2), submissionReference: 'SUB-2026-0001' }
      ]
    })
    const { result } = await server.inject(`${BASE}/pay`)
    const $ = cheerio.load(result)
    expect(
      $('[data-testid="reference"]')
        .map((_, el) => $(el).text())
        .get()
    ).toEqual(['SUB-2026-0001'])
  })

  test('shows a single item by the submission reference too', async () => {
    mockGet({
      requests: [
        { ...submittedRequest(1), submissionReference: 'SUB-2026-0001' }
      ]
    })
    const { result } = await server.inject(`${BASE}/pay`)
    const $ = cheerio.load(result)
    expect(
      $('[data-testid="reference"]')
        .map((_, el) => $(el).text())
        .get()
    ).toEqual(['SUB-2026-0001'])
  })

  test('shows each item reference until the submission reference is known', async () => {
    mockGet({ requests: [submittedRequest(2)] })
    const { result } = await server.inject(`${BASE}/pay`)
    const $ = cheerio.load(result)
    expect(
      $('[data-testid="reference"]')
        .map((_, el) => $(el).text())
        .get()
    ).toEqual(['IYC-ORS-2026-00001', 'IYC-ORS-2026-00002'])
  })

  test('shows a single item by its own reference until the submission reference is known', async () => {
    mockGet({ requests: [submittedRequest(1)] })
    const { result } = await server.inject(`${BASE}/pay`)
    const $ = cheerio.load(result)
    expect(
      $('[data-testid="reference"]')
        .map((_, el) => $(el).text())
        .get()
    ).toEqual(['IYC-ORS-2026-00001'])
  })

  test('charges what the backend will take, without sites the regulator has since refused (RA-719)', async () => {
    mockGet({
      requests: [submittedRequest(3)],
      status: {
        state: 'Outstanding',
        chargedPence: 65600,
        items: [
          { itemId: 'item-1', paid: false, chargePence: 32800 },
          { itemId: 'item-2', paid: false, chargePence: 32800 }
        ]
      }
    })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).toMatch(/data-testid="total">£656.00</)
    expect(result).not.toContain('£984.00')
    expect(result).toContain('Add 2 new overseas reprocessing sites')
  })

  // RA-900 AC01, AC02, AC07: still the submitted panel and charges, with no
  // choice, no message about card payment, and Continue to payment.
  test('offers only bank transfer for a regulator GOV.UK Pay does not serve', async () => {
    mockGet({ nation: 'Scotland' })
    const { result } = await server.inject(`${BASE}/pay`)
    const $ = cheerio.load(result)
    expect($('[data-testid="submitted-panel"]').text()).toContain(
      'Change application submitted'
    )
    expect($('[data-testid="charges"]')).toHaveLength(1)
    expect(result).not.toContain('data-testid="pay-by-card"')
    expect(result).not.toContain('data-testid="pay-by-bank-transfer"')
    expect($('[data-testid="card-not-available"]')).toHaveLength(0)
    expect(result).not.toContain('Card payment is not available')
    expect($('[data-testid="continue-button"]').text().trim()).toBe(
      'Continue to payment'
    )
    expect($('[data-testid="pay-later-button"]')).toHaveLength(1)
  })

  // RA-900 AC03: with no choice to make, Continue to payment goes to bank
  // transfer.
  test('Continue to payment with no card for the regulator goes to Pay by bank transfer', async () => {
    mockGet({ nation: 'Scotland' })
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
      payload: { submitAction: 'continue' }
    })
    expect(headers.location).toBe(`${BASE}/bank-transfer?from=pay`)
  })

  // RA-900 AC07, AC09: the over-limit message stays; Continue to payment.
  test('offers only bank transfer over the card limit', async () => {
    mockGet({ requests: [submittedRequest(OVER_CARD_LIMIT_SITES)] })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).not.toContain('data-testid="pay-by-card"')
    expect(result).toContain(
      'is more than the card payment limit of £50,000. You’ll need to pay by bank transfer.'
    )
    expect(
      cheerio.load(result)('[data-testid="continue-button"]').text().trim()
    ).toBe('Continue to payment')
  })

  test('offers card and bank transfer at exactly the card limit', async () => {
    mockGet({ status: { ...OUTSTANDING, chargedPence: CARD_LIMIT_PENCE } })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).toContain('data-testid="pay-by-card"')
    expect(result).toContain('data-testid="pay-by-bank-transfer"')
  })

  test('offers card up to the limit the backend is configured with (RA-718 AC04)', async () => {
    mockGet({ status: { ...OUTSTANDING, cardLimitPence: 30000 } })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).not.toContain('data-testid="pay-by-card"')
    expect(result).toContain('card payment limit of £300.')
  })

  test('offers no card when the backend gives no limit', async () => {
    mockGet({ status: { ...OUTSTANDING, cardLimitPence: null } })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).not.toContain('data-testid="pay-by-card"')
  })

  test('goes back to the manage page when nothing charged has been submitted', async () => {
    mockGet({ requests: [] })
    const { headers } = await server.inject(`${BASE}/pay`)
    expect(headers.location).toBe(MANAGE_URL)
  })

  test('card: creates the payment and sends the operator to GOV.UK Pay', async () => {
    mockGet()
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
      paymentId: 'p1',
      nextUrl: 'https://card.payments.service.gov.uk/secure/x'
    })
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
      payload: { payMethod: 'card', submitAction: 'continue' }
    })
    expect(post).toHaveBeenCalledWith(
      expect.stringMatching(
        new RegExp(`/requests/${REQ}/payments\\?language=en$`)
      ),
      {},
      { timeout: 20000 }
    )
    expect(headers.location).toBe(
      'https://card.payments.service.gov.uk/secure/x'
    )
  })

  test('card: asks GOV.UK Pay for its Welsh pages for a Welsh-language operator', async () => {
    mockGet()
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
      paymentId: 'p1',
      nextUrl: 'https://card.payments.service.gov.uk/secure/x'
    })
    await server.inject({
      method: 'POST',
      url: `/cy${BASE}/pay`,
      payload: { payMethod: 'card', submitAction: 'continue' }
    })
    expect(post).toHaveBeenCalledWith(
      expect.stringMatching(/\/payments\?language=cy$/),
      {},
      { timeout: 20000 }
    )
  })

  test.each([
    ['another origin', 'https://evil.example.com/secure/x'],
    [
      'a look-alike host',
      'https://card.payments.service.gov.uk.evil.example/x'
    ],
    ['plain http', 'http://card.payments.service.gov.uk/secure/x'],
    ['a relative URL', '/secure/x'],
    ['no URL', undefined]
  ])(
    'card: a next URL that is not GOV.UK Pay (%s) is not followed',
    async (_, nextUrl) => {
      mockGet()
      vi.spyOn(apiClient, 'post').mockResolvedValue({
        paymentId: 'p1',
        nextUrl
      })
      const { statusCode, headers, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/pay`,
        payload: { payMethod: 'card', submitAction: 'continue' }
      })
      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(headers.location).toBeUndefined()
      expect(result).toContain('could not be started')
    }
  )

  test('bank transfer: goes to the bank details page', async () => {
    mockGet()
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
      payload: { payMethod: 'bank-transfer', submitAction: 'continue' }
    })
    expect(headers.location).toBe(`${BASE}/bank-transfer?from=pay`)
  })

  test('bank transfer chosen on the resumed choice goes to the bank details page as before', async () => {
    mockGet()
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay?resume=1`,
      payload: { payMethod: 'bank-transfer', submitAction: 'continue' }
    })
    expect(headers.location).toBe(`${BASE}/bank-transfer`)
  })

  test('pay later: goes back to the manage page', async () => {
    mockGet()
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
      payload: { submitAction: 'payLater' }
    })
    expect(headers.location).toBe(MANAGE_URL)
  })

  test('no choice made: asks how to pay', async () => {
    mockGet()
    const { statusCode, result } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
      payload: { submitAction: 'continue' }
    })
    expect(statusCode).toBe(statusCodes.badRequest)
    expect(result).toContain('Select how you would like to pay')
    expect(result).toMatch(/<title>\s*Error: Change application submitted \|/)
  })

  test('the error message is prefixed with the translated word for error (F12)', async () => {
    mockGet()
    const { result } = await server.inject({
      method: 'POST',
      url: `/cy${BASE}/pay`,
      payload: { submitAction: 'continue' }
    })
    const $ = cheerio.load(result)
    expect($('.govuk-error-message .govuk-visually-hidden').text()).toBe(
      'Gwall:'
    )
  })

  test('the title has no error prefix when there is no error', async () => {
    mockGet()
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).toMatch(/<title>\s*Change application submitted \|/)
  })

  test.each([
    [
      1,
      'Add 1 new overseas reprocessing site to your 2026 accreditation for plastic (A26EX0500180001PL), charged at £328.00.'
    ],
    [
      2,
      'Add 2 new overseas reprocessing sites to your 2026 accreditation for plastic (A26EX0500180001PL), charged at £328.00 each.'
    ]
  ])('describes the charge for %s site(s)', async (sites, text) => {
    mockGet({ requests: [submittedRequest(sites)] })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).toContain(text)
  })

  test.each([
    [409, 'already in progress'],
    [503, 'could not be started']
  ])('a %s from the backend is shown on the page', async (status, text) => {
    mockGet()
    vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(status))
    const { statusCode, result } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
      payload: { payMethod: 'card', submitAction: 'continue' }
    })
    expect(statusCode).toBe(status)
    expect(result).toContain(text)
  })

  test('return: a confirmed payment shows the Figma success panel with its payment reference, and its summary (RA-776)', async () => {
    mockGet({ payment: CARD_PAYMENT })
    const { statusCode, result } = await server.inject(
      `${BASE}/payment/return/${TOKEN}`
    )
    expect(statusCode).toBe(statusCodes.ok)
    const $ = cheerio.load(result)
    expect($('.govuk-panel__title').text().trim()).toBe(
      'Your payment was successful'
    )
    expect($('.govuk-panel__body').text()).toContain(
      'Your payment reference number is'
    )
    expect($('[data-testid="panel-payment-reference"]').text()).toBe(
      'PR/PK/EXP/50018'
    )
    expect(result).toContain('Environment Agency')
    expect($('[data-testid="total-paid"]').text().trim()).toBe('£656.00')
    expect(result).toContain(`${BASE}/payment-summary`)
  })

  test('return: the success page follows Figma: no new ORS paragraph, and "in year" wording, even for a request with a new ORS (RA-835)', async () => {
    mockGet({ requests: [newOrsRequest()], payment: CARD_PAYMENT })
    const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
    expect(result).not.toContain('cannot issue PERNs')
    expect(result).toContain('Your in-year change application will be assessed')
  })

  test('return: the success page has the Figma summary rows, without the application references (2 Dec 2026 review)', async () => {
    mockGet({ payment: CARD_PAYMENT })
    const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
    const $ = cheerio.load(result)
    expect($('[data-testid="application-references"]')).toHaveLength(0)
    expect(
      $('[data-testid="payment-summary"] dt')
        .map((_, el) => $(el).text().trim())
        .get()
    ).toEqual([
      'Description',
      'Payment reference',
      'Paid to',
      'Date and time',
      'Total payment'
    ])
  })

  test.each([
    ['Succeeded', 'already paid by bank transfer'],
    ['Error', 'an amount that does not match']
  ])(
    'return: money taken but not applied (%s, %s) says it will be refunded, never that no money was taken (F34)',
    async (status) => {
      mockGet({
        payment: {
          paid: false,
          finished: true,
          moneyTaken: true,
          status,
          requestId: REQ
        }
      })
      const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
      const $ = cheerio.load(result)
      expect($('[data-testid="page-heading"]').attr('data-outcome')).toBe(
        'not-applied'
      )
      expect(result).toContain(
        'Your payment could not be applied to this application'
      )
      expect(result).toContain('We will refund it')
      expect(result).toContain('contact your regulator')
      expect(result).not.toContain('No money has been taken')
      expect(result).not.toContain('data-testid="try-again"')
      expect(result).toContain(BASE)
    }
  )

  test.each([
    ['Declined', 'Your payment has been declined', 'Contact your bank'],
    ['CancelledByUser', 'Your payment has been cancelled', 'was not processed'],
    ['Expired', 'Your payment has been cancelled', 'was not processed'],
    ['Error', 'Your payment has failed', 'technical problems']
  ])(
    'return: %s shows the Figma page for it (RA-721)',
    async (status, heading, body) => {
      mockGet({
        payment: { paid: false, finished: true, status, requestId: REQ }
      })
      const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
      expect(result).toContain(heading)
      expect(result).toContain(body)
      expect(result).toContain(`${BASE}/pay?resume=1`)
      // Bank transfer from here comes back here.
      expect(result).toContain(
        `${BASE}/bank-transfer?from=return&amp;token=${TOKEN}`
      )
    }
  )

  // RA-920 B1: the service cancels an unfinished attempt when the operator
  // pays again, and the backend marks it cancelledForNewPayment. Its old
  // GOV.UK Pay tab says so and offers only the application: trying again or
  // paying by bank transfer from here could cancel or double the new payment.
  test.each([
    [
      'English',
      '',
      BASE,
      'This payment has been cancelled',
      'You’ve started another payment for this application, so this card payment was cancelled without taking any money for it.',
      'Continue with the other payment that you started or view your application to check whether it’s been paid.',
      'view your application'
    ],
    [
      'Welsh',
      '/cy',
      `/cy${BASE}`,
      '[Welsh] This payment has been cancelled',
      '[Welsh] You’ve started another payment for this application, so this card payment was cancelled without taking any money for it.',
      '[Welsh] Continue with the other payment that you started or [Welsh] view your application [Welsh] to check whether it’s been paid.',
      '[Welsh] view your application'
    ]
  ])(
    'return: an attempt the service cancelled explains why and links to the application, in %s (RA-920 B1)',
    async (_, prefix, applicationUrl, heading, body, next, linkText) => {
      mockGet({
        payment: {
          paid: false,
          finished: true,
          status: 'CancelledByService',
          cancelledForNewPayment: true,
          requestId: REQ
        }
      })
      const { statusCode, result } = await server.inject(`${prefix}${RETURN}`)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('title').text()).toContain(heading)
      expect($('[data-testid="page-heading"]').text()).toBe(heading)
      expect($('[data-testid="outcome-body"]').text()).toBe(body)
      expect($('[data-testid="outcome-next"]').text()).toBe(next)
      // RA-948: an inline link in the next step, not a button.
      const link = $(
        '[data-testid="outcome-next"] a[data-testid="go-to-application"]'
      )
      expect(link.text()).toBe(linkText)
      expect(link.attr('href')).toBe(applicationUrl)
      expect(link.hasClass('govuk-link')).toBe(true)
      expect($('[data-testid="go-to-application"]')).toHaveLength(1)
      expect($('main .govuk-button')).toHaveLength(0)
      expect(backLink(result)).toBe(applicationUrl)
      expect($('[data-testid="page-caption"]').text()).not.toBe('')
      expect($('[data-testid="try-again"]')).toHaveLength(0)
      expect($('[data-testid="pay-by-bank-transfer-instead"]')).toHaveLength(0)
      expect(result).not.toContain('/pay?resume=1')
      expect(result).not.toContain('/bank-transfer')
    }
  )

  // RA-920: an attempt the service cancelled because the operator chose bank
  // transfer. Its old GOV.UK Pay tab says why and offers only the application.
  test.each([
    [
      'English',
      '',
      BASE,
      'This payment has been cancelled',
      'You chose to pay by bank transfer for this application, so this card payment was cancelled without taking any money for it.',
      'View your application'
    ],
    [
      'Welsh',
      '/cy',
      `/cy${BASE}`,
      '[Welsh] This payment has been cancelled',
      '[Welsh] You chose to pay by bank transfer for this application, so this card payment was cancelled without taking any money for it.',
      '[Welsh] View your application'
    ]
  ])(
    'return: an attempt cancelled for bank transfer explains why and links to the application, in %s (RA-920)',
    async (_, prefix, applicationUrl, heading, body, linkText) => {
      mockGet({
        payment: {
          paid: false,
          finished: true,
          status: 'CancelledByService',
          cancelledForNewPayment: false,
          cancelledForBankTransfer: true,
          requestId: REQ
        }
      })
      const { statusCode, result } = await server.inject(`${prefix}${RETURN}`)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('title').text()).toContain(heading)
      expect($('[data-testid="page-heading"]').attr('data-outcome')).toBe(
        'cancelledForBankTransfer'
      )
      expect($('[data-testid="page-heading"]').text()).toBe(heading)
      expect($('[data-testid="outcome-body"]').text()).toBe(body)
      expect($('[data-testid="outcome-next"]')).toHaveLength(0)
      // RA-948: a link, not a button.
      const link = $('[data-testid="go-to-application"]')
      expect(link.text()).toBe(linkText)
      expect(link.attr('href')).toBe(applicationUrl)
      expect(link.hasClass('govuk-link')).toBe(true)
      expect($('main .govuk-button')).toHaveLength(0)
      expect(backLink(result)).toBe(applicationUrl)
      expect($('[data-testid="try-again"]')).toHaveLength(0)
      expect($('[data-testid="pay-by-bank-transfer-instead"]')).toHaveLength(0)
      expect(result).not.toContain('/pay?resume=1')
      expect(result).not.toContain('/bank-transfer')
      expect(result).not.toContain('started another payment')
    }
  )

  // RA-920 PR feedback: a cancel made in the GOV.UK Pay admin tool is also
  // CancelledByService, but not for a new payment; nor is one from a backend
  // that does not yet say. Those get the ordinary cancelled page.
  test.each([
    [
      'not cancelled for a new payment or bank transfer',
      { cancelledForNewPayment: false, cancelledForBankTransfer: false }
    ],
    ['that does not say why', {}]
  ])(
    'return: an attempt the service cancelled %s gets the ordinary cancelled page (RA-920)',
    async (_, why) => {
      mockGet({
        payment: {
          paid: false,
          finished: true,
          status: 'CancelledByService',
          ...why,
          requestId: REQ
        }
      })
      const { result } = await server.inject(RETURN)
      const $ = cheerio.load(result)
      expect($('[data-testid="page-heading"]').attr('data-outcome')).toBe(
        'cancelled'
      )
      expect($('[data-testid="page-heading"]').text()).toBe(
        'Your payment has been cancelled'
      )
      expect($('[data-testid="try-again"]').attr('href')).toBe(
        `${BASE}/pay?resume=1`
      )
      expect(
        $('[data-testid="pay-by-bank-transfer-instead"]').attr('href')
      ).toBe(`${BASE}/bank-transfer?from=return&token=${TOKEN}`)
      expect($('[data-testid="go-to-application"]')).toHaveLength(0)
      expect($('[data-testid="outcome-next"]')).toHaveLength(0)
      expect(result).not.toContain('started another payment')
      expect(result).not.toContain('You chose to pay by bank transfer')
    }
  )

  test.each(['CancelledByUser', 'Declined', 'Expired'])(
    'return: %s still offers to try again or pay by bank transfer, with no link to the application (RA-920 B1)',
    async (status) => {
      mockGet({
        payment: { paid: false, finished: true, status, requestId: REQ }
      })
      const { result } = await server.inject(RETURN)
      const $ = cheerio.load(result)
      expect($('[data-testid="try-again"]').attr('href')).toBe(
        `${BASE}/pay?resume=1`
      )
      expect($('[data-testid="pay-by-bank-transfer-instead"]')).toHaveLength(1)
      expect($('[data-testid="go-to-application"]')).toHaveLength(0)
      expect($('[data-testid="outcome-next"]')).toHaveLength(0)
      expect(result).not.toContain('started another payment')
    }
  )

  test('return: the success page goes back to the application, and its detailed summary back to it', async () => {
    mockGet({ payment: CARD_PAYMENT })
    const { result } = await server.inject(RETURN)
    const $ = cheerio.load(result)
    expect(backLink(result)).toBe(BASE)
    expect($('[data-testid="detailed-summary-link"]').attr('href')).toBe(
      `${BASE}/payment-summary?from=return&token=${TOKEN}`
    )
    // RA-497: an exporter's home is the manage page too.
    expect($('[data-testid="return-home"]').text()).toBe('Return to home')
    expect($('[data-testid="return-home"]').attr('href')).toBe(MANAGE_URL)
  })

  test.each([
    [
      'payment not applied',
      { paid: false, moneyTaken: true, finished: true, status: 'Success' }
    ],
    ['status unknown', { paid: false, finished: false, status: 'InProgress' }]
  ])('return: the %s notice goes back to the application', async (_, p) => {
    mockGet({ payment: { ...p, requestId: REQ } })
    const { result } = await server.inject(RETURN)
    expect(backLink(result)).toBe(BASE)
  })

  test('return: a payment with no request still offers to try again', async () => {
    mockGet({ payment: { paid: false, finished: true, status: 'Declined' } })
    const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
    expect(result).toContain(`${BASE}/pay?resume=1`)
  })

  test.each([
    ['an unfinished payment', { finished: false, status: 'InProgress' }],
    [
      'a payment GOV.UK Pay cannot say the state of',
      { finished: true, status: 'Unknown' }
    ]
  ])(
    'return: %s is shown as not yet confirmed, never as failed (RA-720 AC09, RA-777 AC08)',
    async (_, state) => {
      mockGet({ payment: { paid: false, requestId: REQ, ...state } })
      const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
      expect(result).toContain('We cannot confirm your payment right now')
      expect(result).toContain(BASE)
      expect(result).not.toContain('Your payment has failed')
      expect(result).not.toContain(`${BASE}/bank-transfer`)
    }
  )

  test('return: a confirmed payment says GOV.UK Pay will email, and shows no email address (RA-776 AC05)', async () => {
    mockGet({ payment: CARD_PAYMENT })
    const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
    expect(result).toContain(
      'You should receive a confirmation email in the next hour.'
    )
    expect(result).not.toContain('jane@example.com')
  })

  test('return: a confirmed payment with no application references still shows', async () => {
    mockGet({
      payment: {
        ...CARD_PAYMENT,
        applications: [
          { ...CARD_PAYMENT.applications[0], applicationReference: null }
        ]
      }
    })
    const { statusCode } = await server.inject(
      `${BASE}/payment/return/${TOKEN}`
    )
    expect(statusCode).toBe(statusCodes.ok)
  })

  test('return: an unknown token goes back to the manage page', async () => {
    mockGet({ payment: apiError(404) })
    const { headers } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
    expect(headers.location).toBe(MANAGE_URL)
  })

  test('posting when nothing charged has been submitted goes back to the manage page', async () => {
    mockGet({ requests: [] })
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
      payload: { payMethod: 'card', submitAction: 'continue' }
    })
    expect(headers.location).toBe(MANAGE_URL)
  })

  test('return: a backend failure is not hidden', async () => {
    mockGet({ payment: apiError(500) })
    const { statusCode } = await server.inject(
      `${BASE}/payment/return/${TOKEN}`
    )
    expect(statusCode).toBe(statusCodes.internalServerError)
  })

  test.each([
    ['the payment return', `${BASE}/payment/return/${TOKEN}`],
    ['the pay page', `${BASE}/pay`],
    ['the application page', BASE]
  ])(
    '%s is reached while a regulator query is open on another site (RA-698 stops adding sites, not paying)',
    async (_, url) => {
      mockGet({ payment: CARD_PAYMENT, hasOpenQuery: true })
      const { statusCode } = await server.inject(url)
      expect(statusCode).toBe(statusCodes.ok)
    }
  )

  test('return: a malformed token is refused', async () => {
    const { statusCode } = await server.inject(`${BASE}/payment/return/x`)
    expect(statusCode).toBe(statusCodes.badRequest)
  })

  describe('payment status (RA-721, RA-777)', () => {
    test('a paid request goes to its application instead of offering payment', async () => {
      mockGet({ status: { state: 'Paid', items: [] } })
      const { headers } = await server.inject(`${BASE}/pay`)
      expect(headers.location).toBe(BASE)
    })

    test('the application page asks the backend to check GOV.UK Pay, so an abandoned attempt can be paid again', async () => {
      const get = mockGet()
      await server.inject(BASE)
      expect(get).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(`/requests/${REQ}/payment-status\\?verify=true$`)
        ),
        { timeout: 20000 }
      )
    })

    test('asks the backend to check GOV.UK Pay before offering payment', async () => {
      const get = mockGet()
      await server.inject(`${BASE}/pay`)
      expect(get).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(`/requests/${REQ}/payment-status\\?verify=true$`)
        ),
        { timeout: 20000 }
      )
    })

    test('Unknown: offers no payment', async () => {
      mockGet({ status: { state: 'Unknown', items: [] } })
      const { result } = await server.inject(`${BASE}/pay`)
      expect(result).toContain('We cannot confirm your payment right now')
      expect(result).not.toContain('data-testid="pay-by-card"')
      expect(backLink(result)).toBe(BASE)
    })

    // RA-920: an unfinished attempt no longer blocks paying: paying by card
    // again has the backend cancel it and start a new one.
    test.each([
      ['first', `${BASE}/pay`],
      ['returning', `${BASE}/pay?resume=1`]
    ])(
      'an attempt still open offers payment as usual (%s visit, RA-920)',
      async (_, url) => {
        mockGet({ status: { state: 'InProgress', items: [] } })
        const { statusCode, result } = await server.inject(url)
        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="pay-by-card"')
        expect(result).toContain('data-testid="pay-by-bank-transfer"')
        expect(result).not.toContain('Your payment is in progress')
        expect(result).not.toContain('already in progress')
      }
    )

    test('paying by card with an attempt still open starts a new payment (RA-920)', async () => {
      mockGet({ status: { state: 'InProgress', items: [] } })
      const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
        paymentId: 'p2',
        nextUrl: 'https://card.payments.service.gov.uk/secure/new'
      })
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/pay?resume=1`,
        payload: { payMethod: 'card', submitAction: 'continue' }
      })
      expect(post).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(`/requests/${REQ}/payments\\?language=en$`)
        ),
        {},
        { timeout: 20000 }
      )
      expect(headers.location).toBe(
        'https://card.payments.service.gov.uk/secure/new'
      )
    })

    // RA-920: the backend refuses only while GOV.UK Pay is still checking the
    // card, so the in-progress notice is shown then, and only then.
    test.each([
      ['a payment-in-progress refusal', apiError(409, 'payment-in-progress')],
      [
        'a 409 with an unreadable body',
        Object.assign(new Error('x'), { status: 409, response: 'not json' })
      ]
    ])('%s shows the in-progress notice (RA-920)', async (_, err) => {
      mockGet({ status: { state: 'InProgress', items: [] } })
      vi.spyOn(apiClient, 'post').mockRejectedValue(err)
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: `${BASE}/pay?resume=1`,
        payload: { payMethod: 'card', submitAction: 'continue' }
      })
      const $ = cheerio.load(result)
      expect(statusCode).toBe(statusCodes.conflict)
      expect($('title').text()).toContain('Your payment is in progress')
      expect($('[data-testid="page-heading"]').text()).toBe(
        'Your payment is in progress'
      )
      expect($('[data-testid="notice-body"]').text()).toBe(
        'A payment for this application is already in progress. Wait a few minutes, then try again.'
      )
      expect(result).not.toContain('data-testid="pay-by-card"')
      expect(backLink(result)).toBe(BASE)
      expect($('[data-testid="application-link"]').attr('href')).toBe(BASE)
    })

    test('a status the backend cannot give is treated as unknown', async () => {
      mockGet({ status: apiError(503) })
      const { result } = await server.inject(`${BASE}/pay`)
      expect(result).toContain('We cannot confirm your payment right now')
    })

    test('a paid request posted to is not charged again', async () => {
      mockGet({ status: { state: 'Paid', items: [] } })
      const post = vi.spyOn(apiClient, 'post')
      const { headers } = await server.inject({
        method: 'POST',
        url: `${BASE}/pay`,
        payload: { payMethod: 'card', submitAction: 'continue' }
      })
      expect(post).not.toHaveBeenCalled()
      expect(headers.location).toBe(BASE)
    })

    test('a request the regulator is recording a bank transfer for goes to its application: nothing more to pay', async () => {
      mockGet({ status: { state: 'PayingByBankTransfer', items: [] } })
      const { headers } = await server.inject(`${BASE}/pay`)
      expect(headers.location).toBe(BASE)
    })

    test('charges the whole request', async () => {
      mockGet({ requests: [submittedRequest(3)] })
      const { result } = await server.inject(`${BASE}/pay`)
      expect(result).toMatch(/data-testid="total">£984.00</)
    })

    test.each([
      ['already-paid', 'already been paid'],
      ['paying-by-bank-transfer', 'so it cannot be paid by card'],
      ['payment-status-unknown', 'cannot confirm the status of your payment'],
      ['card-not-available', 'not available for your regulator'],
      ['over-card-limit', 'is more than the card payment limit of £50,000']
    ])('a %s refusal says why', async (title, text) => {
      mockGet()
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(409, title))
      const { result } = await server.inject({
        method: 'POST',
        url: `${BASE}/pay`,
        payload: { payMethod: 'card', submitAction: 'continue' }
      })
      expect(result).toContain(text)
    })

    test('a refusal with no status is a 500', async () => {
      mockGet()
      vi.spyOn(apiClient, 'post').mockRejectedValue(new Error('down'))
      const { statusCode } = await server.inject({
        method: 'POST',
        url: `${BASE}/pay`,
        payload: { payMethod: 'card', submitAction: 'continue' }
      })
      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('returning to pay shows the choice without the submitted panel', async () => {
      mockGet()
      const { result } = await server.inject(`${BASE}/pay?resume=1`)
      expect(result).toContain('How would you like to pay?')
      expect(result).not.toContain('data-testid="submitted-panel"')
      expect(result).not.toContain('data-testid="charges"')
      expect(result).not.toContain('data-testid="pay-later-button"')
      expect(result).toContain('data-testid="cancel-link"')
      expect(result).toContain(BASE)
      // RA-900 AC06
      expect(
        cheerio.load(result)('[data-testid="continue-button"]').text().trim()
      ).toBe('Continue')
    })

    test('returning to pay over the card limit still has its heading', async () => {
      mockGet({ requests: [submittedRequest(OVER_CARD_LIMIT_SITES)] })
      const { result } = await server.inject(`${BASE}/pay?resume=1`)
      expect(result).toContain('data-testid="page-heading"')
      expect(result).toContain('data-testid="card-not-available"')
      // RA-900 AC07
      expect(
        cheerio.load(result)('[data-testid="continue-button"]').text().trim()
      ).toBe('Continue to payment')
    })

    // RA-932 section 3: a regulator that takes no card payments leaves no choice
    // to make, so returning to pay goes straight to Pay by bank transfer.
    test.each([
      ...NO_CARD_REGULATORS,
      [
        'NRW with the card flag off',
        { nation: 'Wales', status: { ...OUTSTANDING, cardAvailable: false } }
      ]
    ])(
      'returning to pay for %s goes straight to Pay by bank transfer',
      async (_, options) => {
        mockGet(options)
        const { statusCode, headers } = await server.inject(
          `${BASE}/pay?resume=1`
        )
        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(`${BASE}/bank-transfer`)
      }
    )

    test('returning to pay with no card payments stays in Welsh', async () => {
      mockGet({ nation: 'Scotland' })
      const { headers } = await server.inject(`/cy${BASE}/pay?resume=1`)
      expect(headers.location).toBe(`/cy${BASE}/bank-transfer`)
    })

    // RA-932 section 3: a paid request still goes to its application first.
    test('returning to pay a paid request with no card payments goes to its application', async () => {
      mockGet({ nation: 'Scotland', status: { state: 'Paid', items: [] } })
      const { headers } = await server.inject(`${BASE}/pay?resume=1`)
      expect(headers.location).toBe(BASE)
    })

    // RA-920: an attempt still open no longer stops paying, so with no card
    // to choose it goes on to bank transfer as for any outstanding charge.
    test('returning to pay with no card payments while an attempt is still open goes to Pay by bank transfer', async () => {
      mockGet({
        nation: 'Scotland',
        status: { state: 'InProgress', items: [] }
      })
      const { headers } = await server.inject(`${BASE}/pay?resume=1`)
      expect(headers.location).toBe(`${BASE}/bank-transfer`)
    })

    // RA-932 section 3: NRW with the card flag on keeps the choice.
    test('returning to pay for NRW within the card limit shows the choice', async () => {
      mockGet({ nation: 'Wales' })
      const { statusCode, result } = await server.inject(`${BASE}/pay?resume=1`)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="pay-by-card"')
      expect(result).toContain('data-testid="pay-by-bank-transfer"')
    })

    // RA-932 section 3, RA-900: straight after the declaration the page still
    // shows, whatever the regulator.
    test.each(NO_CARD_REGULATORS)(
      'the first visit for %s still shows the submitted page',
      async (_, options) => {
        mockGet(options)
        const { statusCode, result } = await server.inject(`${BASE}/pay`)
        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="submitted-panel"')
        expect(
          cheerio.load(result)('[data-testid="continue-button"]').text().trim()
        ).toBe('Continue to payment')
      }
    )
  })

  describe('in year change application page (RA-777)', () => {
    test('goes back to the dashboard, and each site links to its change request (Figma: Returning to pay later)', async () => {
      mockGet({ requests: [submittedRequest(2)] })
      const { result } = await server.inject(BASE)
      const $ = cheerio.load(result)
      expect($('[data-testid="back-link"]').attr('href')).toBe(MANAGE_URL)
      expect(
        $('[data-testid="site-view-link"]')
          .map((_, a) => $(a).attr('href'))
          .get()
      ).toEqual([
        `${MANAGE_URL}/change-requests/item-1`,
        `${MANAGE_URL}/change-requests/item-2`
      ])
    })

    test('shows each site, its charge and the way to pay what is owed', async () => {
      mockGet({
        requests: [
          {
            ...submittedRequest(2),
            sites: [
              ...submittedRequest(2).sites,
              {
                itemId: 'item-update',
                siteName: 'Updated Site',
                changeType: 'update-overseas-site',
                selected: true,
                caseManagementReference: 'IYC-ORS-2026-00003'
              }
            ]
          }
        ],
        status: {
          state: 'Outstanding',
          chargedPence: 65600,
          items: [
            { itemId: 'item-1', paid: false, chargePence: 32800 },
            { itemId: 'item-2', paid: false, chargePence: 32800 }
          ]
        }
      })
      const { statusCode, result } = await server.inject(BASE)
      expect(result).not.toContain('IYC-ORS-2026-00001')
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('In-year change application')
      expect(result).toContain('Site 1 (002)')
      expect(result).toContain('1 Harbour Road, France')
      expect(result).toContain('Update approved ORS')
      expect(result).toMatch(/data-testid="outstanding-total">£656.00</)
      expect(result).toContain(`${BASE}/pay?resume=1`)
      expect(result).not.toContain('data-testid="payment-summary-link"')
    })

    test('labels each item with its application type, as the change requests list does (RA-899)', async () => {
      const item = (itemId, changeType, selected) => ({
        itemId,
        siteName: itemId,
        changeType,
        ...(selected === undefined ? {} : { selected })
      })
      mockGet({
        requests: [
          {
            ...submittedRequest(),
            sites: [
              item('new-approved', 'add-new-overseas-site', true),
              item('new-registered', 'add-new-overseas-site', false),
              item('add-registered', 'add-overseas-site'),
              item('approved-update', 'update-overseas-site', true),
              item('registered-update', 'update-overseas-site', false),
              item('older-update', 'update-overseas-site'),
              item('withdraw', 'withdraw-overseas-site')
            ]
          }
        ]
      })
      const { result } = await server.inject(BASE)
      const $ = cheerio.load(result)
      const typeOf = (itemId) =>
        $(`[data-testid="request-type-${itemId}"]`).text().trim()
      expect(typeOf('new-approved')).toBe('New approved ORS')
      expect(typeOf('new-registered')).toBe('New registered ORS')
      expect(typeOf('add-registered')).toBe(
        'Add registered ORS to accreditation'
      )
      expect(typeOf('approved-update')).toBe('Update approved ORS')
      expect(typeOf('registered-update')).toBe('Update registered ORS')
      expect(typeOf('older-update')).toBe('Update registered ORS')
      expect(typeOf('withdraw')).toBe('Withdraw approved ORS')
    })

    test('omits the application type testid for an item with no itemId', async () => {
      mockGet({
        requests: [
          {
            ...submittedRequest(),
            sites: [{ siteName: 'No id', changeType: 'withdraw-overseas-site' }]
          }
        ]
      })
      const { result } = await server.inject(BASE)
      expect(result).toContain('Withdraw approved ORS')
      expect(result).not.toContain('data-testid="request-type-"')
    })

    describe('Cancel and Back return to where it was opened from (RA-875)', () => {
      const exits = (html) => {
        const $ = cheerio.load(html)
        return {
          back: $('[data-testid="back-link"]').attr('href'),
          cancel: $('[data-testid="return-home"]').attr('href')
        }
      }

      test.each([
        ['the manage page', '?from=manage', MANAGE_URL],
        [
          'the In-year change applications list',
          '?from=change-requests',
          `${MANAGE_URL}/change-requests`
        ],
        [
          'the Manage overseas reprocessing sites page',
          '?from=overseas-sites',
          `${MANAGE_URL}/overseas-sites`
        ],
        ['no origin: the manage page', '', MANAGE_URL],
        ['an unknown origin: the manage page', '?from=elsewhere', MANAGE_URL],
        [
          'a URL, never followed: the manage page',
          `?from=${encodeURIComponent('https://example.com')}`,
          MANAGE_URL
        ],
        [
          'a repeated origin: the manage page',
          '?from=change-requests&from=manage',
          MANAGE_URL
        ]
      ])('%s', async (_, query, expected) => {
        mockGet()
        const { statusCode, result } = await server.inject(`${BASE}${query}`)
        expect(statusCode).toBe(statusCodes.ok)
        expect(exits(result)).toEqual({ back: expected, cancel: expected })
      })

      test('keeps the Welsh prefix', async () => {
        mockGet()
        const { result } = await server.inject(
          `/cy${BASE}?from=change-requests`
        )
        expect(exits(result)).toEqual({
          back: `/cy${MANAGE_URL}/change-requests`,
          cancel: `/cy${MANAGE_URL}/change-requests`
        })
      })

      test('Pay application charge still goes to choose how to pay', async () => {
        mockGet()
        const { result } = await server.inject(`${BASE}?from=change-requests`)
        expect(
          cheerio
            .load(result)('[data-testid="pay-application-charge"]')
            .attr('href')
        ).toBe(`${BASE}/pay?resume=1`)
      })
    })

    const siteCharges = (html) => {
      const $ = cheerio.load(html)
      return $('[data-testid="site-charge"]')
        .map((_, cell) => $(cell).text().trim())
        .get()
    }

    test('shows "-" for an ORS update and for a site no longer charged, as the requests page does (Figma)', async () => {
      mockGet({
        requests: [
          {
            ...submittedRequest(2),
            sites: [
              ...submittedRequest(2).sites,
              {
                itemId: 'item-update',
                siteName: 'Updated Site',
                changeType: 'update-overseas-site'
              }
            ]
          }
        ],
        status: {
          state: 'Outstanding',
          chargedPence: 32800,
          items: [{ itemId: 'item-1', paid: false, chargePence: 32800 }]
        }
      })
      const { result } = await server.inject(BASE)
      expect(siteCharges(result)).toEqual(['£328.00', '-', '-'])
      expect(result).toMatch(/data-testid="outstanding-total">£328.00</)
    })

    test('shows the submitted charges, not £0.00, when the payment status cannot be read', async () => {
      mockGet({
        requests: [submittedRequest(2)],
        status: apiError(statusCodes.internalServerError)
      })
      const { statusCode, result } = await server.inject(BASE)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="payment-status-unknown"')
      expect(siteCharges(result)).toEqual(['£328.00', '£328.00'])
      expect(result).not.toContain('£0.00')
    })

    test.each([
      ['Paid', 'data-testid="paid"'],
      ['Unknown', 'data-testid="payment-status-unknown"'],
      ['PayingByBankTransfer', 'data-testid="paying-by-bank-transfer"'],
      ['NotCharged', 'data-testid="return-home"']
    ])('%s: no pay button', async (state, marker) => {
      mockGet({ status: { state, items: [] } })
      const { result } = await server.inject(BASE)
      expect(result).toContain(marker)
      expect(result).not.toContain('data-testid="pay-application-charge"')
    })

    // RA-920: an attempt left unfinished in GOV.UK Pay doesn't stop the
    // operator paying again, so the page is as for an outstanding charge.
    test('an attempt still open shows the charge and the pay button, not that a payment is in progress (RA-920)', async () => {
      mockGet({ status: { state: 'InProgress', items: [] } })
      const { result } = await server.inject(BASE)
      const $ = cheerio.load(result)
      expect($('[data-testid="pay-application-charge"]').attr('href')).toBe(
        `${BASE}/pay?resume=1`
      )
      expect(result).toContain('data-testid="outstanding-charge"')
      expect(result).not.toContain('data-testid="payment-in-progress"')
      expect(result).not.toContain('Payment in progress')
      expect(result).not.toContain('already in progress')
    })

    test.each([
      ['Outstanding', 'govuk-tag--blue', 'Submitted'],
      ['InProgress', 'govuk-tag--blue', 'Submitted'],
      ['Paid', 'govuk-tag--green', 'Paid'],
      ['Unknown', 'govuk-tag--grey', 'Payment status unknown']
    ])('%s has a %s tag', async (state, tagClass, text) => {
      mockGet({ status: { state, items: [] } })
      const { result } = await server.inject(BASE)
      const $ = cheerio.load(result)
      const tag = $('[data-testid="payment-state"]')
      expect(tag.hasClass(tagClass)).toBe(true)
      expect(tag.text().trim()).toBe(text)
    })

    test('paid by card links to the payment summary (RA-776 AC04)', async () => {
      mockGet({
        status: {
          state: 'Paid',
          items: [
            {
              itemId: 'item-1',
              paid: true,
              paidBy: 'GovUkPay',
              chargePence: 32800
            }
          ],
          cardPayment: CARD_PAYMENT
        }
      })
      const { result } = await server.inject(BASE)
      expect(result).toContain(`${BASE}/payment-summary`)
    })

    test('goes back to the manage page when nothing charged has been submitted', async () => {
      mockGet({ requests: [] })
      const { headers } = await server.inject(BASE)
      expect(headers.location).toBe(MANAGE_URL)
    })
  })

  describe('payment summary page (RA-776)', () => {
    test.each([
      ['from the success page', `from=return&token=${TOKEN}`, RETURN],
      ['from the application page', '', BASE],
      [
        'with a token that is not one',
        'from=return&token=..%2F..%2Fevil',
        BASE
      ],
      ['with an unknown origin', `from=elsewhere&token=${TOKEN}`, BASE]
    ])('goes back to where it was opened: %s', async (_, query, back) => {
      mockGet({
        status: { state: 'Paid', items: [], cardPayment: CARD_PAYMENT }
      })
      const { result } = await server.inject(`${BASE}/payment-summary?${query}`)
      expect(backLink(result)).toBe(back)
    })

    test('breaks the payment down by site, with the total paid', async () => {
      mockGet({
        status: { state: 'Paid', items: [], cardPayment: CARD_PAYMENT }
      })
      const { statusCode, result } = await server.inject(
        `${BASE}/payment-summary`
      )
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain(
        'Assessment charges included in this transaction'
      )
      expect(result).toContain('Site 1, 1 Harbour Road, France')
      expect(result).toContain('Old Site (009)')
      expect(
        cheerio
          .load(result)('[data-testid="charges-included"] table')
          .hasClass('app-card-table')
      ).toBe(true)
      // Figma: whole pounds, and the organisation, year and material above.
      expect(result).toMatch(/data-testid="total-paid">£656.00</)
      expect(result).toMatch(
        /data-testid="page-caption">Manage Accreditation Test Ltd \(2026, Plastic\)</
      )
      expect(result).toContain('PR/PK/EXP/50018')
    })

    // RA-497: as every in-year change page, the payment success page too.
    test('has Return to home, to the manage page', async () => {
      mockGet({
        status: { state: 'Paid', items: [], cardPayment: CARD_PAYMENT }
      })
      const { result } = await server.inject(`${BASE}/payment-summary`)
      const $ = cheerio.load(result)
      expect($('[data-testid="return-home"]').text()).toBe('Return to home')
      expect($('[data-testid="return-home"]').attr('href')).toBe(MANAGE_URL)
    })

    test('has no application references, as in Figma', async () => {
      mockGet({
        status: { state: 'Paid', items: [], cardPayment: CARD_PAYMENT }
      })
      const { result } = await server.inject(`${BASE}/payment-summary`)
      expect(result).not.toContain('Application reference')
      expect(result).not.toContain('IYC-ORS-2026-00001')
    })

    test('a site with only its name still has a row', async () => {
      mockGet({
        requests: [
          {
            ...submittedRequest(1),
            sites: [
              {
                itemId: 'item-1',
                siteName: 'Bare Site',
                changeType: 'add-overseas-site'
              }
            ]
          }
        ],
        status: { state: 'Paid', items: [], cardPayment: CARD_PAYMENT }
      })
      const { result } = await server.inject(`${BASE}/payment-summary`)
      expect(result).toContain('Bare Site')
    })

    test('with no card payment goes to the application', async () => {
      mockGet({ status: { state: 'Outstanding', items: [] } })
      const { headers } = await server.inject(`${BASE}/payment-summary`)
      expect(headers.location).toBe(BASE)
    })

    test('goes back to the manage page when nothing charged has been submitted', async () => {
      mockGet({ requests: [] })
      const { headers } = await server.inject(`${BASE}/payment-summary`)
      expect(headers.location).toBe(MANAGE_URL)
    })
  })

  // RA-722: Pay by bank transfer.
  describe('Pay by bank transfer', () => {
    const BANK_TRANSFER = `${BASE}/bank-transfer`
    const CANCEL_OPEN = new RegExp(`/requests/${REQ}/payments/cancel-open$`)
    const cancelOpen = () => vi.spyOn(apiClient, 'post')
    const cancelOpenCalled = (post) =>
      post.mock.calls.some(([endpoint]) => CANCEL_OPEN.test(endpoint))

    // RA-920: nothing open to cancel, or it was cancelled.
    beforeEach(() => {
      cancelOpen().mockResolvedValue(undefined)
    })

    // RA-920: choosing bank transfer cancels any unfinished card payment first,
    // so it can't also be paid in an old GOV.UK Pay tab.
    describe('cancels the open card payment first (RA-920)', () => {
      test('and, with nothing left open, shows the bank details', async () => {
        mockGet()
        const post = cancelOpen().mockResolvedValue(undefined)
        const { statusCode, result } = await server.inject(BANK_TRANSFER)
        expect(post).toHaveBeenCalledWith(
          expect.stringMatching(CANCEL_OPEN),
          {},
          { timeout: 20000 }
        )
        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toMatch(/data-testid="bank-amount">£328.00</)
      })

      test('an already-paid refusal goes to the application', async () => {
        mockGet()
        cancelOpen().mockRejectedValue(apiError(409, 'already-paid'))
        const { statusCode, headers } = await server.inject(BANK_TRANSFER)
        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(BASE)
      })

      test("an older backend's paying-by-bank-transfer refusal still shows the bank details", async () => {
        mockGet()
        cancelOpen().mockRejectedValue(apiError(409, 'paying-by-bank-transfer'))
        const { statusCode, result } = await server.inject(BANK_TRANSFER)
        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toMatch(/data-testid="bank-amount">£328.00</)
      })

      test.each([
        ['a payment-in-progress refusal', apiError(409, 'payment-in-progress')],
        [
          'a 409 with an unreadable body',
          Object.assign(new Error('x'), { status: 409, response: 'not json' })
        ]
      ])('%s shows the in-progress notice', async (_, err) => {
        mockGet()
        cancelOpen().mockRejectedValue(err)
        const { statusCode, result } = await server.inject(BANK_TRANSFER)
        const $ = cheerio.load(result)
        expect(statusCode).toBe(statusCodes.conflict)
        expect($('[data-testid="page-heading"]').text()).toBe(
          'Your payment is in progress'
        )
        expect($('[data-testid="notice-body"]').text()).toBe(
          'A payment for this application is already in progress. Wait a few minutes, then try again.'
        )
        expect($('[data-testid="application-link"]').attr('href')).toBe(BASE)
        expect(result).not.toContain('data-testid="bank-amount"')
      })

      test.each([
        [
          'a payment-status-unknown refusal',
          apiError(503, 'payment-status-unknown')
        ],
        ['an unreadable 503', apiError(503)],
        ['no answer', new Error('down')]
      ])('%s shows the cannot-confirm notice', async (_, err) => {
        mockGet()
        cancelOpen().mockRejectedValue(err)
        const { statusCode, result } = await server.inject(BANK_TRANSFER)
        const $ = cheerio.load(result)
        expect(statusCode).toBeGreaterThanOrEqual(500)
        expect($('[data-testid="page-heading"]').text()).toBe(
          'We cannot confirm your payment right now'
        )
        expect($('[data-testid="application-link"]').attr('href')).toBe(BASE)
        expect(backLink(result)).toBe(BASE)
        expect(result).not.toContain('data-testid="bank-amount"')
      })

      test('a request the backend does not know is a 404', async () => {
        mockGet()
        cancelOpen().mockRejectedValue(apiError(404))
        const { statusCode } = await server.inject(BANK_TRANSFER)
        expect(statusCode).toBe(statusCodes.notFound)
      })

      test('from the pay page’s Continue', async () => {
        mockGet()
        const post = cancelOpen().mockResolvedValue(undefined)
        const { headers } = await server.inject({
          method: 'POST',
          url: `${BASE}/pay`,
          payload: { payMethod: 'bank-transfer', submitAction: 'continue' }
        })
        expect(cancelOpenCalled(post)).toBe(false)
        const { statusCode } = await server.inject(headers.location)
        expect(statusCode).toBe(statusCodes.ok)
        expect(cancelOpenCalled(post)).toBe(true)
      })

      test('from the payment not completed page’s bank transfer link', async () => {
        mockGet({
          payment: {
            paid: false,
            finished: true,
            status: 'Declined',
            requestId: REQ
          }
        })
        const post = cancelOpen().mockResolvedValue(undefined)
        const { result } = await server.inject(RETURN)
        const link = cheerio
          .load(result)('[data-testid="pay-by-bank-transfer-instead"]')
          .attr('href')
        const { statusCode } = await server.inject(link)
        expect(statusCode).toBe(statusCodes.ok)
        expect(cancelOpenCalled(post)).toBe(true)
      })

      test('from the resumed choice with no card to choose (RA-932)', async () => {
        mockGet({ nation: 'Scotland' })
        const post = cancelOpen().mockResolvedValue(undefined)
        const { headers } = await server.inject(`${BASE}/pay?resume=1`)
        const { statusCode } = await server.inject(headers.location)
        expect(statusCode).toBe(statusCodes.ok)
        expect(cancelOpenCalled(post)).toBe(true)
      })
    })

    test('AC03/AC04: charges £328.00 per submitted ORS and no tonnage fee', async () => {
      mockGet({ requests: [submittedRequest(2)] })
      const { statusCode, result } = await server.inject(BANK_TRANSFER)

      expect(statusCode).toBe(statusCodes.ok)
      // Figma V2 "Pay by bank transfer": the regulator's bank details only.
      expect(result).toContain('Pay by bank transfer')
      expect(result).toMatch(/data-testid="bank-amount">£656.00</)
      // Figma: the regulator's details, how long transfers take, and who to contact.
      expect(result).toContain('Regulator’s bank details')
      expect(result).toContain('Bank transfers can take 3 to 5 working days.')
      expect(result).toMatch(
        /data-testid="contact-regulator-name">Environment Agency</
      )
      expect(result).toContain(
        'Email: packagingnotifications@environment-agency.gov.uk'
      )
      expect(result).toMatch(/data-testid="return-home">Return to home</)
      expect(result).not.toMatch(/accreditation for Plastic/)
      expect(result).not.toContain('jane@example.com')
    })

    test('RA-835: shows no new ORS paragraph or extra "What happens next" heading, even for a request with a new ORS', async () => {
      mockGet({ requests: [newOrsRequest()] })
      const { result } = await server.inject(BANK_TRANSFER)
      expect(result).not.toContain('cannot issue PERNs')
      expect(result).not.toContain('What happens next')
    })

    test.each([
      ['the first choice of how to pay', 'from=pay', `${BASE}/pay`],
      ['the page GOV.UK Pay returned to', `from=return&token=${TOKEN}`, RETURN],
      ['the resumed choice', '', `${BASE}/pay?resume=1`],
      [
        'somewhere it does not know',
        'from=return&token=x',
        `${BASE}/pay?resume=1`
      ]
    ])('goes back to %s', async (_, query, back) => {
      mockGet()
      const { result } = await server.inject(`${BANK_TRANSFER}?${query}`)
      expect(backLink(result)).toBe(back)
    })

    // RA-932 section 3: with no card to choose, the resumed choice is skipped, so
    // by default Back goes to the application. The other ways in still go
    // back where they came from.
    test.each(NO_CARD_REGULATORS)(
      'for %s, goes back to the application by default',
      async (_, options) => {
        mockGet(options)
        const { result } = await server.inject(BANK_TRANSFER)
        expect(backLink(result)).toBe(BASE)
      }
    )

    test.each([
      ['the first choice of how to pay', 'from=pay', `${BASE}/pay`],
      ['the page GOV.UK Pay returned to', `from=return&token=${TOKEN}`, RETURN],
      ['somewhere it does not know', 'from=return&token=x', BASE]
    ])('with no card payments, goes back to %s', async (_, query, back) => {
      mockGet({ nation: 'Scotland' })
      const { result } = await server.inject(`${BANK_TRANSFER}?${query}`)
      expect(backLink(result)).toBe(back)
    })

    test('with no card payments, goes back to the application in Welsh', async () => {
      mockGet({ nation: 'Scotland' })
      const { result } = await server.inject(`/cy${BANK_TRANSFER}`)
      expect(backLink(result)).toBe(`/cy${BASE}`)
    })

    test('reads the payment status only when Back depends on it', async () => {
      const get = mockGet({ nation: 'Scotland' })
      await server.inject(`${BANK_TRANSFER}?from=pay`)
      expect(get).not.toHaveBeenCalledWith(
        expect.stringContaining('/payment-status'),
        expect.anything()
      )
    })

    test('goes back to the application when the payment status cannot be read', async () => {
      mockGet({ status: apiError(503) })
      const { result } = await server.inject(BANK_TRANSFER)
      expect(backLink(result)).toBe(BASE)
    })

    test('charges the ORS request, not a tonnage one', async () => {
      const tonnage = {
        requestId: '7a1c2d0e-0000-4000-8000-000000000009',
        changeType: 'upgrade-tonnage-band',
        status: 'Submitted',
        sites: [],
        charge: {
          chargeableSites: 0,
          chargePerSitePence: 32800,
          totalPence: 0
        },
        tonnageBandUpgrade: { status: 'Submitted', requestedBand: 'UpTo5000' }
      }
      mockGet({ requests: [tonnage, submittedRequest(1)] })
      const { statusCode, result } = await server.inject(BANK_TRANSFER)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(/data-testid="bank-amount">£328.00</)
    })

    test('goes back to the manage page when nothing charged has been submitted', async () => {
      mockGet({ requests: [] })
      const { headers } = await server.inject(BANK_TRANSFER)
      expect(headers.location).toBe(MANAGE_URL)
    })
  })

  describe('the manage path (RA-659)', () => {
    test('is 404 while in-year changes are off, without reading data', async () => {
      page.setInYearChangesEnabled(false)
      const get = mockGet()
      const { statusCode } = await server.inject(`${BASE}/pay`)
      expect(statusCode).toBe(statusCodes.notFound)
      expect(get).not.toHaveBeenCalled()
    })

    test.each(['', '/pay', '/bank-transfer', '/payment-summary'])(
      'refuses a request id that is not one (%s)',
      async (path) => {
        mockGet()
        const { statusCode } = await server.inject(
          `${MANAGE_URL}/change-applications/req-1${path}`
        )
        expect(statusCode).toBe(statusCodes.badRequest)
      }
    )

    test('a registration-only operator has nothing to pay', async () => {
      mockGet({ registration: registrationOnlyExporter })
      const { statusCode } = await server.inject(`${BASE}/pay`)
      expect(statusCode).toBe(statusCodes.notFound)
    })

    test('a request that is not the operator’s charged submission goes back to the manage page', async () => {
      mockGet()
      const { headers } = await server.inject(
        `${MANAGE_URL}/change-applications/7a1c2d0e-0000-4000-8000-0000000000ff/pay`
      )
      expect(headers.location).toBe(MANAGE_URL)
    })

    test('links in Welsh stay in Welsh', async () => {
      mockGet()
      const { result } = await server.inject(`/cy${BASE}/pay?resume=1`)
      expect(backLink(result)).toBe(`/cy${BASE}`)
    })
  })

  // The old accreditation-keyed addresses: links, bookmarks, forms left open
  // and GOV.UK Pay returning a card payment started before the move.
  describe('the old accreditation-path URLs redirect (RA-659)', () => {
    const OLD = '/accreditation/manage-overseas-sites/a26000000000000000050018'
    const NEW = `/manage/50018/R26EX0500180001PL/Plastic/change-applications/${REQ}`
    const OLD_MANAGE = '/manage/50018/R26EX0500180001PL/Plastic'

    test.each([
      [`${OLD}/pay?request=${REQ}`, `${NEW}/pay`],
      [`${OLD}/pay`, `${NEW}/pay`],
      [`${OLD}/pay?request=${REQ}&resume=1`, `${NEW}/pay?resume=1`],
      [
        `${OLD}/payment?request=${REQ}&from=pay`,
        `${NEW}/bank-transfer?from=pay`
      ],
      [`${OLD}/payment`, `${NEW}/bank-transfer`],
      [`${OLD}/application?request=${REQ}`, NEW],
      [
        `${OLD}/payment-summary?request=${REQ}&from=return&token=${TOKEN}`,
        `${NEW}/payment-summary?from=return&token=${TOKEN}`
      ],
      [`/cy${OLD}/pay?request=${REQ}`, `/cy${NEW}/pay`],
      [`/cy${OLD}/application`, `/cy${NEW}`]
    ])('GET %s goes to %s', async (url, location) => {
      mockGet()
      const { statusCode, headers } = await server.inject(url)
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(location)
    })

    test('an old bank transfer link naming no request passes over a newer one with nothing to pay', async () => {
      const free = {
        ...submittedRequest(1),
        requestId: '7a1c2d0e-0000-4000-8000-00000000000f',
        charge: { chargeableSites: 0, chargePerSitePence: 32800, totalPence: 0 }
      }
      mockGet({ requests: [free, submittedRequest(1)] })
      const { headers } = await server.inject(`${OLD}/payment`)
      expect(headers.location).toBe(`${NEW}/bank-transfer`)
    })

    test('a pay form posted from an old page is posted on, method and body kept', async () => {
      mockGet()
      const post = vi.spyOn(apiClient, 'post')
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: `${OLD}/pay?request=${REQ}`,
        payload: { payMethod: 'card', submitAction: 'continue' }
      })
      expect(statusCode).toBe(statusCodes.temporaryRedirect)
      expect(headers.location).toBe(`${NEW}/pay`)
      expect(post).not.toHaveBeenCalled()
    })

    test('with nothing charged submitted goes back to the manage page', async () => {
      mockGet({ requests: [] })
      const { headers } = await server.inject(`${OLD}/pay`)
      expect(headers.location).toBe(OLD_MANAGE)
    })

    test.each([
      ['', ''],
      ['/cy', '/cy']
    ])(
      'GOV.UK Pay returning to the old URL (prefix "%s") goes on to the payment’s request on the manage path',
      async (prefix, expected) => {
        mockGet({ payment: CARD_PAYMENT })
        const { statusCode, headers } = await server.inject(
          `${prefix}${OLD}/payment/return/${TOKEN}`
        )
        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(
          `${expected}${NEW}/payment/return/${TOKEN}`
        )
      }
    )

    test('GOV.UK Pay returning with an unknown token to the old URL goes back to the manage page', async () => {
      mockGet({ payment: apiError(404) })
      const { headers } = await server.inject(`${OLD}/payment/return/${TOKEN}`)
      expect(headers.location).toBe(OLD_MANAGE)
    })

    test('the old return URL still refuses a malformed token', async () => {
      const { statusCode } = await server.inject(`${OLD}/payment/return/x`)
      expect(statusCode).toBe(statusCodes.badRequest)
    })
  })
})

// RA-920 PR feedback: the not completed page's actions follow its outcome,
// not whether it was given an application link.
describe('payment-not-completed.njk', () => {
  const template = nunjucks.compile(
    readFileSync(
      new URL('./payment-not-completed.njk', import.meta.url),
      'utf8'
    ),
    nunjucksConfig.options.compileOptions.environment
  )
  const render = (outcome) =>
    cheerio.load(
      template.render({
        t: (key) => key,
        getAssetPath: (asset) => asset,
        outcome,
        applicationUrl: '/application',
        tryAgainUrl: '/try-again',
        bankTransferUrl: '/bank-transfer'
      })
    )

  test('cancelledByService offers only the application, as a link in its next step (RA-948)', () => {
    const $ = render('cancelledByService')
    const link = $(
      '[data-testid="outcome-next"] a[data-testid="go-to-application"]'
    )
    expect(link.attr('href')).toBe('/application')
    expect(link.hasClass('govuk-link')).toBe(true)
    expect($('[data-testid="outcome-next"]').text()).toBe(
      'pages.manageOverseasSites.paymentReturn.cancelledByServiceNextPrefix pages.manageOverseasSites.paymentReturn.cancelledByServiceNextLink pages.manageOverseasSites.paymentReturn.cancelledByServiceNextSuffix'
    )
    expect($('.govuk-button')).toHaveLength(0)
    expect($('[data-testid="try-again"]')).toHaveLength(0)
    expect($('[data-testid="pay-by-bank-transfer-instead"]')).toHaveLength(0)
  })

  test('cancelledForBankTransfer offers only the application, as a link, with no next step (RA-948)', () => {
    const $ = render('cancelledForBankTransfer')
    expect($('[data-testid="outcome-body"]').text()).toBe(
      'pages.manageOverseasSites.paymentReturn.cancelledForBankTransferBody'
    )
    const link = $('[data-testid="go-to-application"]')
    expect(link.attr('href')).toBe('/application')
    expect(link.hasClass('govuk-link')).toBe(true)
    expect(link.text()).toBe(
      'pages.manageOverseasSites.paymentReturn.viewApplication'
    )
    expect($('.govuk-button')).toHaveLength(0)
    expect($('[data-testid="outcome-next"]')).toHaveLength(0)
    expect($('[data-testid="try-again"]')).toHaveLength(0)
    expect($('[data-testid="pay-by-bank-transfer-instead"]')).toHaveLength(0)
  })

  test.each(['declined', 'cancelled', 'failed'])(
    '%s offers to try again or pay by bank transfer, even given an application link',
    (outcome) => {
      const $ = render(outcome)
      expect($('[data-testid="try-again"]').attr('href')).toBe('/try-again')
      expect(
        $('[data-testid="pay-by-bank-transfer-instead"]').attr('href')
      ).toBe('/bank-transfer')
      expect($('[data-testid="go-to-application"]')).toHaveLength(0)
      expect($('[data-testid="outcome-next"]')).toHaveLength(0)
    }
  )
})
