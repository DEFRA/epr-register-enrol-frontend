import { describe, expect, test } from 'vitest'

import {
  APPLICATION_ORIGINS,
  applicationOriginUrl,
  cameFromQuery,
  changeRequestsByReferenceUrl,
  submittedApplicationBankTransferUrl,
  submittedApplicationPaymentReturnUrl,
  submittedApplicationPaymentSummaryUrl,
  submittedApplicationPayUrl,
  submittedApplicationResumePayUrl,
  submittedApplicationUrl,
  submittedApplicationUrlFrom
} from './manage-urls.js'

const PARAMS = {
  organisationId: '50018',
  registrationNumber: 'R26EX0500180001PL',
  materialType: 'Plastic'
}
const REQ = '7a1c2d0e-0000-4000-8000-000000000001'
const BASE = `/manage/50018/R26EX0500180001PL/Plastic/change-applications/${REQ}`
const TOKEN = 'test-return-token-0000000000000000000000'

describe('submitted change application URLs (RA-659)', () => {
  test('are under the change request on the manage path', () => {
    expect(submittedApplicationUrl(PARAMS, REQ, 'en')).toBe(BASE)
    expect(submittedApplicationPayUrl(PARAMS, REQ, 'en')).toBe(`${BASE}/pay`)
    expect(submittedApplicationResumePayUrl(PARAMS, REQ, 'en')).toBe(
      `${BASE}/pay?resume=1`
    )
    expect(submittedApplicationBankTransferUrl(PARAMS, REQ, 'en')).toBe(
      `${BASE}/bank-transfer`
    )
    expect(submittedApplicationPaymentReturnUrl(PARAMS, REQ, TOKEN, 'en')).toBe(
      `${BASE}/payment/return/${TOKEN}`
    )
    expect(submittedApplicationPaymentSummaryUrl(PARAMS, REQ, 'en')).toBe(
      `${BASE}/payment-summary`
    )
  })

  test('keep the Welsh prefix', () => {
    expect(submittedApplicationPayUrl(PARAMS, REQ, 'cy')).toBe(`/cy${BASE}/pay`)
  })
})

describe('payment page origins', () => {
  test.each([
    [{ pay: true }, `${BASE}/bank-transfer?from=pay`],
    [{ submitted: true }, `${BASE}/bank-transfer?from=submitted`],
    [
      { returnToken: TOKEN },
      `${BASE}/bank-transfer?from=return&token=${TOKEN}`
    ],
    [undefined, `${BASE}/bank-transfer`]
  ])('adds %o to the URL', (cameFrom, expected) => {
    expect(
      submittedApplicationBankTransferUrl(PARAMS, REQ, 'en', cameFrom)
    ).toBe(expected)
  })

  test('the payment summary says it was opened from the return page', () => {
    expect(
      submittedApplicationPaymentSummaryUrl(PARAMS, REQ, 'en', {
        returnToken: TOKEN
      })
    ).toBe(`${BASE}/payment-summary?from=return&token=${TOKEN}`)
  })

  test.each([
    [{ from: 'pay' }, { pay: true }],
    [{ from: 'submitted' }, { submitted: true }],
    [{ from: 'return', token: TOKEN }, { returnToken: TOKEN }],
    [{ from: 'return', token: 'x' }, {}],
    [{ from: 'https://example.com' }, {}],
    [{ from: 'constructor' }, {}],
    [undefined, {}]
  ])('reads %o back as %o, and nothing it does not know', (query, expected) => {
    expect(cameFromQuery(query)).toEqual(expected)
  })
})

describe('the in-year change application page origin (RA-875)', () => {
  const MANAGE = '/manage/50018/R26EX0500180001PL/Plastic'

  test.each([
    [APPLICATION_ORIGINS.manage, `${BASE}?from=manage`],
    [APPLICATION_ORIGINS.changeRequests, `${BASE}?from=change-requests`],
    [APPLICATION_ORIGINS.overseasSites, `${BASE}?from=overseas-sites`]
  ])('links to the page from %s', (from, expected) => {
    expect(submittedApplicationUrlFrom(PARAMS, REQ, from, 'en')).toBe(expected)
  })

  test('links to the page with no origin it does not know', () => {
    expect(submittedApplicationUrlFrom(PARAMS, REQ, 'elsewhere', 'en')).toBe(
      BASE
    )
  })

  test('keeps the Welsh prefix', () => {
    expect(
      submittedApplicationUrlFrom(PARAMS, REQ, APPLICATION_ORIGINS.manage, 'cy')
    ).toBe(`/cy${BASE}?from=manage`)
    expect(
      applicationOriginUrl(PARAMS, APPLICATION_ORIGINS.changeRequests, 'cy')
    ).toBe(`/cy${MANAGE}/change-requests`)
  })

  test.each([
    ['manage', MANAGE],
    ['change-requests', `${MANAGE}/change-requests`],
    ['overseas-sites', `${MANAGE}/overseas-sites`],
    [undefined, MANAGE],
    ['', MANAGE],
    ['https://example.com', MANAGE],
    ['//example.com', MANAGE],
    ['constructor', MANAGE],
    ['__proto__', MANAGE],
    [['change-requests', 'manage'], MANAGE]
  ])(
    'reads %o back as %s, and the manage page for anything else',
    (from, url) => {
      expect(applicationOriginUrl(PARAMS, from, 'en')).toBe(url)
    }
  )
})

describe('the in-year change applications list by reference (RA-876)', () => {
  const LIST = '/manage/50018/R26EX0500180001PL/Plastic/change-requests'

  test('filters the list by the submission reference', () => {
    expect(
      changeRequestsByReferenceUrl(PARAMS, 'IYC-SUB-2027-00001', 'en')
    ).toBe(`${LIST}?reference=IYC-SUB-2027-00001`)
  })

  test('encodes the reference and keeps the Welsh prefix', () => {
    expect(changeRequestsByReferenceUrl(PARAMS, 'A&B 1', 'cy')).toBe(
      `/cy${LIST}?reference=A%26B%201`
    )
  })
})
