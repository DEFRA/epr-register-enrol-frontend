import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  vi,
  beforeEach
} from 'vitest'
import { createServer } from '../../server.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { setFeatureFlag } from '../../common/test-helpers/feature-flags.js'

// RA-676: withdrawing an approved ORS from the accreditation.
const APP = 'a26000000000000000050025'
const BASE = `/accreditation/manage-overseas-sites/${APP}`
const WITHDRAW = `${BASE}/withdraw/902501`
const MANAGE = '/manage/50025/R26EX0500250001PL/Plastic/overseas-sites'
// RA-659: the change application is on the manage path.
const CHANGE_APPLICATION =
  '/manage/50025/R26EX0500250001PL/Plastic/change-application'

const SITE = {
  siteId: 902501,
  orsId: '001',
  siteName: 'Gdansk Recykling',
  addressLine1: 'ul. Portowa 1',
  country: 'Poland',
  interimSites: [
    {
      siteId: 902511,
      siteName: 'Gdynia Transfer Hub',
      country: 'Poland',
      operationCodes: ['R3', 'R13']
    },
    { siteId: 902512, siteName: 'Szczecin Sorting Centre' },
    {
      siteId: 902513,
      siteName: 'Withdrawn Earlier Depot',
      removedAt: '2026-03-01T00:00:00Z'
    }
  ]
}

function entry(overrides = {}) {
  return {
    siteId: 902501,
    orsId: '001',
    accreditationStatus: 'Approved',
    pendingRequestStatus: null,
    lockedFields: [],
    site: SITE,
    ...overrides
  }
}

function makeView({ sites = [entry()], activeItems = null } = {}) {
  const activeRequest = activeItems
    ? {
        requestId: 'req-1',
        status: 'InProgress',
        sites: activeItems,
        isComplete: true,
        charge: { chargeableSites: 0, chargePerSitePence: 32800, totalPence: 0 }
      }
    : null
  return {
    organisationId: '50025',
    applicationId: APP,
    registrationReference: 'R26EX0500250001PL',
    materialType: 'Plastic',
    year: 2026,
    sites,
    activeRequest,
    requests: activeRequest ? [activeRequest] : []
  }
}

const withdrawalItem = {
  siteId: 902501,
  orsId: '001',
  siteName: 'Gdansk Recykling',
  changeType: 'withdraw-overseas-site',
  status: 'InProgress',
  isComplete: true,
  missingFields: []
}

function mockGet(view) {
  return vi.spyOn(apiClient, 'get').mockResolvedValue(view)
}

function apiError(status) {
  return Object.assign(new Error(`HTTP ${status}`), { status })
}

