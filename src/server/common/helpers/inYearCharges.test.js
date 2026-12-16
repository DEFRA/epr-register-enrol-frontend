import { describe, expect, test } from 'vitest'

import { adminFeeNotice, formatPenceInText } from './inYearCharges.js'

const t = (key, { fee } = {}) => `${key} ${fee}`

const tonnageRequest = (adminFeePence) => ({
  tonnageBandUpgrade: { charge: { adminFeePence } }
})

describe('formatPenceInText', () => {
  test.each([
    [10000, '£100'],
    [10050, '£100.50'],
    [500000, '£5,000']
  ])('formats %i pence as %s', (pence, expected) => {
    expect(formatPenceInText(pence)).toBe(expected)
  })
})

describe('adminFeeNotice', () => {
  test('quotes a whole-pound fee without pence', () => {
    expect(adminFeeNotice(t, tonnageRequest(10000))).toBe(
      'common.inYearCharges.adminFeeNotice £100'
    )
  })

  test('keeps the pence when there are some', () => {
    expect(adminFeeNotice(t, tonnageRequest(10050))).toBe(
      'common.inYearCharges.adminFeeNotice £100.50'
    )
  })
})
