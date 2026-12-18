import { describe, test, expect } from 'vitest'
import { trimCoordinates } from './overseasSiteLocationValidation.js'

// RA-914: coordinates past 10 decimal places are cut to 10, never refused.
describe('#trimCoordinates', () => {
  test('cuts a value past 10 decimal places without rounding', () => {
    expect(trimCoordinates('51.12345678909999, -0.1234')).toBe(
      '51.1234567890, -0.1234'
    )
  })

  test('rebuilds the pair as "lat, lng"', () => {
    expect(trimCoordinates('-33.123456789012345,151.1234567890123')).toBe(
      '-33.1234567890, 151.1234567890'
    )
  })

  test.each(['51.1234567890, -0.1234567890', '51.1234,-0.1234', ' 51.12, 0 '])(
    'leaves %j unchanged when no value is past 10 decimal places',
    (raw) => {
      expect(trimCoordinates(raw)).toBe(raw)
    }
  )

  test.each([
    'not coordinates',
    '51.12345678909999',
    '51.12345678909999, east',
    '51.12345678909999, -0.1, 3',
    ''
  ])('leaves non-numeric or malformed text %j unchanged', (raw) => {
    expect(trimCoordinates(raw)).toBe(raw)
  })

  test.each([null, undefined])('returns %s unchanged', (raw) => {
    expect(trimCoordinates(raw)).toBe(raw)
  })
})