describe('#withdrawOverseasSite (RA-676)', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.restoreAllMocks()
    setFeatureFlag('inYearChangesEnabled', true)
  })

  test.each([
    ['GET', WITHDRAW],
    ['POST', WITHDRAW],
    ['GET', `/cy${WITHDRAW}`]
  ])('%s %s is 404 while in-year changes are off', async (method, url) => {
    // The flag was set on in beforeEach; restore before setting it off.
    vi.restoreAllMocks()
    setFeatureFlag('inYearChangesEnabled', false)
    const get = vi.spyOn(apiClient, 'get')
    const { statusCode } = await server.inject({ method, url })
    expect(statusCode).toBe(statusCodes.notFound)
    expect(get).not.toHaveBeenCalled()
  })

  describe('while the regulator has a query open on another ORS (RA-698)', () => {
    // RA-698 AC05/AC09: an open query holds only the queried ORS (here
    // 009, in a submitted request), so this ORS can still be managed.
    function withQueryOnAnotherOrs(view) {
      const queried = {
        requestId: 'req-0',
        status: 'Submitted',
        sites: [
          {
            siteId: 902509,
            orsId: '009',
            siteName: 'Krakow Recykling',
            changeType: 'update-overseas-site',
            status: 'Queried'
          }
        ]
      }
      return {
        ...view,
        sites: [
          ...view.sites.filter((site) => site.siteId !== 902509),
          {
            siteId: 902509,
            orsId: '009',
            accreditationStatus: 'Approved',
            pendingRequestId: 'req-0',
            pendingRequestStatus: 'Submitted',
            lockedFields: [],
            site: {
              siteId: 902509,
              siteName: 'Krakow Recykling',
              country: 'Poland'
            }
          }
        ],
        requests: [...view.requests, queried],
        hasOpenQuery: true
      }
    }

    test('the confirmation page renders', async () => {
      mockGet(withQueryOnAnotherOrs(makeView()))
      const { statusCode, result } = await server.inject(WITHDRAW)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="withdraw-button"')
    })

    test('the withdrawal is added to the draft', async () => {
      mockGet(withQueryOnAnotherOrs(makeView()))
      const post = vi.spyOn(apiClient, 'post').mockResolvedValue({})
      const { headers } = await server.inject({ method: 'POST', url: WITHDRAW })

      expect(post).toHaveBeenCalled()
      expect(headers.location).toBe(CHANGE_APPLICATION)
    })
  })

  describe('the confirmation page (AC01, AC02)', () => {
    test('asks the operator to confirm, with the warning, the interim sites that go too, and a way back', async () => {
      mockGet(makeView())
      const { statusCode, result } = await server.inject(WITHDRAW)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain(
        'Are you sure you want to withdraw Gdansk Recykling from your accreditation?'
      )
      expect(result).toMatch(
        /data-testid="row-site-value">001 Gdansk Recykling</
      )
      expect(result).toMatch(
        /data-testid="row-address-value">ul. Portowa 1, Poland</
      )
      expect(result).toContain(
        'If you withdraw this overseas reprocessing site (ORS), you will not be able to issue PERNs for any packaging waste that you export to it.'
      )
      expect(result).toMatch(
        /data-testid="withdraw-interim-site-902511">Gdynia Transfer Hub, Poland, R3, R13</
      )
      expect(result).toMatch(
        /data-testid="withdraw-interim-site-902512">Szczecin Sorting Centre</
      )
      // Not an interim site the ORS has already withdrawn.
      expect(result).not.toContain('Withdrawn Earlier Depot')
      expect(result).toContain('What else will happen if you withdraw this ORS')
      expect(result).toContain(
        'will be withdrawn from your 2026 accreditation for plastic, along with the 2 interim sites'
      )
      expect(result).toContain(
        'will stay on your registration so that you can still record any packaging waste that you export to it'
      )
      expect(result).toContain(
        'You can apply to add it back to your accreditation at a later date if you need to.'
      )
      expect(result).toMatch(
        new RegExp(`<form method="post" action="${WITHDRAW}"`)
      )
      expect(result).toMatch(
        /data-testid="withdraw-button"[^>]*>\s*Withdraw site from accreditation\s*</
      )
      expect(result).toMatch(
        new RegExp(`href="${MANAGE}"[^>]*data-testid="cancel-link"`)
      )
      expect(result).toMatch(
        new RegExp(`href="${MANAGE}"[^>]*data-testid="back-link"`)
      )
    })

    test('leaves out the interim sites line when the ORS has none', async () => {
      mockGet(
        makeView({
          sites: [entry({ site: { ...SITE, interimSites: [] } })]
        })
      )
      const { result } = await server.inject(WITHDRAW)

      expect(result).not.toContain('data-testid="row-interim-sites"')
      expect(result).toContain(
        'will be withdrawn from your 2026 accreditation for plastic</li>'
      )
      expect(result).toContain('data-testid="withdraw-button"')
    })

    test('says "the 1 interim site" when the ORS has one', async () => {
      mockGet(
        makeView({
          sites: [
            entry({
              site: { ...SITE, interimSites: [SITE.interimSites[0]] }
            })
          ]
        })
      )
      const { result } = await server.inject(WITHDRAW)

      expect(result).toContain(
        'for plastic, along with the 1 interim site</li>'
      )
    })

    test('is in Welsh under /cy', async () => {
      mockGet(makeView())
      const { statusCode, result } = await server.inject(`/cy${WITHDRAW}`)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('Tynnu&#39;r safle&#39;n ôl o&#39;r achrediad')
      // RA-948: placeholder until the Welsh translation arrives.
      expect(result).toContain(
        '[Welsh] will stay on your registration so that you can still record any packaging waste that you export to it'
      )
    })

    test('shows an ORS whose withdrawal is already in the draft', async () => {
      mockGet(
        makeView({
          sites: [entry({ pendingRequestStatus: 'InProgress' })],
          activeItems: [withdrawalItem]
        })
      )
      const { statusCode } = await server.inject(WITHDRAW)

      expect(statusCode).toBe(statusCodes.ok)
    })

    test.each([
      [
        'an ORS the accreditation does not list',
        makeView({ sites: [entry({ siteId: 902599, orsId: '099' })] })
      ],
      [
        'an ORS that is only registered',
        makeView({ sites: [entry({ accreditationStatus: 'Registered' })] })
      ],
      [
        'an ORS in a submitted request',
        makeView({ sites: [entry({ pendingRequestStatus: 'Submitted' })] })
      ],
      [
        'an ORS with another change in the draft (Q8)',
        makeView({
          sites: [entry({ pendingRequestStatus: 'InProgress' })],
          activeItems: [
            { ...withdrawalItem, changeType: 'update-overseas-site' }
          ]
        })
      ]
    ])('goes back to Manage ORS for %s', async (_name, view) => {
      mockGet(view)
      const { statusCode, headers } = await server.inject(WITHDRAW)

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(MANAGE)
    })

    test('is not found for an application with no sites', async () => {
      mockGet({ ...makeView(), sites: undefined })
      const { statusCode } = await server.inject(WITHDRAW)

      expect(statusCode).toBe(statusCodes.notFound)
    })
  })

  describe('Withdraw site', () => {
    test('adds the withdrawal to the draft and opens the change application', async () => {
      mockGet(makeView())
      const post = vi.spyOn(apiClient, 'post').mockResolvedValue({})
      const { statusCode, headers } = await server.inject({
        method: 'POST',
        url: WITHDRAW
      })

      expect(post).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(
            `/accreditation-changes/[^/]+/${APP}/requests/current/sites$`
          )
        ),
        { siteId: 902501, changeType: 'withdraw-overseas-site' }
      )
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(CHANGE_APPLICATION)
    })

    test('a withdrawal already in the draft is posted again without harm', async () => {
      mockGet(
        makeView({
          sites: [entry({ pendingRequestStatus: 'InProgress' })],
          activeItems: [withdrawalItem]
        })
      )
      const post = vi.spyOn(apiClient, 'post').mockResolvedValue({})
      const { headers } = await server.inject({ method: 'POST', url: WITHDRAW })

      expect(post).toHaveBeenCalledTimes(1)
      expect(headers.location).toBe(CHANGE_APPLICATION)
    })

    test.each([statusCodes.notFound, statusCodes.conflict])(
      'a %s from the backend (nothing to withdraw) goes back to Manage ORS',
      async (status) => {
        mockGet(makeView())
        vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(status))
        const { headers } = await server.inject({
          method: 'POST',
          url: WITHDRAW
        })

        expect(headers.location).toBe(MANAGE)
      }
    )

    test('any other failure is an error, not a silent redirect', async () => {
      mockGet(makeView())
      vi.spyOn(apiClient, 'post').mockRejectedValue(apiError(500))
      const { statusCode } = await server.inject({
        method: 'POST',
        url: WITHDRAW
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('posts nothing for an ORS that cannot be withdrawn', async () => {
      mockGet(
        makeView({ sites: [entry({ pendingRequestStatus: 'Submitted' })] })
      )
      const post = vi.spyOn(apiClient, 'post').mockResolvedValue({})
      const { headers } = await server.inject({ method: 'POST', url: WITHDRAW })

      expect(post).not.toHaveBeenCalled()
      expect(headers.location).toBe(MANAGE)
    })
  })
})
