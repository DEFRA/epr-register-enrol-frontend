import { afterEach, describe, expect, test, vi } from 'vitest'

import { accreditationApiService } from '../../common/helpers/accreditationApiService.js'
import { currentYear } from '../../common/helpers/currentYear.js'
import { fetchCurrentAccreditation } from './current-accreditation.js'

const NUMBERLESS_WARNING =
  'Approved current-year accreditation application has no accreditation number'

const urlMaterial = { materialType: 'Plastic', glassRecyclingProcess: null }

const listed = (overrides = {}) => ({
  applicationId: 'app-current',
  registrationId: 'REG001',
  materialType: 'Plastic',
  year: currentYear(),
  applicationStatus: 'Approved',
  accreditationNumber: 'A27EX0500180001PL',
  createdAt: '2026-10-01T00:00:00Z',
  ...overrides
})

async function fetchWith(applications) {
  vi.spyOn(accreditationApiService, 'listApplications').mockResolvedValue(
    applications
  )
  vi.spyOn(accreditationApiService, 'getApplication').mockImplementation(
    async (_organisationId, applicationId) => ({ applicationId })
  )
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const result = await fetchCurrentAccreditation({
    organisationId: 'reex-org-123',
    registrationId: 'REG001',
    registrationNumber: 'R27EX0500180001PL',
    urlMaterial,
    logger
  })
  return { result, logger }
}

describe('#fetchCurrentAccreditation', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test.each([
    ['null', null],
    ['missing', undefined],
    ['blank', '  '],
    ['not a string', 12345]
  ])(
    'skips an Approved current-year application whose number is %s and warns',
    async (_label, accreditationNumber) => {
      const { result, logger } = await fetchWith([
        listed({ applicationId: 'app-numberless', accreditationNumber })
      ])

      expect(result.application).toBeNull()
      expect(logger.warn).toHaveBeenCalledTimes(1)
      expect(logger.warn).toHaveBeenCalledWith(
        {
          organisationId: 'reex-org-123',
          registrationId: 'REG001',
          registrationNumber: 'R27EX0500180001PL',
          ...urlMaterial,
          applicationIds: ['app-numberless']
        },
        NUMBERLESS_WARNING
      )
    }
  )

  test('chooses an older numbered application and still warns about the numberless one', async () => {
    const { result, logger } = await fetchWith([
      listed({ applicationId: 'app-older', createdAt: '2026-09-01T00:00:00Z' }),
      listed({ applicationId: 'app-numberless', accreditationNumber: null })
    ])

    expect(result.application).toEqual({ applicationId: 'app-older' })
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ applicationIds: ['app-numberless'] }),
      NUMBERLESS_WARNING
    )
  })

  test('logs no warning when the current accreditation has a number', async () => {
    const { result, logger } = await fetchWith([listed()])

    expect(result.application).toEqual({ applicationId: 'app-current' })
    expect(logger.warn).not.toHaveBeenCalled()
  })
})
