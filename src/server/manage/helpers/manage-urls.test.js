import { describe, expect, test } from 'vitest'

import {
  cameFromQuery,
  submittedApplicationBankTransferUrl,
  submittedApplicationPaymentReturnUrl,
  submittedApplicationPaymentSummaryUrl,
  submittedApplicationPayUrl,
  submittedApplicationResumePayUrl,
  submittedApplicationUrl
} from './manage-urls.js'

const PARAMS = {
  organisationId: '50018',
  registrationNumber: 'R26EX0500180001PL',
  materialType: 'Plastic'
}
const REQ = '7a1c2d0e-0000-4000-8000-000000000001'
const BASE = `/manage/50018/R26EX0500180001PL/Plastic/change-applications/${REQ}`
const TOKEN = 'test-return-token-0000000000000000000000'

describe('submitted change application URLs (RA-659 / 95r)', () => {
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
