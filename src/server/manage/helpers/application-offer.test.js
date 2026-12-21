import { afterEach, describe, expect, test, vi } from 'vitest'

import { apiClient } from '../../common/api-client.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { apiError } from '../../common/test-helpers/manage-api.js'
import { fetchApplicationOffer } from './application-offer.js'

const OFFER_URL =
  '/api/v1/accreditation-applications/reex-org-123/REG001/Plastic/reaccreditation-offer'

const context = { reExOrganisationId: 'reex-org-123', registrationId: 'REG001' }

const fakeRequest = (materialType = 'Plastic') => ({
  params: { materialType },
  logger: { error: vi.fn(), warn: vi.fn() }
})

const mockOffer = (response) =>
  vi.spyOn(apiClient, 'get').mockImplementation(async () => {
    if (response instanceof Error) {
      throw response
    }
    return response
  })

describe('fetchApplicationOffer', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test("asks for the registration's offer by ReEx's organisation id", async () => {
    const getSpy = mockOffer({ offer: null })

    await fetchApplicationOffer(fakeRequest(), context)

    expect(getSpy).toHaveBeenCalledWith(OFFER_URL)
  })

  // The backend takes our material name, not the Re/Ex read model's.
  test('asks for Glass for a glass recycling process', async () => {
    const getSpy = mockOffer({ offer: null })

    await fetchApplicationOffer(fakeRequest('glass_re_melt'), context)

    expect(getSpy).toHaveBeenCalledWith(
      '/api/v1/accreditation-applications/reex-org-123/REG001/Glass/reaccreditation-offer'
    )
  })

  test.each([
    ['Start', false],
    ['Continue', true]
  ])(
    'gives the year offered to %s, with hasDraft %s',
    async (action, hasDraft) => {
      mockOffer({ offer: { year: 2028, action } })

      expect(await fetchApplicationOffer(fakeRequest(), context)).toEqual({
        year: 2028,
        hasDraft
      })
    }
  )

  test('is null when the backend offers no year', async () => {
    mockOffer({ offer: null })

    expect(await fetchApplicationOffer(fakeRequest(), context)).toBeNull()
  })

  test('is null, having logged why, when the offer cannot be read', async () => {
    const error = apiError(statusCodes.internalServerError)
    mockOffer(error)
    const request = fakeRequest()

    expect(await fetchApplicationOffer(request, context)).toBeNull()
    expect(request.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        organisationId: 'reex-org-123',
        registrationId: 'REG001',
        materialType: 'Plastic',
        err: expect.objectContaining({ status: 500 })
      }),
      'Error fetching the re-accreditation offer'
    )
  })
})
