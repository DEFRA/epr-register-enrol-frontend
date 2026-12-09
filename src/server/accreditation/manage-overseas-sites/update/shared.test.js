import { afterEach, describe, expect, test, vi } from 'vitest'
import { statusCodes } from '../../../common/constants/status-codes.js'
import { accreditationChangesService } from '../../../common/helpers/accreditationChangesService.js'
import { savedOrRefused, siteInterimCalls } from './shared.js'

const h = { redirect: (url) => ({ redirectedTo: url }) }

const failing = (status, response) => () =>
  Promise.reject(Object.assign(new Error('refused'), { status, response }))

const REDIRECT = {
  redirectOn: [statusCodes.notFound, statusCodes.unprocessableEntity],
  redirectUrl: '/back'
}

describe('savedOrRefused', () => {
  test('is null when the call saves', async () => {
    const call = vi.fn().mockResolvedValue(undefined)
    expect(await savedOrRefused(h, call, REDIRECT)).toBeNull()
    expect(call).toHaveBeenCalledOnce()
  })

  test('gives a 400’s field errors', async () => {
    const result = await savedOrRefused(
      h,
      failing(statusCodes.badRequest, { errors: { siteName: 'Too long' } }),
      REDIRECT
    )
    expect(result).toEqual({ errors: { siteName: 'Too long' } })
  })

  test('gives a 409’s message', async () => {
    const result = await savedOrRefused(
      h,
      failing(statusCodes.conflict, JSON.stringify({ detail: 'Sent' })),
      REDIRECT
    )
    expect(result).toEqual({ message: 'Sent' })
  })

  test.each([statusCodes.notFound, statusCodes.unprocessableEntity])(
    'redirects on a %s it is given',
    async (status) => {
      expect(await savedOrRefused(h, failing(status), REDIRECT)).toEqual({
        redirect: { redirectedTo: '/back' }
      })
    }
  )

  test('throws a status it is not given to redirect on', async () => {
    await expect(
      savedOrRefused(h, failing(statusCodes.unprocessableEntity), {
        redirectOn: [statusCodes.notFound],
        redirectUrl: '/back'
      })
    ).rejects.toMatchObject({ status: statusCodes.unprocessableEntity })
  })
})

describe('siteInterimCalls', () => {
  const context = {
    organisationId: 'org-1',
    params: { applicationId: 'app-1', siteId: '900182' }
  }
  const body = { siteName: 'Antwerp Depot' }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test.each([
    ['add', 'addInterimSite', [body], [body]],
    ['change', 'changeInterimSite', ['902511', body], ['902511', body]],
    ['remove', 'removeInterimSite', ['902511'], ['902511']],
    [
      'changeAddition',
      'changeInterimSiteAddition',
      ['change-1', body],
      ['change-1', body]
    ],
    ['removeAddition', 'undoInterimSiteChange', ['change-1'], ['change-1']],
    ['undo', 'undoInterimSiteChange', ['change-1'], ['change-1']]
  ])(
    '%s calls %s, keyed by the route’s ORS',
    async (name, method, args, forwarded) => {
      const spy = vi
        .spyOn(accreditationChangesService, method)
        .mockResolvedValue('done')
      expect(await siteInterimCalls[name](context, ...args)).toBe('done')
      expect(spy).toHaveBeenCalledWith('org-1', 'app-1', '900182', ...forwarded)
    }
  )
})
