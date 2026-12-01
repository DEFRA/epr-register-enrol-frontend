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

// RA-834 spike: the "submitted, how would you like to pay" page and GOV.UK Pay's return.

const APP = 'a26000000000000000050018'
const BASE = `/accreditation/manage-overseas-sites/${APP}`
const MANAGE = '/manage/50018/R26EX0500180001PL/Plastic/overseas-sites'
const TOKEN = 'FeP7_pgmZ2EYqzcGO4wyN84ryAP-vd6pdNGFKAbliCs'

function submittedRequest(sites = 1) {
  return {
    requestId: 'req-1',
    changeType: 'add-overseas-site',
    status: 'Submitted',
    submittedBy: { fullName: 'Jane Smith', email: 'jane@example.com' },
    sites: Array.from({ length: sites }, (_, i) => ({
      siteId: 900182 + i,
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
    applicationId: APP,
    registrationReference: 'R26EX0500180001PL',
    materialType: 'Plastic',
    year: 2026,
    sites: [{ siteId: 900182, orsId: '002', site: { siteName: 'Denmark PR' } }],
    activeRequest: null,
    requests,
    pendingOrsIds: []
  }
}

function mockGet({ requests, nation = 'England', payment } = {}) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (endpoint) => {
    if (endpoint.includes('/payments/')) {
      if (payment instanceof Error) {
        throw payment
      }
      return payment
    }
    if (endpoint.startsWith('/api/v1/accreditation-changes/')) {
      return view(requests)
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

function apiError(status) {
  return Object.assign(new Error(`HTTP ${status}`), { status })
}

describe('#pay (RA-834)', () => {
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
    expect(result).toContain('£656.00')
    expect(result).toContain('data-testid="pay-by-card"')
    expect(result).toContain('data-testid="pay-by-bank-transfer"')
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
    expect(result).toContain('card payment limit of £5,000.00')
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
      expect.stringMatching(/\/requests\/req-1\/payments$/),
      {},
      { timeout: 20000 }
    )
    expect(headers.location).toBe(
      'https://card.payments.service.gov.uk/secure/x'
    )
  })

  test('bank transfer: goes to the bank details page', async () => {
    mockGet()
    const { headers } = await server.inject({
      method: 'POST',
      url: `${BASE}/pay`,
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

  test('return: a confirmed payment shows the payment summary', async () => {
    mockGet({
      payment: {
        paid: true,
        status: 'Succeeded',
        amountPence: 32800,
        paymentReference: 'PR/PK/EXP/50018',
        description: 'Application charges',
        regulatorCode: 'EA',
        paidAt: '2026-12-01T11:36:35Z'
      }
    })
    const { statusCode, result } = await server.inject(
      `${BASE}/payment/return/${TOKEN}`
    )
    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toContain('Your payment was successful')
    expect(result).toContain('Environment Agency')
    expect(result).toContain('£328.00')
  })

  test('return: anything else says the payment is not completed', async () => {
    mockGet({ payment: { paid: false, status: 'Declined' } })
    const { result } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
    expect(result).toContain('Your payment has not been completed')
    expect(result).toContain('Declined')
    expect(result).toContain(`${BASE}/pay`)
  })

  test('return: an unknown token goes back to Manage ORS', async () => {
    mockGet({ payment: apiError(404) })
    const { headers } = await server.inject(`${BASE}/payment/return/${TOKEN}`)
    expect(headers.location).toBe(MANAGE)
  })

  test('return: a malformed token is refused', async () => {
    const { statusCode } = await server.inject(`${BASE}/payment/return/x`)
    expect(statusCode).toBe(statusCodes.badRequest)
  })
})
