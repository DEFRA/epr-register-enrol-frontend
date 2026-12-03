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
import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { setFeatureFlag } from '../../common/test-helpers/feature-flags.js'

// RA-600: the "submitted, how would you like to pay" page and GOV.UK Pay's return.

const APP = 'a26000000000000000050018'
const BASE = `/accreditation/manage-overseas-sites/${APP}`
const MANAGE = '/manage/50018/R26EX0500180001PL/Plastic/overseas-sites'
const TOKEN = 'test-return-token-0000000000000000000000'
const RETURN = `${BASE}/payment/return/${TOKEN}`
const backLink = (html) =>
  cheerio.load(html)('[data-testid="back-link"]').attr('href')

function submittedRequest(sites = 1) {
  return {
    requestId: 'req-1',
    changeType: 'add-overseas-site',
    status: 'Submitted',
    submittedBy: { fullName: 'Jane Smith', email: 'jane@example.com' },
    sites: Array.from({ length: sites }, (_, i) => ({
      siteId: 900182 + i,
      itemId: `item-${i + 1}`,
      orsId: `00${i + 2}`,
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
      chargePerSitePence: 32800,
      totalPence: sites * 32800
    }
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

const CARD_LIMIT_PENCE = 500000
const OUTSTANDING = { state: 'Outstanding', items: [] }

function mockGet({
  requests,
  nation = 'England',
  payment,
  status = OUTSTANDING,
  hasOpenQuery = false
} = {}) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (endpoint) => {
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
    return {
      applicationId: APP,
      orgId: 50018,
      material: 'plastic',
      wasteProcessingType: 'exporter',
      applicationStatus: 'Approved',
      nation
    }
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
  requestId: 'req-1',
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
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.restoreAllMocks()
    setFeatureFlag('inYearChangesEnabled', true)
  })

  test('shows the submitted panel, the charges and both ways to pay', async () => {
    mockGet({ requests: [submittedRequest(2)] })
    const { statusCode, result } = await server.inject(`${BASE}/pay`)
    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toContain('In year change application submitted')
    expect(result).toContain('IYC-ORS-2026-00001')
    const $ = cheerio.load(result)
    // RA-717 (Figma): whole pounds, and the charge not in bold.
    expect($('[data-testid="charge"]').text()).toBe('£656')
    expect($('[data-testid="charge"] strong')).toHaveLength(0)
    expect($('[data-testid="total"]').text()).toBe('£656')
    expect($('[data-testid="pay-later-button"]').text().trim()).toBe(
      'Save and come back later'
    )
    expect($('[data-testid="return-home"]')).toHaveLength(0)
    // Straight after submitting there is no declaration to go back to.
    expect($('[data-testid="back-link"]').attr('href')).toBe(
      '/manage/50018/R26EX0500180001PL/Plastic'
    )
    expect(result).toContain('data-testid="pay-by-card"')
    expect(result).toContain('data-testid="pay-by-bank-transfer"')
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

  test('shows a single item by its own reference', async () => {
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
    ).toEqual(['IYC-ORS-2026-00001'])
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
    expect(result).toMatch(/data-testid="total">£656</)
    expect(result).not.toContain('£984')
    expect(result).toContain('Add 2 new overseas reprocessing sites')
  })

  test('offers only bank transfer for a regulator GOV.UK Pay does not serve', async () => {
    mockGet({ nation: 'Scotland' })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).not.toContain('data-testid="pay-by-card"')
    expect(result).toContain('data-testid="card-not-available"')
  })

  test('offers only bank transfer over the card limit', async () => {
    mockGet({ requests: [submittedRequest(16)] })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).not.toContain('data-testid="pay-by-card"')
    expect(result).toContain(
      'is more than the card payment limit of £5,000, so you’ll need to pay by bank transfer.'
    )
  })

  test('offers card up to the limit the backend is configured with (RA-718 AC04)', async () => {
    mockGet({ status: { ...OUTSTANDING, cardLimitPence: 30000 } })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).not.toContain('data-testid="pay-by-card"')
    expect(result).toContain('card payment limit of £300,')
  })

  test('offers no card when the backend gives no limit', async () => {
    mockGet({ status: { ...OUTSTANDING, cardLimitPence: null } })
    const { result } = await server.inject(`${BASE}/pay`)
    expect(result).not.toContain('data-testid="pay-by-card"')
  })

  test('goes back to Manage ORS when nothing charged has been submitted', async () => {
    mockGet({ requests: [] })
    const { headers } = await server.inject(`${BASE}/pay`)
    expect(headers.location).toBe(MANAGE)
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
      expect.stringMatching(/\/requests\/req-1\/payments\?language=en$/),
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
    expect(headers.location).toBe(`${BASE}/payment?request=req-1&from=pay`)
  })

  test('bank transfer chosen on the resumed choice goes to the bank details page as before', async () => {
    mockGet()
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay?resume=1`,
      payload: { payMethod: 'bank-transfer', submitAction: 'continue' }
    })
    expect(headers.location).toBe(`${BASE}/payment?request=req-1`)
  })

  test('pay later: goes back to Manage ORS', async () => {
    mockGet()
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
      payload: { submitAction: 'payLater' }
    })
    expect(headers.location).toBe(MANAGE)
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
    expect(result).toMatch(
      /<title>\s*Error: In year change application submitted \|/
    )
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
    expect(result).toMatch(/<title>\s*In year change application submitted \|/)
  })

  test.each([
    [
      1,
      'Add 1 new overseas reprocessing site to your 2026 accreditation for plastic (A26EX0500180001PL), charged at £328.'
    ],
    [
      2,
      'Add 2 new overseas reprocessing sites to your 2026 accreditation for plastic (A26EX0500180001PL), charged at £328 each.'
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
    expect($('[data-testid="total-paid"]').text().trim()).toBe('£656')
    expect(result).toContain(`${BASE}/payment-summary?request=req-1`)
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
          requestId: 'req-1'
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
      expect(result).toContain(`${BASE}/application?request=req-1`)
    }
  )

  test.each([
    ['Declined', 'Your payment has been declined', 'Contact your bank'],
    ['CancelledByUser', 'Your payment has been cancelled', 'was not processed'],
    [
      'CancelledByService',
      'Your payment has been cancelled',
      'was not processed'
    ],
    ['Expired', 'Your payment has been cancelled', 'was not processed'],
    ['Error', 'Your payment has failed', 'technical problems']
  ])(
    'return: %s shows the Figma page for it (RA-721)',
    async (status, heading, body) => {
      mockGet({
        payment: { paid: false, finished: true, status, requestId: 'req-1' }
      })
      const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
      expect(result).toContain(heading)
      expect(result).toContain(body)
      expect(result).toContain(`${BASE}/pay?request=req-1&amp;resume=1`)
      // Bank transfer from here comes back here.
      expect(result).toContain(
        `${BASE}/payment?request=req-1&amp;from=return&amp;token=${TOKEN}`
      )
    }
  )

  test('return: the success page goes back to the application, and its detailed summary back to it', async () => {
    mockGet({ payment: CARD_PAYMENT })
    const { result } = await server.inject(RETURN)
    const $ = cheerio.load(result)
    expect(backLink(result)).toBe(`${BASE}/application?request=req-1`)
    expect($('[data-testid="detailed-summary-link"]').attr('href')).toBe(
      `${BASE}/payment-summary?request=req-1&from=return&token=${TOKEN}`
    )
  })

  test.each([
    [
      'payment not applied',
      { paid: false, moneyTaken: true, finished: true, status: 'Success' }
    ],
    ['status unknown', { paid: false, finished: false, status: 'InProgress' }]
  ])('return: the %s notice goes back to the application', async (_, p) => {
    mockGet({ payment: { ...p, requestId: 'req-1' } })
    const { result } = await server.inject(RETURN)
    expect(backLink(result)).toBe(`${BASE}/application?request=req-1`)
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
      mockGet({ payment: { paid: false, requestId: 'req-1', ...state } })
      const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
      expect(result).toContain('We cannot confirm your payment right now')
      expect(result).toContain(`${BASE}/application?request=req-1`)
      expect(result).not.toContain('Your payment has failed')
      expect(result).not.toContain(`${BASE}/payment?request=req-1`)
    }
  )

  test('return: a confirmed payment says GOV.UK Pay will email, and shows no email address (RA-776 AC05)', async () => {
    mockGet({ payment: CARD_PAYMENT })
    const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
    expect(result).toContain(
      'You will receive a confirmation email in the next hour.'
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

  test('return: an unknown token goes back to Manage ORS', async () => {
    mockGet({ payment: apiError(404) })
    const { headers } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
    expect(headers.location).toBe(MANAGE)
  })

  test('posting when nothing charged has been submitted goes back to Manage ORS', async () => {
    mockGet({ requests: [] })
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
      payload: { payMethod: 'card', submitAction: 'continue' }
    })
    expect(headers.location).toBe(MANAGE)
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
    ['the application page', `${BASE}/application`]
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
      expect(headers.location).toBe(`${BASE}/application?request=req-1`)
    })

    test('the application page asks the backend to check GOV.UK Pay, so an abandoned attempt can be paid again', async () => {
      const get = mockGet()
      await server.inject(`${BASE}/application`)
      expect(get).toHaveBeenCalledWith(
        expect.stringMatching(
          /\/requests\/req-1\/payment-status\?verify=true$/
        ),
        { timeout: 20000 }
      )
    })

    test('asks the backend to check GOV.UK Pay before offering payment', async () => {
      const get = mockGet()
      await server.inject(`${BASE}/pay`)
      expect(get).toHaveBeenCalledWith(
        expect.stringMatching(
          /\/requests\/req-1\/payment-status\?verify=true$/
        ),
        { timeout: 20000 }
      )
    })

    test.each([
      ['InProgress', 'Your payment is in progress'],
      ['Unknown', 'We cannot confirm your payment right now']
    ])('%s: offers no payment', async (state, heading) => {
      mockGet({ status: { state, items: [] } })
      const { result } = await server.inject(`${BASE}/pay`)
      expect(result).toContain(heading)
      expect(result).not.toContain('data-testid="pay-by-card"')
      expect(backLink(result)).toBe(`${BASE}/application?request=req-1`)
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
      expect(headers.location).toBe(`${BASE}/application?request=req-1`)
    })

    test('a request the regulator is recording a bank transfer for goes to its application: nothing more to pay', async () => {
      mockGet({ status: { state: 'PayingByBankTransfer', items: [] } })
      const { headers } = await server.inject(`${BASE}/pay`)
      expect(headers.location).toBe(`${BASE}/application?request=req-1`)
    })

    test('charges the whole request', async () => {
      mockGet({ requests: [submittedRequest(3)] })
      const { result } = await server.inject(`${BASE}/pay`)
      expect(result).toMatch(/data-testid="total">£984</)
    })

    test.each([
      ['already-paid', 'already been paid'],
      ['paying-by-bank-transfer', 'so it cannot be paid by card'],
      ['payment-status-unknown', 'cannot confirm the status of your payment'],
      ['card-not-available', 'not available for your regulator'],
      ['over-card-limit', 'is more than the card payment limit of £5,000']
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

    test('a refusal with an unreadable body falls back to its status', async () => {
      mockGet()
      vi.spyOn(apiClient, 'post').mockRejectedValue(
        Object.assign(new Error('x'), { status: 409, response: 'not json' })
      )
      const { result } = await server.inject({
        method: 'POST',
        url: `${BASE}/pay`,
        payload: { payMethod: 'card', submitAction: 'continue' }
      })
      expect(result).toContain('already in progress')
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
      expect(result).toContain(`${BASE}/application?request=req-1`)
    })

    test('returning to pay over the card limit still has its heading', async () => {
      mockGet({ requests: [submittedRequest(16)] })
      const { result } = await server.inject(`${BASE}/pay?resume=1`)
      expect(result).toContain('data-testid="page-heading"')
      expect(result).toContain('data-testid="card-not-available"')
    })
  })

  describe('in year change application page (RA-777)', () => {
    test('goes back to the dashboard, and each site links to its change request (Figma: Returning to pay later)', async () => {
      mockGet({ requests: [submittedRequest(2)] })
      const { result } = await server.inject(`${BASE}/application`)
      const $ = cheerio.load(result)
      expect($('[data-testid="back-link"]').attr('href')).toBe(
        '/manage/50018/R26EX0500180001PL/Plastic'
      )
      expect(
        $('[data-testid="site-view-link"]')
          .map((_, a) => $(a).attr('href'))
          .get()
      ).toEqual([
        '/manage/50018/R26EX0500180001PL/Plastic/change-requests/item-1',
        '/manage/50018/R26EX0500180001PL/Plastic/change-requests/item-2'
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
      const { statusCode, result } = await server.inject(`${BASE}/application`)
      expect(result).not.toContain('IYC-ORS-2026-00001')
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('In year change application')
      expect(result).toContain('Site 1 (002)')
      expect(result).toContain('1 Harbour Road, France')
      expect(result).toContain('ORS update')
      expect(result).toMatch(/data-testid="outstanding-total">£656</)
      expect(result).toContain(`${BASE}/pay?request=req-1&amp;resume=1`)
      expect(result).not.toContain('data-testid="payment-summary-link"')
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
      const { result } = await server.inject(`${BASE}/application`)
      expect(siteCharges(result)).toEqual(['£328', '-', '-'])
      expect(result).toMatch(/data-testid="outstanding-total">£328</)
    })

    test('shows the submitted charges, not £0, when the payment status cannot be read', async () => {
      mockGet({
        requests: [submittedRequest(2)],
        status: apiError(statusCodes.internalServerError)
      })
      const { statusCode, result } = await server.inject(`${BASE}/application`)
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="payment-status-unknown"')
      expect(siteCharges(result)).toEqual(['£328', '£328'])
      expect(result).not.toContain('£0')
    })

    test.each([
      ['Paid', 'data-testid="paid"'],
      ['InProgress', 'data-testid="payment-in-progress"'],
      ['Unknown', 'data-testid="payment-status-unknown"'],
      ['PayingByBankTransfer', 'data-testid="paying-by-bank-transfer"'],
      ['NotCharged', 'data-testid="return-home"']
    ])('%s: no pay button', async (state, marker) => {
      mockGet({ status: { state, items: [] } })
      const { result } = await server.inject(`${BASE}/application`)
      expect(result).toContain(marker)
      expect(result).not.toContain('data-testid="pay-application-charge"')
    })

    test.each([
      ['Outstanding', 'govuk-tag--blue', 'Submitted'],
      ['InProgress', 'govuk-tag--blue', 'Payment in progress'],
      ['Paid', 'govuk-tag--green', 'Paid'],
      ['Unknown', 'govuk-tag--grey', 'Payment status unknown']
    ])('%s has a %s tag', async (state, tagClass, text) => {
      mockGet({ status: { state, items: [] } })
      const { result } = await server.inject(`${BASE}/application`)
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
      const { result } = await server.inject(`${BASE}/application`)
      expect(result).toContain(`${BASE}/payment-summary?request=req-1`)
    })

    test('goes back to Manage ORS when nothing charged has been submitted', async () => {
      mockGet({ requests: [] })
      const { headers } = await server.inject(`${BASE}/application`)
      expect(headers.location).toBe(MANAGE)
    })
  })

  describe('payment summary page (RA-776)', () => {
    test.each([
      ['from the success page', `from=return&token=${TOKEN}`, RETURN],
      ['from the application page', '', `${BASE}/application?request=req-1`],
      [
        'with a token that is not one',
        'from=return&token=..%2F..%2Fevil',
        `${BASE}/application?request=req-1`
      ],
      [
        'with an unknown origin',
        `from=elsewhere&token=${TOKEN}`,
        `${BASE}/application?request=req-1`
      ]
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
      // Figma: whole pounds, and the organisation, year and material above.
      expect(result).toMatch(/data-testid="total-paid">£656</)
      expect(result).toMatch(
        /data-testid="page-caption">Manage Accreditation Test Ltd \(2026, Plastic\)</
      )
      expect(result).toContain('PR/PK/EXP/50018')
    })

    test('lists the application references the payment covered (RA-776 AC02)', async () => {
      mockGet({
        status: { state: 'Paid', items: [], cardPayment: CARD_PAYMENT }
      })
      const { result } = await server.inject(`${BASE}/payment-summary`)
      const $ = cheerio.load(result)
      const row = $('[data-testid="application-references"]')
      expect(row.closest('.govuk-summary-list__row').find('dt').text()).toBe(
        'Application references'
      )
      expect(row.html()).toContain('IYC-ORS-2026-00001<br>IYC-ORS-2026-00002')
    })

    test('labels one application reference in the singular', async () => {
      mockGet({
        status: {
          state: 'Paid',
          items: [],
          cardPayment: {
            ...CARD_PAYMENT,
            applications: [CARD_PAYMENT.applications[0]]
          }
        }
      })
      const { result } = await server.inject(`${BASE}/payment-summary`)
      const $ = cheerio.load(result)
      const row = $('[data-testid="application-references"]')
      expect(row.closest('.govuk-summary-list__row').find('dt').text()).toBe(
        'Application reference'
      )
      expect(row.text().trim()).toBe('IYC-ORS-2026-00001')
    })

    test('with no application references has no references row', async () => {
      mockGet({
        status: {
          state: 'Paid',
          items: [],
          cardPayment: {
            ...CARD_PAYMENT,
            applications: [
              { ...CARD_PAYMENT.applications[0], applicationReference: null }
            ]
          }
        }
      })
      const { result } = await server.inject(`${BASE}/payment-summary`)
      expect(result).not.toContain('data-testid="application-references"')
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
      expect(headers.location).toBe(`${BASE}/application?request=req-1`)
    })

    test('goes back to Manage ORS when nothing charged has been submitted', async () => {
      mockGet({ requests: [] })
      const { headers } = await server.inject(`${BASE}/payment-summary`)
      expect(headers.location).toBe(MANAGE)
    })
  })
})
