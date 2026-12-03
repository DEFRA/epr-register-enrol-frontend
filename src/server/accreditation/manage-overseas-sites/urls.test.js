import { describe, expect, test } from 'vitest'

import { cameFromQuery, paymentSummaryUrl, paymentUrl } from './urls.js'

const BASE = '/accreditation/manage-overseas-sites/app-1'
const TOKEN = 'test-return-token-0000000000000000000000'

describe('payment page origins', () => {
  test.each([
    [{ pay: true }, `${BASE}/payment?request=req-1&from=pay`],
    [{ submitted: true }, `${BASE}/payment?request=req-1&from=submitted`],
    [
      { returnToken: TOKEN },
      `${BASE}/payment?request=req-1&from=return&token=${TOKEN}`
    ],
    [undefined, `${BASE}/payment?request=req-1`]
  ])('adds %o to a URL naming its request', (cameFrom, expected) => {
    expect(paymentUrl('app-1', 'req-1', cameFrom)).toBe(expected)
  })

  test('starts the query when the URL names no request', () => {
    expect(paymentUrl('app-1', undefined, { pay: true })).toBe(
      `${BASE}/payment?from=pay`
    )
    expect(paymentSummaryUrl('app-1', null, { returnToken: TOKEN })).toBe(
      `${BASE}/payment-summary?from=return&token=${TOKEN}`
    )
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
