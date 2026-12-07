import { describe, test, expect, beforeAll, afterAll, vi } from 'vitest'
import { createServer } from '../../server.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { INTERIM_ACTIONS, interimSitePage } from './interim-site-page.js'

// RA-667: the interim site page driven by a second flow, keyed by itemId with
// its own URLs and only the actions a new site allows.
const BASE = '/test-new-site/{itemId}'
const ITEM = '/test-new-site/item-1'
const CHANGE_ID = '7a1c2d0e-0000-4000-8000-000000000009'

const ADDITION = {
  siteName: 'Krakow Depot',
  addressLine1: '1 Quay Street',
  townOrCity: 'Port',
  country: 'Poland',
  operationCodes: ['R13'],
  contactName: 'Alex Morgan',
  contactEmail: 'alex@example.com',
  contactPhone: '0123456789'
}

const calls = {
  add: vi.fn(),
  changeAddition: vi.fn(),
  removeAddition: vi.fn()
}

const page = interimSitePage({
  resolver: {
    load: async (request, h) =>
      request.params.itemId === 'gone'
        ? { redirect: h.redirect('/gone') }
        : { itemId: request.params.itemId },
    existing: () => null,
    addition: (loaded, changeId) => (changeId === CHANGE_ID ? ADDITION : null),
    save: async (request, h, loaded, call) => {
      await call()
      return null
    }
  },
  calls,
  urls: {
    back: ({ itemId }) => `/test-new-site/${itemId}/check`,
    saved: ({ itemId }) => `/test-new-site/${itemId}/check?saved=1`
  },
  actions: [
    INTERIM_ACTIONS.add,
    INTERIM_ACTIONS.editAddition,
    INTERIM_ACTIONS.removeAddition
  ],
  refusedOnParent: (h) => h.response('refused').code(statusCodes.conflict)
})

describe('#interimSitePage', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    server.route(page.routes(BASE, { auth: false }))
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('adds an interim site through the flow’s own call and URLs', async () => {
    const { result } = await server.inject(`${ITEM}/interim-sites/new`)
    expect(result).toContain('Add an interim site')
    expect(result).toContain(`href="/test-new-site/item-1/check"`)
    expect(result).toContain('R13 — Interim storage of wastes')

    const { headers } = await server.inject({
      method: 'POST',
      url: `${ITEM}/interim-sites/new`,
      payload: ADDITION
    })
    expect(calls.add).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ itemId: 'item-1' }),
        loaded: { itemId: 'item-1' }
      }),
      expect.objectContaining({ siteName: 'Krakow Depot', postcode: null })
    )
    expect(headers.location).toBe('/test-new-site/item-1/check?saved=1')
  })

  test('edits and removes an addition', async () => {
    const { result } = await server.inject(
      `${ITEM}/interim-site-changes/${CHANGE_ID}`
    )
    expect(result).toContain('value="Krakow Depot"')

    await server.inject({
      method: 'POST',
      url: `${ITEM}/interim-site-changes/${CHANGE_ID}`,
      payload: { ...ADDITION, siteName: 'Krakow Hub' }
    })
    expect(calls.changeAddition).toHaveBeenCalledWith(
      expect.anything(),
      CHANGE_ID,
      expect.objectContaining({ siteName: 'Krakow Hub' })
    )

    const { headers } = await server.inject({
      method: 'POST',
      url: `${ITEM}/interim-site-changes/${CHANGE_ID}/remove`
    })
    expect(calls.removeAddition).toHaveBeenCalledWith(
      expect.anything(),
      CHANGE_ID
    )
    expect(headers.location).toBe('/test-new-site/item-1/check?saved=1')
  })

  test('the resolver can send the request elsewhere', async () => {
    const { headers } = await server.inject(
      '/test-new-site/gone/interim-sites/new'
    )
    expect(headers.location).toBe('/gone')
  })

  test.each([
    ['GET', '/interim-sites/902511'],
    ['POST', '/interim-sites/902511/remove'],
    ['POST', `/interim-site-changes/${CHANGE_ID}/undo`]
  ])(
    'an action it does not allow has no route (%s %s)',
    async (method, path) => {
      const { statusCode } = await server.inject({
        method,
        url: `${ITEM}${path}`
      })
      expect(statusCode).toBe(statusCodes.notFound)
    }
  )
})
