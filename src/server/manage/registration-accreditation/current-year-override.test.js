import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '../../../config/config.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import {
  MANAGE_URL,
  approvedRegistration,
  makeManageApp,
  mockManageGets,
  noChangeRequests,
  noReaccreditationOffer,
  reaccreditationOffer,
  registrationOnlyExporter
} from '../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../common/test-helpers/manage-page.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

const OVERRIDE = 'featureFlags.currentYearOverride'
const NUMBER_2027 = 'A27EX0500180001PL'

// A test environment whose data is all for 2027, during 2026.
describe('CURRENT_YEAR_OVERRIDE on the manage page', () => {
  const page = setupManagePageServer()

  async function pageFor(
    apps,
    registration = approvedRegistration,
    offer = noReaccreditationOffer
  ) {
    mockManageGets(apps, registration, noChangeRequests, [], offer)
    const { statusCode, payload } = await page.get(MANAGE_URL)
    expect(statusCode).toBe(statusCodes.ok)
    return payload
  }

  beforeEach(() => {
    vi.setSystemTime(new Date('2026-12-08T12:00:00Z'))
  })

  afterEach(() => {
    config.set(OVERRIDE, 0)
  })

  // With no current accreditation, a registration-only operator's page.
  test('without it, a 2027 accreditation is not current in 2026', async () => {
    expect(
      await pageFor([makeManageApp()], registrationOnlyExporter)
    ).not.toContain(NUMBER_2027)
  })

  test('set to 2027, shows the 2027 accreditation as current', async () => {
    config.set(OVERRIDE, 2027)

    expect(await pageFor([makeManageApp()])).toContain(NUMBER_2027)
  })

  // RA-928: the backend, with the same override, decides the year offered;
  // its deadline is still the real date's.
  test('set to 2027, shows the 2028 re-accreditation offered with its real deadline', async () => {
    config.set(OVERRIDE, 2027)

    const payload = await pageFor(
      [makeManageApp()],
      approvedRegistration,
      reaccreditationOffer(2028)
    )

    expect(payload).toMatch(
      /data-testid="apply-banner-link"[^>]*>\s*Start your 2028 application\s*</
    )
    expect(payload).toMatch(
      /Apply by 30 September 2027 to be accredited from 1 January 2028\./
    )
  })
})
