import * as cheerio from 'cheerio'
import { describe, test, expect, vi } from 'vitest'
import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import {
  MANAGE_URL,
  approvedRegistration,
  makeManageApp
} from '../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../common/test-helpers/manage-page.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

// RA-497: the in-year change payment pages for a tonnage band upgrade, which
// either an exporter or a reprocessor pays for, and which holds no sites.

const REQ = '7a1c2d0e-0000-4000-8000-0000000000a1'
const ORS_REQ = '7a1c2d0e-0000-4000-8000-0000000000b2'
const BASE = `${MANAGE_URL}/change-applications/${REQ}`
const TOKEN = 'test-return-token-0000000000000000000000'

function tonnageRequest(overrides = {}) {
  return {
    requestId: REQ,
    status: 'Submitted',
    submittedAt: '2027-05-01T09:00:00Z',
    submittedBy: { fullName: 'Jane Smith', email: 'jane@example.com' },
    submissionReference: 'SUB-2027-0001',
    sites: [],
    tonnageBandUpgrade: {
      itemId: 'item-tonnage',
      changeType: 'upgrade-tonnage-band',
      status: 'Submitted',
      fromBand: 'UpTo500',
      requestedBand: 'UpTo5000',
      caseManagementReference: 'IYC-TON-2027-0001',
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

function orsRequest() {
  return {
    requestId: ORS_REQ,
    status: 'Submitted',
    submittedBy: { fullName: 'Jane Smith', email: 'jane@example.com' },
    sites: [
      {
        siteId: 900182,
        itemId: 'item-ors',
        orsId: '002',
        siteName: 'Site 1',
        changeType: 'add-overseas-site',
        effective: { siteName: 'Site 1', country: 'France' }
      }
    ],
    tonnageBandUpgrade: null,
    charge: { chargeableSites: 1, chargePerSitePence: 32800, totalPence: 32800 }
  }
}

const OUTSTANDING = {
  state: 'Outstanding',
  chargedPence: 173800,
  items: [{ itemId: 'item-tonnage', paid: false, chargePence: 173800 }]
}

// A reprocessor's view has no overseas sites (RA-697).
function mockGet({
  requests = [tonnageRequest()],
  exporter = false,
  nation = 'England',
  status = OUTSTANDING,
  payment
} = {}) {
  const app = makeManageApp({
    orgId: 50018,
    nation,
    wasteProcessingType: exporter ? 'exporter' : 'reprocessor'
  })
  return vi.spyOn(apiClient, 'get').mockImplementation(async (endpoint) => {
    if (endpoint.startsWith('/api/v1/registrations/')) {
      return approvedRegistration
    }
    if (endpoint.includes('/payment-status')) {
      return {
        cardLimitPence: 5_000_000,
        cardAvailable: true,
        ...status
      }
    }
    if (endpoint.includes('/payments/')) {
      return payment
    }
    if (endpoint.startsWith('/api/v1/accreditation-changes/')) {
      return {
        organisationId: '50018',
        organisationName: 'Tonnage Test Ltd',
        applicationId: app.id,
        materialType: 'Plastic',
        accreditationReference: 'A27ER0500180001PL',
        year: 2027,
        sites: exporter
          ? [{ siteId: 900182, orsId: '002', site: { siteName: 'Site 1' } }]
          : [],
        activeRequest: null,
        requests,
        pendingOrsIds: []
      }
    }
    return endpoint.split('/').pop() === app.id ? app : [app]
  })
}

const testIdText = ($, testId) => $(`[data-testid="${testId}"]`).text().trim()

describe('#tonnage band upgrade payment pages (RA-497)', () => {
  const page = setupManagePageServer()
  const inject = (options) => page.server.inject(options)

  describe('the pay page', () => {
    test('shows a reprocessor the admin fee, the tonnage band and the total', async () => {
      mockGet()
      const { statusCode, result } = await inject(`${BASE}/pay`)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect(testIdText($, 'reference')).toBe('SUB-2027-0001')
      expect(testIdText($, 'charge-type-admin-fee')).toBe('Admin fee')
      expect(testIdText($, 'charge-admin-fee')).toBe('£100.00')
      expect(testIdText($, 'charge-details-admin-fee')).toBe('Admin fee')
      expect(testIdText($, 'charge-type-tonnage-band')).toBe('Tonnage band')
      expect(testIdText($, 'charge-tonnage-band')).toBe('£1,638.00')
      expect(testIdText($, 'charge-details-tonnage-band')).toBe(
        'Upgrade tonnage'
      )
      expect(testIdText($, 'total')).toBe('£1,738.00')
      expect(testIdText($, 'admin-fee-notice')).toBe(
        "There's a £100 admin charge for tonnage band upgrades."
      )
      expect(result).not.toContain('overseas reprocessing site')
      expect(result).toContain('data-testid="pay-by-card"')
    })

    test('shows an exporter their tonnage band upgrade’s charge too', async () => {
      mockGet({ exporter: true, requests: [orsRequest(), tonnageRequest()] })
      const { statusCode, result } = await inject(`${BASE}/pay`)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect(testIdText($, 'charge-tonnage-band')).toBe('£1,638.00')
      expect(testIdText($, 'total')).toBe('£1,738.00')
    })

    test('shows the item reference until the submission reference is known', async () => {
      mockGet({ requests: [tonnageRequest({ submissionReference: null })] })
      const { result } = await inject(`${BASE}/pay`)
      expect(testIdText(cheerio.load(result), 'reference')).toBe(
        'IYC-TON-2027-0001'
      )
    })

    test('Save and come back later goes to Manage your registration and accreditation', async () => {
      mockGet({ exporter: true, requests: [orsRequest(), tonnageRequest()] })
      const { headers } = await inject({
        method: 'POST',
        url: `${BASE}/pay`,
        payload: { submitAction: 'payLater' }
      })
      expect(headers.location).toBe(MANAGE_URL)
    })

    test('card: creates the payment for a reprocessor', async () => {
      mockGet()
      vi.spyOn(apiClient, 'post').mockResolvedValue({
        paymentId: 'p1',
        nextUrl: 'https://card.payments.service.gov.uk/secure/x'
      })
      const { headers } = await inject({
        method: 'POST',
        url: `${BASE}/pay`,
        payload: { payMethod: 'card', submitAction: 'continue' }
      })
      expect(headers.location).toBe(
        'https://card.payments.service.gov.uk/secure/x'
      )
    })

    test('a tonnage band upgrade no longer to pay for goes back to Manage your registration and accreditation', async () => {
      mockGet({
        exporter: true,
        requests: [tonnageRequest({ status: 'InProgress' })]
      })
      const { headers } = await inject(`${BASE}/pay`)
      expect(headers.location).toBe(MANAGE_URL)
    })
  })

  // Figma 1:6235: the band asked for, the band now, its type and charge.
  describe('the in-year change application page', () => {
    test('shows the tonnage band upgrade, its charge and the way to pay', async () => {
      mockGet()
      const { statusCode, result } = await inject(BASE)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect(testIdText($, 'application-sites-heading')).toBe('Tonnage band')
      const row = $('[data-testid="application-site"]')
      expect(row).toHaveLength(1)
      expect(row.find('strong').first().text()).toBe('Up to 5,000 tonnes')
      expect(row.text()).toContain('Current tonnage: Up to 500 tonnes')
      expect(testIdText($, 'request-type-item-tonnage')).toBe('Upgrade tonnage')
      expect(testIdText($, 'site-charge')).toBe('£1,738.00')
      expect($('[data-testid="site-view-link"]').attr('href')).toBe(
        `${MANAGE_URL}/change-requests/item-tonnage`
      )
      expect(testIdText($, 'outstanding-total')).toBe('£1,738.00')
      expect(testIdText($, 'admin-fee-notice')).toBe(
        "There's a £100 admin charge for tonnage band upgrades."
      )
      expect($('[data-testid="pay-application-charge"]').attr('href')).toBe(
        `${BASE}/pay?resume=1`
      )
    })

    test('shows the submitted charge when the payment status cannot be read', async () => {
      mockGet({ status: { state: 'Unknown', items: [] } })
      const { result } = await inject(BASE)
      expect(testIdText(cheerio.load(result), 'site-charge')).toBe('£1,738.00')
    })
  })

  describe('Pay by bank transfer', () => {
    test('asks a reprocessor for the tonnage band upgrade’s total', async () => {
      mockGet()
      // RA-920: any open card payment is cancelled first.
      const post = vi.spyOn(apiClient, 'post').mockResolvedValue(undefined)
      const { statusCode, result } = await inject(`${BASE}/bank-transfer`)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect(testIdText($, 'bank-amount')).toBe('£1,738.00')
      expect(testIdText($, 'bank-payment-reference')).toBe('PR/PK/REP/50018')
      expect($('[data-testid="return-home"]').attr('href')).toBe(MANAGE_URL)
      expect(post).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(`/requests/${REQ}/payments/cancel-open$`)
        ),
        {},
        { timeout: 20000 }
      )
    })
  })

  describe('after the card payment', () => {
    const PAYMENT = {
      paymentId: 'p1',
      paid: true,
      finished: true,
      status: 'Succeeded',
      amountPence: 173800,
      paymentReference: 'PR/PK/REP/50018',
      description:
        'Upgrade tonnage to up to 5,000 tonnes for accreditation A27ER0500180001PL',
      regulatorCode: 'EA',
      paidAt: '2027-05-01T11:36:35Z',
      requestId: REQ,
      applications: [
        {
          itemId: 'item-tonnage',
          label: 'Upgrade tonnage (Up to 5,000 tonnes)',
          applicationReference: 'IYC-TON-2027-0001',
          chargePence: 173800
        }
      ]
    }

    test('GOV.UK Pay’s return shows a reprocessor the payment, home being the manage page', async () => {
      mockGet({ payment: PAYMENT })
      const { statusCode, result } = await inject(
        `${BASE}/payment/return/${TOKEN}`
      )
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect(result).toContain('Your payment was successful')
      expect($('[data-testid="return-home"]').attr('href')).toBe(MANAGE_URL)
    })

    test('the payment summary lists the tonnage band upgrade', async () => {
      mockGet({
        payment: PAYMENT,
        status: { ...OUTSTANDING, state: 'Paid', cardPayment: PAYMENT }
      })
      const { statusCode, result } = await inject(`${BASE}/payment-summary`)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      const rows = $('[data-testid="charge-row"]')
      expect(rows).toHaveLength(1)
      expect(rows.find('td').first().text()).toBe(
        'Upgrade tonnage (Up to 5,000 tonnes)'
      )
      expect(testIdText($, 'total-paid')).toBe('£1,738.00')
    })

    test('the payment summary’s Return to home goes to the manage page', async () => {
      mockGet({
        payment: PAYMENT,
        status: { ...OUTSTANDING, state: 'Paid', cardPayment: PAYMENT }
      })
      const { result } = await inject(`${BASE}/payment-summary`)
      const $ = cheerio.load(result)
      expect(testIdText($, 'return-home')).toBe('Return to home')
      expect($('[data-testid="return-home"]').attr('href')).toBe(MANAGE_URL)
    })
  })

  describe('a reprocessor', () => {
    test.each(['', '/pay', '/bank-transfer', '/payment-summary'])(
      'has no ORS change application to pay for (%s)',
      async (path) => {
        mockGet({ requests: [orsRequest(), tonnageRequest()] })
        const { statusCode } = await inject(
          `${MANAGE_URL}/change-applications/${ORS_REQ}${path}`
        )
        expect(statusCode).toBe(statusCodes.notFound)
      }
    )
  })
})
