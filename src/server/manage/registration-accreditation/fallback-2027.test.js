import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '../../../config/config.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import {
  MANAGE_URL,
  apiError,
  makeManageApp,
  mockManageGets,
  registrationOnlyExporter
} from '../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../common/test-helpers/manage-page.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

const FLAG = 'featureFlags.inYearChanges2027FallbackEnabled'
const NUMBER_2026 = 'A26EX0500180001PL'
const NUMBER_2027 = 'A27EX0500180001PL'

const app2026 = (overrides) =>
  makeManageApp({
    id: 'app-2026',
    year: 2026,
    accreditationReference: NUMBER_2026,
    ...overrides
  })
const app2027 = (overrides) =>
  makeManageApp({
    id: 'app-2027',
    year: 2027,
    accreditationReference: NUMBER_2027,
    ...overrides
  })

// TEMPORARY (RA-858): delete this file with the flag in January 2027.
describe('#inYearChanges2027FallbackEnabled', () => {
  const page = setupManagePageServer()

  const setNow = (date) => vi.setSystemTime(new Date(`${date}T12:00:00Z`))

  async function shownNumber(apps, url = MANAGE_URL) {
    mockManageGets(apps, registrationOnlyExporter)
    const { statusCode, payload } = await page.get(url)
    expect(statusCode).toBe(statusCodes.ok)
    return [NUMBER_2026, NUMBER_2027].find((n) => payload.includes(n)) ?? null
  }

  beforeEach(() => {
    setNow('2026-11-30')
    config.set(FLAG, true)
  })

  afterEach(() => {
    config.set(FLAG, false)
  })

  test('is off by default', () => {
    expect(config.default(FLAG)).toBe(false)
  })

  test('flag on: shows the 2027 accreditation when there is none for 2026', async () => {
    expect(await shownNumber([app2027()])).toBe(NUMBER_2027)
  })

  test('flag on: the overseas sites page uses the 2027 accreditation too', async () => {
    const getSpy = mockManageGets([
      app2027({ overseasSites: { sectionStatus: 'Completed', sites: [] } })
    ])

    const { statusCode } = await page.get(`${MANAGE_URL}/overseas-sites`)

    expect(statusCode).toBe(statusCodes.ok)
    expect(getSpy.mock.calls.some(([url]) => url.endsWith('/app-2027'))).toBe(
      true
    )
  })

  test('flag on: still shows the 2026 accreditation, even when 2027 is newer', async () => {
    expect(
      await shownNumber([
        app2026({ createdAt: '2025-10-01T09:00:00Z' }),
        app2027()
      ])
    ).toBe(NUMBER_2026)
  })

  test.each(['Started', 'Submitted', 'Withdrawn', 'Rejected'])(
    'flag on: falls back when the 2026 application is %s',
    async (applicationStatus) => {
      expect(
        await shownNumber([app2026({ applicationStatus }), app2027()])
      ).toBe(NUMBER_2027)
    }
  )

  test.each([
    ['not Approved', { applicationStatus: 'Submitted' }],
    ['for another registration', { registrationId: 'REG999' }],
    ['for another material', { material: 'glass' }],
    ['for 2028', { year: 2028 }]
  ])(
    'flag on: does not fall back to an accreditation %s',
    async (_why, overrides) => {
      expect(await shownNumber([app2027(overrides)])).toBeNull()
    }
  )

  test('flag on: never falls back once 2026 is over', async () => {
    setNow('2028-01-01')

    expect(await shownNumber([app2027()])).toBeNull()
  })

  test('flag on: a failed lookup is still a service problem', async () => {
    mockManageGets([app2027()]).mockImplementation(async (url) => {
      if (url.startsWith('/api/v1/registrations/')) {
        return registrationOnlyExporter
      }
      throw apiError(statusCodes.internalServerError)
    })

    const { statusCode } = await page.get(MANAGE_URL)

    expect(statusCode).toBe(statusCodes.internalServerError)
  })

  test('flag off: ignores the 2027 accreditation', async () => {
    config.set(FLAG, false)

    expect(await shownNumber([app2027()])).toBeNull()
  })

  test('flag on with in-year changes off: the page stays a 404', async () => {
    page.setInYearChangesEnabled(false)
    mockManageGets([app2027()])

    const { statusCode } = await page.get(MANAGE_URL)

    expect(statusCode).toBe(statusCodes.notFound)
  })
})
