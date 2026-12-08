import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '../../../config/config.js'
import { currentYear } from './currentYear.js'

const OVERRIDE = 'featureFlags.currentYearOverride'

describe('#currentYear', () => {
  const setNow = (iso) => vi.setSystemTime(new Date(iso))

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    config.set(OVERRIDE, 0)
  })

  test('has no override by default', () => {
    expect(config.default(OVERRIDE)).toBe(0)
  })

  test('is the UTC year from the clock', () => {
    setNow('2026-12-31T23:59:59Z')
    expect(currentYear()).toBe(2026)

    setNow('2027-01-01T00:00:00Z')
    expect(currentYear()).toBe(2027)
  })

  test('is the override while the override is ahead of the clock', () => {
    setNow('2026-12-08T12:00:00Z')
    config.set(OVERRIDE, 2027)

    expect(currentYear()).toBe(2027)
  })

  test.each([
    ['the override year', '2027-06-15T12:00:00Z', 2027],
    ['a later year', '2028-01-01T00:00:00Z', 2028]
  ])(
    'ignores the override once the clock reaches %s',
    (_when, now, expected) => {
      setNow(now)
      config.set(OVERRIDE, 2027)

      expect(currentYear()).toBe(expected)
    }
  )
})
