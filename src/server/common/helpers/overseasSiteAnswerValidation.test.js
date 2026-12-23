import { describe, test, expect } from 'vitest'
import {
  normaliseRecyclingCodes,
  readConditionsOfExport
} from './overseasSiteAnswerValidation.js'

const t = (key) => key

describe('normaliseRecyclingCodes', () => {
  test('nothing ticked is no codes', () => {
    expect(normaliseRecyclingCodes(undefined)).toEqual([])
    expect(normaliseRecyclingCodes(null)).toEqual([])
  })

  test('one ticked box, sent as a string, is one code', () => {
    expect(normaliseRecyclingCodes('R3')).toEqual(['R3'])
  })

  test('several ticked boxes, sent as an array, keep their order', () => {
    expect(normaliseRecyclingCodes(['R3', 'R12'])).toEqual(['R3', 'R12'])
  })

  test('trims codes and drops blank and non-string values', () => {
    expect(
      normaliseRecyclingCodes([' R3 ', '', '  ', 5, null, ['R4'], 'R13'])
    ).toEqual(['R3', 'R13'])
    expect(normaliseRecyclingCodes('   ')).toEqual([])
  })
})

describe('readConditionsOfExport', () => {
  test('yes is true', () => {
    expect(readConditionsOfExport(t, 'yes')).toEqual({
      answer: true,
      error: null
    })
  })

  test('no is false', () => {
    expect(readConditionsOfExport(t, 'no')).toEqual({
      answer: false,
      error: null
    })
  })

  test.each([undefined, '', 'YES', 'true', ['yes']])(
    '%j is refused as unanswered',
    (value) => {
      expect(readConditionsOfExport(t, value)).toEqual({
        answer: null,
        error: 'pages.addOverseasSite.conditionsOfExport.validation.required'
      })
    }
  )
})
