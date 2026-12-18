import { describe, test, expect, beforeEach, onTestFinished, vi } from 'vitest'
import Boom from '@hapi/boom'

import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { operatorCanAccessOrganisation } from '../../common/helpers/reex-organisation-service.js'
import { stubApiClient } from '../../common/stub-api-client.js'
import { persistentStubApiClient } from '../../common/persistentStubApiClient.js'
import {
  MANAGE_ORG_ID as ORG_ID,
  MANAGE_REEX_ORG_ID as REEX_ORG_ID,
  MANAGE_REGISTRATION_ID as REGISTRATION_ID,
  MANAGE_REGISTRATION_NUMBER as REGISTRATION_NUMBER,
  MANAGE_MATERIAL as MATERIAL,
  MANAGE_CURRENT_YEAR as CURRENT_YEAR,
  MANAGE_URL as PAGE_URL,
  MANAGE_REEX_URL,
  apiError,
  approvedRegistration,
  makeManageApp as makeApp,
  mockManageGets,
  noChangeRequests,
  registrationOnlyExporter,
  registrationOnlyReprocessor
} from '../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../common/test-helpers/manage-page.js'
import { currentYear, yearSuffix } from '../../common/helpers/currentYear.js'
import {
  APPLIED_NEXT_YEAR_ORG,
  LAPSED_ACCREDITATION_ORG,
  MANAGE_EXPORTER_ORG,
  NO_CHANGE_REQUESTS_ORG,
  REAPPLY_CURRENT_YEAR_ORG,
  REFUSED_NEXT_YEAR_ORG,
  REGISTRATION_ONLY_ORG,
  createdRegistrationNumber,
  exporterRegistrationNumber,
  missingRegistrationNumber,
  reprocessorRegistrationNumber
} from '../../common/constants/test-orgs.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

// Read before any test spies on apiClient, which in tests is this same client.
const persistentGet = persistentStubApiClient.get
const WELSH_PAGE_URL = `/cy${PAGE_URL}`

const REGISTRATION_STATUS_URL = `/api/v1/registrations/by-number/${REGISTRATION_NUMBER}/status?organisationId=${ORG_ID}`

const LIST_URL = `/api/v1/accreditation-applications/${REEX_ORG_ID}`

// RA-739: the stub registration numbers follow the clock.
const stubManageUrl = (org, registrationNumber, material = 'Plastic') =>
  `/manage/${org.orgId}/${registrationNumber}/${material}`

const stubExporterUrl = (year = currentYear()) =>
  stubManageUrl(MANAGE_EXPORTER_ORG, exporterRegistrationNumber(year))

const reprocessorApp = () => makeApp({ wasteProcessingType: 'reprocessor' })

// request.logger is a pino child with its own level methods, so a spy on the
// server's logger never sees what a request logs.
function spyOnRequestWarnings(server) {
  const warn = vi.fn()
  const child = server.logger.child
  const childSpy = vi
    .spyOn(server.logger, 'child')
    .mockImplementation((...args) =>
      Object.assign(child.apply(server.logger, args), { warn })
    )
  onTestFinished(() => childSpy.mockRestore())
  return warn
}

function fetchedApplicationIds(getSpy) {
  return getSpy.mock.calls
    .map(([url]) => url)
    .filter((url) => url.startsWith(`${LIST_URL}/`))
    .map((url) => url.slice(LIST_URL.length + 1))
}

describe('#manageRegistrationAccreditationController', () => {
  const page = setupManagePageServer()
  const { get } = page

  test.each([PAGE_URL, WELSH_PAGE_URL])(
    'GET %s returns 404 when the flag is off, without reading data',
    async (url) => {
      page.setInYearChangesEnabled(false)
      const getSpy = mockManageGets([makeApp()])

      const { statusCode } = await get(url)

      expect(statusCode).toBe(statusCodes.notFound)
      expect(getSpy).not.toHaveBeenCalled()
      expect(operatorCanAccessOrganisation).not.toHaveBeenCalled()
    }
  )

  test('no longer serves the old /registration-accreditation path', async () => {
    mockManageGets([makeApp()])

    const { statusCode } = await get(`${PAGE_URL}/registration-accreditation`)

    expect(statusCode).toBe(statusCodes.notFound)
  })

  describe('organisation access', () => {
    test('returns 403 without reading data when the operator cannot access the organisation', async () => {
      const getSpy = mockManageGets([makeApp()])

      const { statusCode } = await get(
        `/manage/not-my-org/${REGISTRATION_NUMBER}/${MATERIAL}`
      )

      expect(statusCode).toBe(statusCodes.forbidden)
      expect(getSpy).not.toHaveBeenCalled()
    })

    test('returns the service-unavailable page when the access check is unavailable', async () => {
      operatorCanAccessOrganisation.mockRejectedValueOnce(
        Boom.serverUnavailable()
      )
      const getSpy = mockManageGets([makeApp()])

      const { statusCode } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.serviceUnavailable)
      expect(getSpy).not.toHaveBeenCalled()
    })
  })

  describe('choosing the current accreditation', () => {
    test('chooses the Approved current-year application over other years, statuses, registrations and materials', async () => {
      const getSpy = mockManageGets([
        makeApp({ id: 'app-last-year', year: CURRENT_YEAR - 1 }),
        makeApp({ id: 'app-next-year', year: CURRENT_YEAR + 1 }),
        makeApp({ id: 'app-started', applicationStatus: 'Started' }),
        makeApp({ id: 'app-withdrawn', applicationStatus: 'Withdrawn' }),
        makeApp({ id: 'app-other-registration', registrationId: 'REG999' }),
        makeApp({ id: 'app-other-material', material: 'glass' }),
        makeApp({
          id: 'app-current',
          createdAt: '2020-01-01T00:00:00Z'
        })
      ])

      const { statusCode } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(fetchedApplicationIds(getSpy)).toEqual(['app-current'])
    })

    test('chooses the most recent when several Approved current-year applications match', async () => {
      const getSpy = mockManageGets([
        makeApp({ id: 'app-older', createdAt: '2026-09-01T00:00:00Z' }),
        makeApp({ id: 'app-newest', createdAt: '2026-11-01T00:00:00Z' }),
        makeApp({ id: 'app-middle', createdAt: '2026-10-01T00:00:00Z' })
      ])

      await get(PAGE_URL)

      expect(fetchedApplicationIds(getSpy)).toEqual(['app-newest'])
    })

    test('takes the year from the clock on the last moment of the year', async () => {
      vi.setSystemTime(new Date(`${CURRENT_YEAR}-12-31T23:59:59.999Z`))
      const getSpy = mockManageGets([
        makeApp({ id: 'app-this-year' }),
        makeApp({ id: 'app-next-year', year: CURRENT_YEAR + 1 })
      ])

      await get(PAGE_URL)

      expect(fetchedApplicationIds(getSpy)).toEqual(['app-this-year'])
    })

    test('takes the year from the clock on the first moment of the next year', async () => {
      vi.setSystemTime(new Date(`${CURRENT_YEAR + 1}-01-01T00:00:00Z`))
      const getSpy = mockManageGets([
        makeApp({ id: 'app-this-year' }),
        makeApp({ id: 'app-next-year', year: CURRENT_YEAR + 1 })
      ])

      await get(PAGE_URL)

      expect(fetchedApplicationIds(getSpy)).toEqual(['app-next-year'])
    })
  })

  // RA-927: an Approved application without an accreditation number is bad
  // data, never the current accreditation, so the page falls back to the
  // registration and says so in the logs.
  describe('an Approved current-year application with no accreditation number', () => {
    const numberless = (overrides = {}) =>
      makeApp({
        id: 'app-numberless',
        accreditationReference: null,
        createdAt: '2026-11-01T00:00:00Z',
        ...overrides
      })

    test('shows the registration-only rows and still offers next year', async () => {
      const warn = spyOnRequestWarnings(page.server)
      const getSpy = mockManageGets(
        [
          makeApp({ id: 'app-last-year', year: CURRENT_YEAR - 1 }),
          numberless()
        ],
        registrationOnlyExporter
      )

      const { statusCode, result } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(fetchedApplicationIds(getSpy)).toEqual([])
      expect(result).toMatch(
        /<p[^>]*>\s*Registration status:\s*<\/p>\s*<div class="govuk-body" data-testid="registration-status">/
      )
      expect(result).toMatch(
        /data-testid="registration-status-tag"[^>]*>\s*Granted\s*</
      )
      expect(result).not.toContain('data-testid="application-status"')
      expect(result).not.toContain('data-testid="accreditation-number"')
      expect(result).not.toContain('data-testid="expiry-date"')
      expect(result).toMatch(
        /data-testid="apply-banner-link"[^>]*>\s*Start your 2028 application\s*</
      )
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          registrationNumber: REGISTRATION_NUMBER,
          applicationIds: ['app-numberless']
        }),
        'Approved current-year accreditation application has no accreditation number'
      )
    })

    test.each([
      ['missing', undefined],
      ['blank', '  ']
    ])(
      'is skipped when the number is %s',
      async (_label, accreditationReference) => {
        const getSpy = mockManageGets(
          [numberless({ accreditationReference })],
          registrationOnlyExporter
        )

        const { result } = await get(PAGE_URL)

        expect(fetchedApplicationIds(getSpy)).toEqual([])
        expect(result).not.toContain('data-testid="accreditation-number"')
      }
    )

    test('chooses an older Approved current-year application that has a number', async () => {
      const getSpy = mockManageGets([
        makeApp({ id: 'app-older', createdAt: '2026-09-01T00:00:00Z' }),
        numberless()
      ])

      const { result } = await get(PAGE_URL)

      expect(fetchedApplicationIds(getSpy)).toEqual(['app-older'])
      expect(result).toMatch(
        /data-testid="accreditation-number"[^>]*>\s*A27EX0500180001PL\s*</
      )
    })

    test('logs no warning when the current accreditation has a number', async () => {
      const warn = spyOnRequestWarnings(page.server)
      mockManageGets([makeApp()])

      await get(PAGE_URL)

      expect(warn).not.toHaveBeenCalled()
    })
  })

  describe('service problem', () => {
    function expectServiceProblem({ statusCode, result }, url = PAGE_URL) {
      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="service-problem-heading"')
      expect(result).toMatch(
        new RegExp(`href="${url}"[^>]*data-testid="try-again-link"`)
      )
    }

    // RA-697: an outage never passes for "you have no accreditation".
    test('when listing applications fails, even for a registration-only operator', async () => {
      vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
        if (url.startsWith('/api/v1/registrations/')) {
          return registrationOnlyExporter
        }
        throw apiError(statusCodes.internalServerError)
      })

      expectServiceProblem(await get(PAGE_URL))
    })

    // The backend names the organisation only once ReEx says it holds the
    // registration, which nothing else ties to the URL's organisation.
    test('when there is no accreditation and ReEx did not name the organisation', async () => {
      mockManageGets([], {
        ...registrationOnlyExporter,
        organisationName: null
      })

      expectServiceProblem(await get(PAGE_URL))
    })

    test('when listing applications fails', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(
        apiError(statusCodes.internalServerError)
      )

      expectServiceProblem(await get(PAGE_URL))
    })

    test('when fetching the chosen application fails', async () => {
      const apps = [makeApp()]
      vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
        if (url.endsWith('/app-current')) {
          throw apiError(502)
        }
        return apps
      })

      expectServiceProblem(await get(PAGE_URL))
    })

    test('keeps the Welsh path in the try-again link', async () => {
      mockManageGets([])

      expectServiceProblem(await get(WELSH_PAGE_URL), WELSH_PAGE_URL)
    })

    test('when the registration-status call fails', async () => {
      mockManageGets([makeApp()], apiError(statusCodes.internalServerError))

      expectServiceProblem(await get(PAGE_URL))
    })

    // Without ReEx's id for the organisation there is nothing to look the
    // accreditation up by.
    test('when the registration status has no ReEx organisation id', async () => {
      const getSpy = mockManageGets([makeApp()], {
        ...approvedRegistration,
        reExOrganisationId: null
      })

      expectServiceProblem(await get(PAGE_URL))
      expect(getSpy).not.toHaveBeenCalledWith(
        expect.stringMatching(/^\/api\/v1\/accreditation-applications\//)
      )
    })
  })

  // RA-885: Re/Ex only links here for an Approved registration, so another
  // status is a page that doesn't exist, not a service problem.
  describe.each([
    ['an accredited operator', approvedRegistration],
    ['a registration-only operator', registrationOnlyExporter]
  ])('for %s', (_operator, registration) => {
    test.each(['Created', 'Rejected', 'Cancelled'])(
      'is a 404, without looking the accreditation up, when the registration is %s',
      async (status) => {
        const getSpy = mockManageGets([makeApp()], { ...registration, status })

        const { statusCode } = await get(PAGE_URL)

        expect(statusCode).toBe(statusCodes.notFound)
        expect(getSpy).not.toHaveBeenCalledWith(
          expect.stringMatching(/^\/api\/v1\/accreditation-applications\//)
        )
      }
    )
  })

  // The backend answers 404 for a number no current registration has, and for
  // an organisation number that isn't the holder's.
  test('is a 404 when the registration has no record for the organisation', async () => {
    const getSpy = mockManageGets([makeApp()], apiError(statusCodes.notFound))

    const { statusCode } = await get(PAGE_URL)

    expect(statusCode).toBe(statusCodes.notFound)
    expect(getSpy).not.toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/v1\/accreditation-applications\//)
    )
  })

  test("looks the accreditation up by ReEx's id for the organisation, not the URL's number", async () => {
    const getSpy = mockManageGets([makeApp()])

    await get(PAGE_URL)

    expect(getSpy).toHaveBeenCalledWith(LIST_URL)
    expect(getSpy).not.toHaveBeenCalledWith(
      `/api/v1/accreditation-applications/${ORG_ID}`
    )
  })

  test('asks for the status of the registration in the URL, naming its organisation', async () => {
    const getSpy = mockManageGets([makeApp()])

    await get(PAGE_URL)

    expect(getSpy).toHaveBeenCalledWith(REGISTRATION_STATUS_URL)
  })

  // RA-697: an Approved registration with no Approved current-year
  // accreditation, whether never applied for, not yet granted or granted only
  // in an earlier year.
  describe('registration only', () => {
    test.each([
      ['no application at all', []],
      [
        'an application not yet granted and one from last year',
        [
          makeApp({ id: 'app-started', applicationStatus: 'Started' }),
          makeApp({ id: 'app-last-year', year: CURRENT_YEAR - 1 })
        ]
      ]
    ])('loads the dashboard with %s', async (_label, apps) => {
      mockManageGets(apps, registrationOnlyExporter)

      const { statusCode, result } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        /data-testid="page-heading"[^>]*>\s*Manage your registration and accreditation\s*</
      )
    })

    // RA-927: Approved last year only is the registration's view, not a
    // granted accreditation with no number.
    test('shows the registration rows when Approved only last year', async () => {
      const getSpy = mockManageGets(
        [makeApp({ id: 'app-last-year', year: CURRENT_YEAR - 1 })],
        registrationOnlyExporter
      )

      const { result } = await get(PAGE_URL)

      expect(fetchedApplicationIds(getSpy)).toEqual([])
      expect(result).toMatch(
        /data-testid="registration-status-tag"[^>]*>\s*Granted\s*</
      )
      expect(result).toMatch(
        /data-testid="registration-number"[^>]*>\s*R27EX0500180001PL\s*</
      )
      expect(result).not.toContain('data-testid="application-status"')
      expect(result).not.toContain('data-testid="accreditation-number"')
      expect(result).not.toContain('data-testid="expiry-date"')
      expect(result).toContain('data-testid="apply-banner-link"')
    })

    describe('for an exporter', () => {
      let result
      let getSpy

      beforeEach(async () => {
        getSpy = mockManageGets([], registrationOnlyExporter)
        const response = await get(PAGE_URL)
        expect(response.statusCode).toBe(statusCodes.ok)
        result = response.result
      })

      test('captions the page with the organisation, the current year and the material', () => {
        expect(result).toMatch(
          /data-testid="page-caption"[^>]*>\s*Reg Only Exports Ltd \(2027, Plastic\)\s*</
        )
      })

      test("shows the registration's status as a green Granted tag", () => {
        expect(result).toMatch(
          /<p[^>]*>\s*Registration status:\s*<\/p>\s*<div class="govuk-body" data-testid="registration-status">/
        )
        expect(result).toMatch(
          /class="govuk-tag govuk-tag--green"[^>]*data-testid="registration-status-tag"[^>]*>\s*Granted\s*</
        )
        expect(result).not.toContain('data-testid="application-status"')
      })

      test('shows the registration number', () => {
        expect(result).toMatch(
          /data-testid="registration-number"[^>]*>\s*R27EX0500180001PL\s*</
        )
      })

      test('shows no accreditation number or expiry date', () => {
        expect(result).not.toContain('data-testid="accreditation-number"')
        expect(result).not.toContain('data-testid="expiry-date"')
      })

      test('hides the Manage accreditation card and runs the overseas-sites card the full width', () => {
        expect(result).not.toContain(
          'data-testid="task-card-manage-accreditation"'
        )
        expect(result).toMatch(
          /<div class="govuk-grid-column-full app-task-card__column">\s*<div class="app-task-card" data-testid="task-card-manage-overseas-sites">/
        )
        expect(result).toMatch(
          new RegExp(
            `href="${PAGE_URL}/overseas-sites"[^>]*data-testid="manage-overseas-sites-link"`
          )
        )
      })

      test('shows no location', () => {
        expect(result).not.toContain('data-testid="site-address"')
      })

      // RA-697 task 011: there is no accreditation to read them by.
      test("reads the registration's change requests by organisation, registration and material", () => {
        expect(
          getSpy.mock.calls
            .map(([url]) => url)
            .filter((url) => url.startsWith('/api/v1/accreditation-changes/'))
        ).toEqual([
          `/api/v1/accreditation-changes/${REEX_ORG_ID}/registrations/${REGISTRATION_ID}/${MATERIAL}`
        ])
      })

      test('shows the change requests empty state, linking to the list', () => {
        expect(result).toContain('data-testid="change-requests-section"')
        expect(result).toMatch(
          new RegExp(
            `data-testid="no-active-change-requests"[^]*href="${PAGE_URL}/change-requests"[^>]*data-testid="view-change-requests-link"`
          )
        )
      })
    })

    // RA-875 story 19: a registration-only operator is never charged, so
    // sees no row to pay, only queries.
    test('lists the registration’s queried ORS updates, with no row to pay', async () => {
      const ors = (itemId, status) => ({
        siteId: 1,
        orsId: '001',
        siteName: 'Porto Plasticos Lda',
        itemId,
        changeType: 'update-overseas-site',
        status,
        validFrom: null,
        withdrawnAt: null
      })
      const submitted = (requestId, item) => ({
        requestId,
        changeType: 'update-overseas-site',
        status: 'Submitted',
        createdAt: '2027-03-01T09:00:00Z',
        updatedAt: '2027-03-01T09:00:00Z',
        submittedAt: '2027-03-01T09:00:00Z',
        submittedBy: null,
        sites: [item],
        tonnageBandUpgrade: null
      })
      mockManageGets([], registrationOnlyExporter, {
        ...noChangeRequests,
        applicationId: null,
        requests: [
          submitted('r2', ors('u2', 'Submitted')),
          submitted('r1', ors('u1', 'Queried'))
        ]
      })

      const { statusCode, result } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(
        [...result.matchAll(/data-testid="change-requests-row-([^"]+)"/g)].map(
          (match) => match[1]
        )
      ).toEqual(['query-u1'])
      expect(result).toMatch(
        /data-testid="change-requests-type-query-u1"[^>]*>\s*Update registered ORS\s*</
      )
    })

    test('leaves the section out, and the rest of the page up, when the change requests cannot be read', async () => {
      mockManageGets(
        [],
        registrationOnlyExporter,
        apiError(statusCodes.internalServerError)
      )

      const { statusCode, result } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).not.toContain('data-testid="change-requests-section"')
      expect(result).toContain('data-testid="registration-number"')
      expect(result).toContain('data-testid="manage-overseas-sites-link"')
    })

    // The URL's material must be the registration's, as it must be the
    // accreditation's for an accredited operator.
    test('shows the service-problem page for another material', async () => {
      mockManageGets([], registrationOnlyReprocessor)

      const { statusCode, result } = await get(PAGE_URL)

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="service-problem-heading"')
    })

    test('shows a reprocessor their location, a glass caption and no cards', async () => {
      mockManageGets([], registrationOnlyReprocessor)

      const { statusCode, result } = await get(
        `/manage/${ORG_ID}/${REGISTRATION_NUMBER}/glass`
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        /data-testid="page-caption"[^>]*>\s*Reg Only Exports Ltd \(2027, Glass - Remelt\)\s*</
      )
      expect(result).toMatch(
        /data-testid="site-address"[^>]*>\s*Unit 9, Furnace Lane, Doncaster, DN4 5HT\s*</
      )
      expect(result).not.toContain('app-task-card')
    })

    test('takes the caption year from the clock', async () => {
      vi.setSystemTime(new Date(`${CURRENT_YEAR + 1}-01-01T00:00:00Z`))
      mockManageGets([], registrationOnlyExporter)

      const { result } = await get(PAGE_URL)

      expect(result).toMatch(
        /data-testid="page-caption"[^>]*>\s*Reg Only Exports Ltd \(2028, Plastic\)\s*</
      )
    })
  })

  // Re/Ex links with its organisation read model's material: lowercase, and
  // glass_re_melt or glass_other for glass. Older links carry ours (Plastic,
  // Glass).
  describe("the URL's material", () => {
    const urlFor = (material) =>
      `/manage/${ORG_ID}/${REGISTRATION_NUMBER}/${material}`

    const glassApp = (glassRecyclingProcess) =>
      makeApp({
        material: 'glass',
        glassRecyclingProcess: [glassRecyclingProcess],
        wasteProcessingType: 'reprocessor'
      })

    const expectAccreditedView = ({ statusCode, result }) => {
      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        /data-testid="accreditation-number"[^>]*>\s*A27EX0500180001PL\s*</
      )
    }

    const expectServiceProblem = ({ statusCode, result }) => {
      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain('data-testid="service-problem-heading"')
    }

    test.each(['plastic', 'Plastic', 'PLASTIC'])(
      'shows an accredited operator their accreditation for %s',
      async (material) => {
        mockManageGets([makeApp()])

        expectAccreditedView(await get(urlFor(material)))
      }
    )

    test.each([
      ['glass_re_melt', 'glass_re_melt', 'Glass - Remelt'],
      ['Glass_Re_Melt', 'glass_re_melt', 'Glass - Remelt'],
      ['glass_other', 'glass_other', 'Glass - Other'],
      ['glass', 'glass_other', 'Glass - Other'],
      ['Glass', 'glass_re_melt', 'Glass - Remelt']
    ])(
      'shows an accredited %s operator with %s glass their accreditation',
      async (material, glassRecyclingProcess, caption) => {
        mockManageGets([glassApp(glassRecyclingProcess)])

        const response = await get(urlFor(material))

        expectAccreditedView(response)
        expect(response.result).toMatch(
          new RegExp(
            `data-testid="page-caption"[^>]*>\\s*Acme Recycling Ltd \\(2027, ${caption}\\)\\s*<`
          )
        )
      }
    )

    test.each([
      ['glass_other', 'glass_re_melt'],
      ['glass_re_melt', 'glass_other']
    ])(
      'shows the service-problem page for %s when the accreditation is %s glass',
      async (material, glassRecyclingProcess) => {
        mockManageGets([glassApp(glassRecyclingProcess)])

        expectServiceProblem(await get(urlFor(material)))
      }
    )

    test.each(['glass_re_melt', 'GLASS_RE_MELT', 'glass'])(
      'shows a registration-only re-melt glass reprocessor their registration for %s',
      async (material) => {
        mockManageGets([], registrationOnlyReprocessor)

        const { statusCode, result } = await get(urlFor(material))

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toMatch(
          /data-testid="page-caption"[^>]*>\s*Reg Only Exports Ltd \(2027, Glass - Remelt\)\s*</
        )
      }
    )

    test('shows the service-problem page for glass_other when the registration is re-melt glass', async () => {
      mockManageGets([], registrationOnlyReprocessor)

      expectServiceProblem(await get(urlFor('glass_other')))
    })

    test("reads a registration-only operator's change requests by the registration's own material", async () => {
      const getSpy = mockManageGets([], registrationOnlyReprocessor)

      await get(urlFor('glass_re_melt'))

      expect(
        getSpy.mock.calls
          .map(([url]) => url)
          .filter((url) => url.startsWith('/api/v1/accreditation-changes/'))
      ).toEqual([
        `/api/v1/accreditation-changes/${REEX_ORG_ID}/registrations/${REGISTRATION_ID}/Glass`
      ])
    })

    // The route params guard's answer for any other path param it refuses.
    test.each(['glass-re-melt', 'glassremelt', 'tin'])(
      'returns 400 for %s on every manage page, without reading data',
      async (material) => {
        const getSpy = mockManageGets([makeApp()])
        const url = urlFor(material)

        for (const path of [
          url,
          `/cy${url}`,
          `${url}/overseas-sites`,
          `${url}/change-requests`,
          `${url}/change-requests/3f2504e0-4f89-41d3-9a0c-0305e82c3301`
        ]) {
          const { statusCode } = await get(path)
          expect(statusCode, path).toBe(statusCodes.badRequest)
        }
        expect(getSpy).not.toHaveBeenCalled()
      }
    )
  })

  describe('content shared by exporters and reprocessors', () => {
    let result

    beforeEach(async () => {
      mockManageGets([makeApp()])
      const response = await get(PAGE_URL)
      expect(response.statusCode).toBe(statusCodes.ok)
      result = response.result
    })

    test('shows the heading with an "orgName (year, material)" caption', () => {
      expect(result).toMatch(
        /data-testid="page-heading"[^>]*>\s*Manage your registration and accreditation\s*</
      )
      expect(result).toMatch(
        /data-testid="page-caption"[^>]*>\s*Acme Recycling Ltd \(2027, Plastic\)\s*</
      )
    })

    test('shows the application status with the re-accreditation status tag', () => {
      expect(result).toMatch(
        /<p[^>]*>\s*Accreditation status:\s*<\/p>\s*<div class="govuk-body" data-testid="application-status">/
      )
      expect(result).not.toContain('Application status:')
      expect(result).toMatch(
        /class="govuk-tag govuk-tag--green"[^>]*data-testid="application-status-tag"[^>]*>\s*Granted\s*</
      )
    })

    test('shows the accreditation and registration numbers', () => {
      expect(result).toMatch(
        /data-testid="accreditation-number"[^>]*>\s*A27EX0500180001PL\s*</
      )
      expect(result).toMatch(
        /data-testid="registration-number"[^>]*>\s*R27EX0500180001PL\s*</
      )
    })

    test('shows 31 December of the accreditation year as the expiry date', () => {
      expect(result).toMatch(
        /data-testid="expiry-date"[^>]*>\s*31 Dec 2027\s*</
      )
    })

    // RA-497: the link goes on to the page for where the upgrade stands.
    test('links Upgrade tonnage to the tonnage band upgrade', () => {
      expect(result).toMatch(
        new RegExp(
          `<a class="govuk-link" href="${PAGE_URL}/upgrade-tonnage" data-testid="upgrade-tonnage-link">\\s*Upgrade tonnage\\s*</a>`
        )
      )
    })

    test('links back to the Re/Ex material page', () => {
      expect(result).toMatch(
        new RegExp(`href="${MANAGE_REEX_URL}"[^>]*data-testid="back-link"`)
      )
    })
  })

  test('takes the expiry year from the accreditation, not the clock', async () => {
    vi.setSystemTime(new Date(`${CURRENT_YEAR + 1}-01-01T00:00:00Z`))
    mockManageGets([
      makeApp({ year: CURRENT_YEAR + 1, yearlyMetrics: { year: '2028' } })
    ])

    const { result } = await get(PAGE_URL)

    expect(result).toMatch(/data-testid="expiry-date"[^>]*>\s*31 Dec 2028\s*</)
  })

  test('shows an exporter no location, and both cards', async () => {
    mockManageGets([makeApp()])

    const { result } = await get(PAGE_URL)

    expect(result).not.toContain('data-testid="site-address"')
    expect(result).toContain('data-testid="task-card-manage-accreditation"')
    expect(result).toMatch(
      new RegExp(
        `href="${PAGE_URL}/overseas-sites"[^>]*data-testid="manage-overseas-sites-link"`
      )
    )
  })

  test('gives the change requests section and the card titles h2 headings, as siblings under the h1', async () => {
    mockManageGets([makeApp()])

    const { result } = await get(PAGE_URL)

    expect(result).toMatch(
      /<h2 class="govuk-heading-m"[^>]*>\s*In-year change applications\s*<\/h2>/
    )
    expect(result).toMatch(
      /<h2 class="govuk-heading-m">\s*Manage accreditation\s*<\/h2>/
    )
    expect(result).toMatch(
      /<h2 class="govuk-heading-m">\s*Manage overseas reprocessing sites\s*<\/h2>/
    )
  })

  test('shows a reprocessor their location, and only the Manage accreditation card', async () => {
    mockManageGets([reprocessorApp()])

    const { result } = await get(PAGE_URL)

    expect(result).toMatch(
      /data-testid="site-address"[^>]*>\s*Unit 5, Bolton, BL4 7AQ\s*</
    )
    expect(result).toContain('data-testid="task-card-manage-accreditation"')
    expect(result).not.toContain(
      'data-testid="task-card-manage-overseas-sites"'
    )
    expect(result).not.toContain('manage-overseas-sites-link')
  })

  // RA-497: a reprocessor can upgrade their tonnage band too.
  test('offers a reprocessor Upgrade tonnage', async () => {
    mockManageGets([reprocessorApp()])

    const { result } = await get(PAGE_URL)

    expect(result).toMatch(
      new RegExp(
        `href="${PAGE_URL}/upgrade-tonnage" data-testid="upgrade-tonnage-link"`
      )
    )
  })

  // RA-497 AC02: only an Approved current-year accreditation is upgraded.
  test('offers no Upgrade tonnage for an accreditation that is not Approved', async () => {
    mockManageGets(
      [makeApp({ applicationStatus: 'Cancelled' })],
      registrationOnlyExporter
    )

    const { statusCode, result } = await get(PAGE_URL)

    expect(statusCode).toBe(statusCodes.ok)
    expect(result).not.toContain('upgrade-tonnage-link')
  })

  test('renders under the Welsh path with Welsh-prefixed links', async () => {
    mockManageGets([makeApp()])

    const { statusCode, result } = await get(WELSH_PAGE_URL)

    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toContain(
      '[Welsh] Manage your registration and accreditation'
    )
    expect(result).toMatch(/data-testid="expiry-date"[^>]*>\s*31 Rhag 2027\s*</)
    expect(result).toMatch(
      new RegExp(`href="${MANAGE_REEX_URL}"[^>]*data-testid="back-link"`)
    )
    expect(result).toMatch(
      new RegExp(
        `href="${WELSH_PAGE_URL}/overseas-sites"[^>]*data-testid="manage-overseas-sites-link"`
      )
    )
  })

  // RA-765: the route to apply for an accreditation year, once RA-741 takes
  // it off the Re/Ex material page.
  describe('apply for accreditation banner', () => {
    const LIVE_STATUSES = [
      'Started',
      'Saved',
      'Submitted',
      'DulyMade',
      'Queried',
      'Updated',
      'AwaitingDecision',
      'Approved'
    ]
    // Saved and Started are drafts the operator hasn't submitted yet.
    const UNSUBMITTED_STATUSES = ['Saved', 'Started']
    const SUBMITTED_STATUSES = LIVE_STATUSES.filter(
      (status) => !UNSUBMITTED_STATUSES.includes(status)
    )
    const applyUrl = (year, material = MATERIAL, prefix = '') =>
      `${prefix}/operator-accreditation/${ORG_ID}/${REGISTRATION_NUMBER}/${material}/${year}`

    const offeredYears = (result) =>
      [
        ...result.matchAll(
          /data-testid="apply-banner-link"[^>]*>\s*Start your (\d{4}) application\s*</g
        )
      ].map(([, year]) => Number(year))

    const continuedYears = (result) =>
      [
        ...result.matchAll(
          /data-testid="apply-banner-link"[^>]*>\s*Continue your (\d{4}) application\s*</g
        )
      ].map(([, year]) => Number(year))

    async function bannerFor(apps, registration = approvedRegistration) {
      mockManageGets(apps, registration)
      const response = await get(PAGE_URL)
      expect(response.statusCode).toBe(statusCodes.ok)
      return response.result
    }

    test('offers next year when this year is Approved and next year has no application', async () => {
      const result = await bannerFor([makeApp()])

      expect(offeredYears(result)).toEqual([CURRENT_YEAR + 1])
    })

    test('shows the Important banner with the year, deadline and a natural-number link', async () => {
      const result = await bannerFor([makeApp()])

      expect(result).toMatch(
        /class="govuk-notification-banner"[^>]*data-testid="apply-banner"/
      )
      expect(result).toMatch(
        /data-testid="apply-banner-title"[^>]*>\s*Important\s*</
      )
      expect(result).toMatch(
        /data-testid="apply-banner-heading"[^>]*>\s*You can now apply for 2028 accreditation\s*</
      )
      expect(result).toMatch(
        /data-testid="apply-banner-body"[^>]*>\s*Apply by 30 September 2027 to be accredited from 1 January 2028\.\s*</
      )
      expect(result).toMatch(
        new RegExp(
          `href="${applyUrl(2028)}"[^>]*data-testid="apply-banner-link"[^>]*>\\s*Start your 2028 application\\s*<`
        )
      )
    })

    // The deadline is the end of 30 September in the UK, which is on BST.
    describe('shows the deadline for next year', () => {
      test.each([
        ['on 1 January', `${CURRENT_YEAR}-01-01T00:00:00Z`],
        [
          'at the end of 30 September UK time',
          `${CURRENT_YEAR}-09-30T22:59:59Z`
        ]
      ])('%s', async (_label, now) => {
        vi.setSystemTime(new Date(now))

        const result = await bannerFor([makeApp()])

        expect(result).toMatch(
          /data-testid="apply-banner-body"[^>]*>\s*Apply by 30 September 2027 to be accredited from 1 January 2028\.\s*</
        )
      })

      test.each([
        [
          'once it is 1 October UK time',
          `${CURRENT_YEAR}-09-30T23:00:00Z`,
          PAGE_URL
        ],
        ['on 31 December', `${CURRENT_YEAR}-12-31T12:00:00Z`, PAGE_URL],
        [
          'on 31 December, in Welsh',
          `${CURRENT_YEAR}-12-31T12:00:00Z`,
          WELSH_PAGE_URL
        ]
      ])('but not %s, though still offering it', async (_label, now, url) => {
        vi.setSystemTime(new Date(now))
        mockManageGets([makeApp()])

        const { result } = await get(url)

        expect(result).toContain('data-testid="apply-banner-link"')
        expect(result).not.toContain('data-testid="apply-banner-body"')
      })
    })

    test('sits under the summary row and above the change requests section', async () => {
      const result = await bannerFor([makeApp()])

      const summary = result.indexOf('data-testid="accreditation-summary"')
      const banner = result.indexOf('data-testid="apply-banner"')
      const section = result.indexOf('data-testid="change-requests-section"')
      expect(summary).toBeGreaterThan(-1)
      expect(banner).toBeGreaterThan(summary)
      expect(section).toBeGreaterThan(banner)
    })

    describe('offers this year', () => {
      test.each([
        ['last year', CURRENT_YEAR - 1],
        ['two or more years ago (lapsed)', CURRENT_YEAR - 2]
      ])(
        'when Approved only %s, without a deadline that has passed',
        async (_label, grantedYear) => {
          const result = await bannerFor(
            [makeApp({ year: grantedYear })],
            registrationOnlyExporter
          )

          expect(offeredYears(result)).toEqual([CURRENT_YEAR])
          expect(result).not.toContain('data-testid="apply-banner-body"')
          expect(result).toMatch(
            new RegExp(
              `href="${applyUrl(2027)}"[^>]*data-testid="apply-banner-link"`
            )
          )
        }
      )

      test('and only this year, when next year has no application either', async () => {
        const result = await bannerFor(
          [makeApp({ year: CURRENT_YEAR - 1 })],
          registrationOnlyExporter
        )

        expect(offeredYears(result)).toEqual([CURRENT_YEAR])
        expect(result.match(/data-testid="apply-banner"/g)).toHaveLength(1)
      })

      test.each(['Withdrawn', 'Rejected'])(
        'again when its only application was %s',
        async (status) => {
          const result = await bannerFor(
            [
              makeApp({ year: CURRENT_YEAR - 1 }),
              makeApp({ id: 'app-gone', applicationStatus: status })
            ],
            registrationOnlyExporter
          )

          expect(offeredYears(result)).toEqual([CURRENT_YEAR])
        }
      )
    })

    test.each(SUBMITTED_STATUSES.filter((status) => status !== 'Approved'))(
      'offers next year when this year has a %s application',
      async (status) => {
        const result = await bannerFor(
          [
            makeApp({ year: CURRENT_YEAR - 1 }),
            makeApp({ id: 'app-this-year', applicationStatus: status })
          ],
          registrationOnlyExporter
        )

        expect(offeredYears(result)).toEqual([CURRENT_YEAR + 1])
      }
    )

    // An Approved application stays Approved when the accreditation is
    // suspended, so a suspended accreditation shows no banner either.
    test.each(SUBMITTED_STATUSES)(
      'is hidden when the year it would offer has a %s application',
      async (status) => {
        const result = await bannerFor([
          makeApp(),
          makeApp({
            id: 'app-next-year',
            year: CURRENT_YEAR + 1,
            applicationStatus: status
          })
        ])

        expect(result).not.toContain('data-testid="apply-banner"')
      }
    )

    describe('lets the operator continue an application not yet submitted', () => {
      test.each(UNSUBMITTED_STATUSES)(
        'for this year, when it is %s',
        async (status) => {
          const result = await bannerFor(
            [
              makeApp({ year: CURRENT_YEAR - 1 }),
              makeApp({ id: 'app-this-year', applicationStatus: status })
            ],
            registrationOnlyExporter
          )

          expect(continuedYears(result)).toEqual([CURRENT_YEAR])
          expect(offeredYears(result)).toEqual([])
          expect(result).toMatch(
            new RegExp(
              `href="${applyUrl(CURRENT_YEAR)}"[^>]*data-testid="apply-banner-link"`
            )
          )
        }
      )

      test.each(UNSUBMITTED_STATUSES)(
        'for next year, when it is %s',
        async (status) => {
          const result = await bannerFor([
            makeApp(),
            makeApp({
              id: 'app-next-year',
              year: CURRENT_YEAR + 1,
              applicationStatus: status
            })
          ])

          expect(continuedYears(result)).toEqual([CURRENT_YEAR + 1])
          expect(result).toMatch(
            /data-testid="apply-banner-heading"[^>]*>\s*You can now apply for 2028 accreditation\s*</
          )
          expect(result).toMatch(
            new RegExp(
              `href="${applyUrl(2028)}"[^>]*data-testid="apply-banner-link"[^>]*>\\s*Continue your 2028 application\\s*<`
            )
          )
        }
      )

      test.each([
        ['a draft and a submitted application', ['Started', 'Submitted']],
        ['a submitted application and a draft', ['Submitted', 'Started']]
      ])(
        'but not when the year has %s, as it has been applied for',
        async (_label, statuses) => {
          const result = await bannerFor([
            makeApp(),
            ...statuses.map((applicationStatus, i) =>
              makeApp({
                id: `app-next-year-${i}`,
                year: CURRENT_YEAR + 1,
                applicationStatus
              })
            )
          ])

          expect(result).not.toContain('data-testid="apply-banner"')
        }
      )

      test.each(['Withdrawn', 'Rejected'])(
        'when it replaced a %s one',
        async (status) => {
          const result = await bannerFor([
            makeApp(),
            makeApp({
              id: 'app-gone',
              year: CURRENT_YEAR + 1,
              applicationStatus: status
            }),
            makeApp({
              id: 'app-next-year',
              year: CURRENT_YEAR + 1,
              applicationStatus: 'Started'
            })
          ])

          expect(continuedYears(result)).toEqual([CURRENT_YEAR + 1])
        }
      )

      // User decision, 30 November 2026.
      test.each(['Started', 'Submitted'])(
        "for this year, even when next year's is %s",
        async (nextYearStatus) => {
          const result = await bannerFor(
            [
              makeApp({ year: CURRENT_YEAR - 1 }),
              makeApp({ id: 'app-this-year', applicationStatus: 'Saved' }),
              makeApp({
                id: 'app-next-year',
                year: CURRENT_YEAR + 1,
                applicationStatus: nextYearStatus
              })
            ],
            registrationOnlyExporter
          )

          expect(continuedYears(result)).toEqual([CURRENT_YEAR])
          expect(result.match(/data-testid="apply-banner"/g)).toHaveLength(1)
        }
      )

      test.each(['glass_re_melt', 'glass_other'])(
        'keeping the %s material segment in the link',
        async (process) => {
          const glass = {
            material: 'glass',
            glassRecyclingProcess: [process],
            wasteProcessingType: 'reprocessor'
          }
          mockManageGets([
            makeApp(glass),
            makeApp({
              ...glass,
              id: 'app-next-year',
              year: CURRENT_YEAR + 1,
              applicationStatus: 'Started'
            })
          ])

          const { result } = await get(
            `/manage/${ORG_ID}/${REGISTRATION_NUMBER}/${process}`
          )

          expect(continuedYears(result)).toEqual([CURRENT_YEAR + 1])
          expect(result).toContain(`href="${applyUrl(2028, process)}"`)
        }
      )

      test('in Welsh, with a Welsh-prefixed link, under the Welsh path', async () => {
        mockManageGets([
          makeApp(),
          makeApp({
            id: 'app-next-year',
            year: CURRENT_YEAR + 1,
            applicationStatus: 'Started'
          })
        ])

        const { result } = await get(WELSH_PAGE_URL)

        expect(result).toMatch(
          new RegExp(
            `href="${applyUrl(2028, MATERIAL, '/cy')}"[^>]*data-testid="apply-banner-link"[^>]*>\\s*\\[Welsh\\] Continue your 2028 application\\s*<`
          )
        )
      })

      test('but not for a registration never granted', async () => {
        const result = await bannerFor(
          [makeApp({ applicationStatus: 'Started' })],
          registrationOnlyExporter
        )

        expect(result).not.toContain('data-testid="apply-banner"')
      })
    })

    test.each(['Withdrawn', 'Rejected'])(
      'offers next year again when its only application was %s',
      async (status) => {
        const result = await bannerFor([
          makeApp(),
          makeApp({
            id: 'app-next-year',
            year: CURRENT_YEAR + 1,
            applicationStatus: status
          })
        ])

        expect(offeredYears(result)).toEqual([CURRENT_YEAR + 1])
      }
    )

    test.each([
      ['no application at all', []],
      [
        'applications never Approved',
        [
          makeApp({ year: CURRENT_YEAR - 1, applicationStatus: 'Rejected' }),
          makeApp({ year: CURRENT_YEAR - 1, applicationStatus: 'Withdrawn' }),
          makeApp({ applicationStatus: 'Submitted' })
        ]
      ],
      [
        "another registration's or material's Approved accreditation",
        [
          makeApp({ year: CURRENT_YEAR - 1, registrationId: 'REG999' }),
          makeApp({ year: CURRENT_YEAR - 1, material: 'wood' })
        ]
      ]
    ])(
      'is hidden when the registration was never granted: %s',
      async (_label, apps) => {
        const result = await bannerFor(apps, registrationOnlyExporter)

        expect(result).not.toContain('data-testid="apply-banner"')
      }
    )

    test("ignores another registration's live application in the offered year", async () => {
      const result = await bannerFor([
        makeApp(),
        makeApp({
          id: 'app-other-registration',
          year: CURRENT_YEAR + 1,
          registrationId: 'REG999',
          applicationStatus: 'Submitted'
        })
      ])

      expect(offeredYears(result)).toEqual([CURRENT_YEAR + 1])
    })

    test('shows a reprocessor the banner', async () => {
      const result = await bannerFor([reprocessorApp()])

      expect(offeredYears(result)).toEqual([CURRENT_YEAR + 1])
    })

    test.each(['glass_re_melt', 'glass_other'])(
      'keeps the %s material segment in the link',
      async (process) => {
        mockManageGets([
          makeApp({
            material: 'glass',
            glassRecyclingProcess: [process],
            wasteProcessingType: 'reprocessor'
          })
        ])

        const { result } = await get(
          `/manage/${ORG_ID}/${REGISTRATION_NUMBER}/${process}`
        )

        expect(result).toMatch(
          new RegExp(
            `href="${applyUrl(2028, process)}"[^>]*data-testid="apply-banner-link"`
          )
        )
      }
    )

    test('offers a registration-only glass reprocessor the year for its own process', async () => {
      mockManageGets(
        [
          makeApp({
            year: CURRENT_YEAR - 1,
            material: 'glass',
            glassRecyclingProcess: ['glass_re_melt'],
            wasteProcessingType: 'reprocessor'
          })
        ],
        registrationOnlyReprocessor
      )

      const { result } = await get(
        `/manage/${ORG_ID}/${REGISTRATION_NUMBER}/glass_re_melt`
      )

      expect(result).toMatch(
        new RegExp(
          `href="${applyUrl(2027, 'glass_re_melt')}"[^>]*data-testid="apply-banner-link"`
        )
      )
    })

    test('is in Welsh, with a Welsh-prefixed link, under the Welsh path', async () => {
      mockManageGets([makeApp()])

      const { result } = await get(WELSH_PAGE_URL)

      expect(result).toMatch(
        /data-testid="apply-banner-title"[^>]*>\s*\[Welsh\] Important\s*</
      )
      expect(result).toMatch(
        /data-testid="apply-banner-heading"[^>]*>\s*\[Welsh\] You can now apply for 2028 accreditation\s*</
      )
      expect(result).toMatch(
        /data-testid="apply-banner-body"[^>]*>\s*\[Welsh\] Apply by 30 September 2027 to be accredited from 1 January 2028\.\s*</
      )
      expect(result).toMatch(
        new RegExp(
          `href="${applyUrl(2028, MATERIAL, '/cy')}"[^>]*data-testid="apply-banner-link"[^>]*>\\s*\\[Welsh\\] Start your 2028 application\\s*<`
        )
      )
    })

    test('takes the year from the clock', async () => {
      vi.setSystemTime(new Date(`${CURRENT_YEAR + 1}-01-01T00:00:00Z`))

      const result = await bannerFor([makeApp({ year: CURRENT_YEAR + 1 })])

      expect(offeredYears(result)).toEqual([CURRENT_YEAR + 2])
    })
  })

  // RA-875: the things the operator must act on: the draft, each submission
  // still to pay for, and each queried ORS.
  describe('In-year change applications section', () => {
    const LIST_PAGE_URL = `${PAGE_URL}/change-requests`
    const DRAFT_URL = `${PAGE_URL}/change-application`
    const CHARGE = {
      chargeableSites: 2,
      chargePerSitePence: 32800,
      totalPence: 65600
    }

    const accreditationSite = (siteId, siteName, addressLine1, country) => ({
      siteId,
      orsId: String(siteId).padStart(3, '0'),
      accreditationStatus: 'Approved',
      pendingRequestId: null,
      pendingRequestStatus: null,
      lockedFields: [],
      site: { siteId, siteName, addressLine1, country }
    })

    const SITES = [
      accreditationSite(1, 'Bharat Recycling', '1 Industrial Road', 'India'),
      accreditationSite(2, 'Paris Paper', '2 Rue du Port', 'France')
    ]

    const item = (itemId, changeType, status, siteId = 1) => ({
      siteId,
      orsId: String(siteId).padStart(3, '0'),
      siteName: SITES[siteId - 1].site.siteName,
      itemId,
      changeType,
      // RA-659: an accredited operator updates approved ORSs only.
      selected: changeType === 'update-overseas-site',
      status,
      validFrom: null,
      withdrawnAt: null
    })

    const tonnageItem = (itemId, status) => ({
      itemId,
      changeType: 'upgrade-tonnage-band',
      status,
      validFrom: null,
      withdrawnAt: null,
      requestedBand: 'UpTo10000'
    })

    const submitted = (
      requestId,
      submittedAt,
      { sites = [], tonnage = null, charge = CHARGE } = {}
    ) => ({
      requestId,
      status: 'Submitted',
      createdAt: submittedAt,
      updatedAt: submittedAt,
      submittedAt,
      submittedBy: null,
      submissionReference: `SUB-${requestId}`,
      sites,
      tonnageBandUpgrade: tonnage,
      charge
    })

    const draft = (sites, charge = CHARGE) => ({
      requestId: 'r-draft',
      status: 'InProgress',
      createdAt: '2027-05-01T09:00:00Z',
      updatedAt: '2027-05-02T09:00:00Z',
      submittedAt: null,
      submittedBy: null,
      submissionReference: null,
      sites,
      tonnageBandUpgrade: null,
      charge
    })

    const viewWith = (requests) => ({
      ...noChangeRequests,
      sites: SITES,
      requests
    })
    const unpaid = (...requestIds) =>
      requestIds.map((requestId) => ({ requestId, state: 'Outstanding' }))

    async function getSection(
      changes,
      { url = PAGE_URL, apps, statuses = [] } = {}
    ) {
      mockManageGets(apps ?? [makeApp()], undefined, changes, statuses)
      const response = await get(url)
      expect(response.statusCode).toBe(statusCodes.ok)
      return response.result
    }

    const rowKeys = (html) =>
      [...html.matchAll(/data-testid="change-requests-row-([^"]+)"/g)].map(
        (match) => match[1]
      )

    function rowOf(html, key) {
      const marker = `data-testid="change-requests-row-${key}"`
      const start = html.indexOf(marker)
      expect(start).toBeGreaterThan(-1)
      return html.slice(start, html.indexOf('</tr>', start))
    }

    const cell = (row, name, key) =>
      new RegExp(
        `data-testid="change-requests-${name}-${key}"[^>]*>([^]*?)</td>`
      )
        .exec(row)?.[1]
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    test('sits between the summary row and the cards', async () => {
      const result = await getSection(noChangeRequests)

      const summary = result.indexOf('data-testid="accreditation-summary"')
      const section = result.indexOf('data-testid="change-requests-section"')
      const cards = result.indexOf(
        'data-testid="task-card-manage-accreditation"'
      )
      expect(summary).toBeGreaterThan(-1)
      expect(section).toBeGreaterThan(summary)
      expect(cards).toBeGreaterThan(section)
    })

    test('reads the change requests of the current accreditation', async () => {
      const getSpy = mockManageGets([makeApp()])

      await get(PAGE_URL)

      expect(getSpy).toHaveBeenCalledWith(
        `/api/v1/accreditation-changes/${REEX_ORG_ID}/app-current`
      )
    })

    test('shows an Application, Type, Charge, Status and Action table', async () => {
      const result = await getSection(
        viewWith([draft([item('d1', 'add-overseas-site', 'InProgress')])])
      )

      expect(result).toMatch(
        /data-testid="change-requests-table"[\s\S]*?<th[^>]*>\s*Application\s*<\/th>\s*<th[^>]*>\s*Type\s*<\/th>\s*<th[^>]*>\s*Charge\s*<\/th>\s*<th[^>]*>\s*Status\s*<\/th>\s*<th[^>]*>\s*Action\s*<\/th>/
      )
    })

    describe('the draft', () => {
      test('shows as Not submitted, with its total, a grey Draft tag and Continue to the draft submission page', async () => {
        const result = await getSection(
          viewWith([draft([item('d1', 'add-overseas-site', 'InProgress')])])
        )

        const row = rowOf(result, 'draft')
        expect(cell(row, 'application', 'draft')).toBe('Not submitted')
        expect(cell(row, 'type', 'draft')).toBe('Overseas reprocessing sites')
        expect(cell(row, 'charge', 'draft')).toBe('£656.00')
        expect(row).toMatch(
          /class="govuk-tag govuk-tag--grey"[^>]*data-testid="change-requests-status-draft"[^>]*>\s*Draft\s*</
        )
        expect(row).toMatch(
          new RegExp(
            `href="${DRAFT_URL}"[^>]*data-testid="change-requests-action-draft"[^>]*>\\s*Continue<`
          )
        )
      })

      // RA-497: a tonnage band upgrade draft is a draft of its own, beside
      // the ORS one, resumed on its review page.
      test('a tonnage band upgrade draft has its own row, Continue to its review', async () => {
        const tonnageDraft = {
          ...draft([]),
          requestId: 'r-tonnage-draft',
          tonnageBandUpgrade: tonnageItem('t1', 'InProgress'),
          charge: {
            chargeableSites: 0,
            chargePerSitePence: 0,
            totalPence: 173800
          }
        }
        const result = await getSection(
          viewWith([
            draft([item('d1', 'add-overseas-site', 'InProgress')]),
            tonnageDraft
          ])
        )

        expect(rowKeys(result)).toEqual(['draft', 'tonnage-draft'])
        const row = rowOf(result, 'tonnage-draft')
        expect(cell(row, 'application', 'tonnage-draft')).toBe('Not submitted')
        expect(cell(row, 'type', 'tonnage-draft')).toBe('Upgrade tonnage')
        expect(cell(row, 'charge', 'tonnage-draft')).toBe('£1,738.00')
        expect(cell(row, 'status', 'tonnage-draft')).toBe('Draft')
        expect(row).toMatch(
          new RegExp(
            `href="${PAGE_URL}/upgrade-tonnage/review"[^>]*data-testid="change-requests-action-tonnage-draft"[^>]*>\\s*Continue<`
          )
        )
      })

      test('shows "-" for a draft with no charge', async () => {
        const result = await getSection(
          viewWith([
            draft([item('d1', 'update-overseas-site', 'InProgress')], {
              chargeableSites: 0,
              chargePerSitePence: 32800,
              totalPence: 0
            })
          ])
        )

        expect(cell(rowOf(result, 'draft'), 'charge', 'draft')).toBe('-')
      })

      test('has no row when there is no draft', async () => {
        const result = await getSection(
          viewWith([
            submitted('r1', '2027-03-01T09:00:00Z', {
              sites: [item('a1', 'add-overseas-site', 'Submitted')]
            })
          ]),
          { statuses: unpaid('r1') }
        )

        expect(rowKeys(result)).toEqual(['submission-r1'])
      })
    })

    describe('a submission', () => {
      const ONE_SUBMISSION = viewWith([
        submitted('r1', '2027-03-01T09:00:00Z', {
          sites: [
            item('a1', 'add-overseas-site', 'Submitted', 1),
            item('a2', 'add-overseas-site', 'Submitted', 2)
          ]
        })
      ])

      test.each(['Outstanding', 'InProgress', 'Unknown'])(
        'still to pay for (%s) shows one row with its reference, total, a blue Submitted tag and View and pay',
        async (state) => {
          const result = await getSection(ONE_SUBMISSION, {
            statuses: [{ requestId: 'r1', state }]
          })

          expect(rowKeys(result)).toEqual(['submission-r1'])
          const row = rowOf(result, 'submission-r1')
          expect(row).toMatch(
            /data-testid="change-requests-application-submission-r1"[^>]*>\s*<strong[^>]*>\s*SUB-r1\s*<\/strong>/
          )
          expect(cell(row, 'type', 'submission-r1')).toBe(
            'Overseas reprocessing sites'
          )
          expect(cell(row, 'charge', 'submission-r1')).toBe('£656.00')
          expect(row).toMatch(
            /class="govuk-tag govuk-tag--blue"[^>]*data-testid="change-requests-status-submission-r1"[^>]*>\s*Submitted\s*</
          )
          expect(row).toMatch(
            new RegExp(
              `href="${PAGE_URL}/change-applications/r1\\?from=manage"[^>]*data-testid="change-requests-action-submission-r1"[^>]*>\\s*View and pay<span class="govuk-visually-hidden"> SUB-r1</span>`
            )
          )
        }
      )

      test.each(['Paid', 'NotCharged', 'PayingByBankTransfer'])(
        'paid (%s) has no row',
        async (state) => {
          const result = await getSection(ONE_SUBMISSION, {
            statuses: [{ requestId: 'r1', state }]
          })

          expect(rowKeys(result)).toEqual([])
          expect(result).toContain('data-testid="no-active-change-requests"')
        }
      )

      test('of a tonnage band upgrade shows its own type', async () => {
        const result = await getSection(
          viewWith([
            submitted('r1', '2027-03-01T09:00:00Z', {
              tonnage: tonnageItem('t1', 'Submitted'),
              charge: {
                chargeableSites: 0,
                chargePerSitePence: 0,
                totalPence: 120000
              }
            })
          ]),
          { statuses: unpaid('r1') }
        )

        const row = rowOf(result, 'submission-r1')
        expect(cell(row, 'type', 'submission-r1')).toBe('Upgrade tonnage')
        expect(cell(row, 'charge', 'submission-r1')).toBe('£1,200.00')
      })

      // RA-497: a reprocessor pays for a tonnage band upgrade too.
      test('of a reprocessor’s tonnage band upgrade offers View and pay', async () => {
        const result = await getSection(
          {
            ...viewWith([
              submitted('r1', '2027-03-01T09:00:00Z', {
                tonnage: tonnageItem('t1', 'Submitted'),
                charge: {
                  chargeableSites: 0,
                  chargePerSitePence: 0,
                  totalPence: 173800
                }
              })
            ]),
            sites: []
          },
          { apps: [reprocessorApp()], statuses: unpaid('r1') }
        )

        const row = rowOf(result, 'submission-r1')
        expect(cell(row, 'type', 'submission-r1')).toBe('Upgrade tonnage')
        expect(cell(row, 'charge', 'submission-r1')).toBe('£1,738.00')
        expect(row).toMatch(
          new RegExp(
            `href="${PAGE_URL}/change-applications/r1\\?from=manage"[^>]*data-testid="change-requests-action-submission-r1"[^>]*>\\s*View and pay<`
          )
        )
      })
    })

    describe('a queried ORS', () => {
      const QUERIED = (charge) =>
        viewWith([
          submitted('r1', '2027-03-01T09:00:00Z', {
            sites: [
              {
                ...item('q1', 'add-overseas-site', 'Queried', 2),
                chargePence: 32800
              },
              item('a1', 'add-overseas-site', 'Submitted', 1)
            ],
            charge
          })
        ])

      test.each(['Paid', 'Outstanding'])(
        'shows its own row with its name, ID, address, type, charge, a yellow Queried tag and View to its query (submission %s)',
        async (state) => {
          const result = await getSection(QUERIED(CHARGE), {
            statuses: [{ requestId: 'r1', state }]
          })

          const row = rowOf(result, 'query-q1')
          expect(cell(row, 'application', 'query-q1')).toBe(
            'Paris Paper (002) 2 Rue du Port, France'
          )
          expect(cell(row, 'type', 'query-q1')).toBe(
            'Add registered ORS to accreditation'
          )
          expect(cell(row, 'charge', 'query-q1')).toBe('£328.00')
          expect(row).toMatch(
            /class="govuk-tag govuk-tag--yellow"[^>]*data-testid="change-requests-status-query-q1"[^>]*>\s*Queried\s*</
          )
          expect(row).toMatch(
            new RegExp(
              `href="${LIST_PAGE_URL}/q1"[^>]*data-testid="change-requests-action-query-q1"[^>]*>\\s*View<span class="govuk-visually-hidden"> Add registered ORS to accreditation for Paris Paper</span>`
            )
          )
          expect(rowKeys(result)).not.toContain('query-a1')
        }
      )

      test('of an unpaid submission shows beside its submission row', async () => {
        const result = await getSection(QUERIED(CHARGE), {
          statuses: unpaid('r1')
        })

        expect(rowKeys(result)).toEqual(['submission-r1', 'query-q1'])
      })

      test('shows "-" when its change has no charge', async () => {
        const result = await getSection(
          viewWith([
            submitted('r1', '2027-03-01T09:00:00Z', {
              sites: [
                {
                  ...item('q1', 'update-overseas-site', 'Queried'),
                  chargePence: 0
                }
              ]
            })
          ])
        )

        expect(cell(rowOf(result, 'query-q1'), 'charge', 'query-q1')).toBe('-')
      })
    })

    test('orders the draft, then unpaid submissions newest first, then queried ORSs', async () => {
      const result = await getSection(
        viewWith([
          submitted('r1', '2027-03-01T09:00:00Z', {
            sites: [item('q1', 'update-overseas-site', 'Queried')]
          }),
          submitted('r3', '2027-04-01T09:00:00Z', {
            sites: [item('a3', 'add-overseas-site', 'Submitted')]
          }),
          draft([item('d1', 'add-overseas-site', 'InProgress', 2)]),
          submitted('r2', '2027-03-15T09:00:00Z', {
            sites: [item('a2', 'add-overseas-site', 'Submitted', 2)]
          })
        ]),
        { statuses: unpaid('r1', 'r2', 'r3') }
      )

      expect(rowKeys(result)).toEqual([
        'draft',
        'submission-r3',
        'submission-r2',
        'submission-r1',
        'query-q1'
      ])
    })

    test('always links to all in-year change applications below the table', async () => {
      const result = await getSection(
        viewWith([draft([item('d1', 'add-overseas-site', 'InProgress')])])
      )

      expect(result).not.toContain('data-testid="no-active-change-requests"')
      expect(result).toMatch(
        new RegExp(
          `data-testid="change-requests-table"[^]*<a href="${LIST_PAGE_URL}" class="govuk-link" data-testid="view-change-requests-link">View all in-year change applications</a>`
        )
      )
    })

    test('keeps the Welsh path in its links', async () => {
      const result = await getSection(
        viewWith([
          draft([item('d1', 'add-overseas-site', 'InProgress')]),
          submitted('r1', '2027-03-01T09:00:00Z', {
            sites: [item('q1', 'add-overseas-site', 'Queried')]
          })
        ]),
        { url: WELSH_PAGE_URL, statuses: unpaid('r1') }
      )

      expect(result).toContain('[Welsh] In-year change applications')
      expect(rowOf(result, 'draft')).toContain(`href="/cy${DRAFT_URL}"`)
      expect(rowOf(result, 'submission-r1')).toContain(
        `href="/cy${PAGE_URL}/change-applications/r1?from=manage"`
      )
      expect(rowOf(result, 'query-q1')).toContain(
        `href="/cy${LIST_PAGE_URL}/q1"`
      )
      expect(result).toContain(
        `href="/cy${LIST_PAGE_URL}" class="govuk-link" data-testid="view-change-requests-link"`
      )
    })

    describe('empty state', () => {
      function expectEmptyState(result, listUrl = LIST_PAGE_URL) {
        expect(result).not.toContain('data-testid="change-requests-table"')
        expect(result).toMatch(
          /data-testid="no-active-change-requests"[^>]*>\s*You currently have no applications that are ready to submit and none that have been queried\.\s*</
        )
        expect(result).toContain(
          `<a href="${listUrl}" class="govuk-link" data-testid="view-change-requests-link">View all in-year change applications</a>`
        )
      }

      test('with no change requests', async () => {
        expectEmptyState(await getSection(noChangeRequests))
      })

      test('in Welsh', async () => {
        const result = await getSection(noChangeRequests, {
          url: WELSH_PAGE_URL
        })

        expect(result).toMatch(
          /data-testid="no-active-change-requests"[^>]*>\s*\[Welsh\] You currently have no applications that are ready to submit and none that have been queried\.\s*</
        )
      })

      test('with only paid submissions and no queries', async () => {
        expectEmptyState(
          await getSection(
            viewWith([
              submitted('r1', '2027-03-01T09:00:00Z', {
                sites: [
                  item('a1', 'add-overseas-site', 'Approved'),
                  item('u1', 'update-overseas-site', 'DulyMade')
                ],
                tonnage: tonnageItem('t1', 'Withdrawn')
              })
            ]),
            { statuses: [{ requestId: 'r1', state: 'Paid' }] }
          )
        )
      })

      test("ignores a previous year's accreditation's requests", async () => {
        const result = await getSection(
          (applicationId) =>
            applicationId === 'app-last-year'
              ? viewWith([
                  draft([item('d1', 'add-overseas-site', 'InProgress')])
                ])
              : noChangeRequests,
          {
            apps: [
              makeApp({ id: 'app-last-year', year: CURRENT_YEAR - 1 }),
              makeApp()
            ]
          }
        )

        expectEmptyState(result)
      })
    })

    // RA-492's overseas-sites page precedent: an outage leaves the rest of
    // the page working.
    test.each([
      ['change requests', apiError(statusCodes.internalServerError), []],
      [
        'payment statuses',
        viewWith([draft([item('d1', 'add-overseas-site', 'InProgress')])]),
        apiError(statusCodes.internalServerError)
      ]
    ])(
      'leaves the section out, and the rest of the page up, when the %s cannot be read',
      async (_label, changes, statuses) => {
        const result = await getSection(changes, { statuses })

        expect(result).not.toContain('data-testid="change-requests-section"')
        expect(result).toContain('data-testid="accreditation-summary"')
        expect(result).toContain('data-testid="task-card-manage-accreditation"')
      }
    )
  })

  describe('with the frontend stub API', () => {
    beforeEach(() => {
      vi.useRealTimers()
      vi.spyOn(apiClient, 'get').mockImplementation((url) =>
        url.startsWith('/api/v1/accreditation-changes/')
          ? persistentGet(url)
          : stubApiClient.get(url)
      )
      operatorCanAccessOrganisation.mockResolvedValue(true)
    })

    test("summarises the seeded exporter's active change requests", async () => {
      const { result } = await get(stubExporterUrl())

      const statuses = [
        ...result.matchAll(
          /data-testid="change-requests-status-(draft|submission|query)[^"]*"[^>]*>\s*([^<]+?)\s*</g
        )
      ].map(([, kind, status]) => [kind, status])
      // The stub records no payments, so its submissions owe nothing.
      expect(statuses).toEqual([
        ['draft', 'Draft'],
        ['query', 'Queried']
      ])
    })

    test('shows the empty state for the stub org with no change requests', async () => {
      const { result } = await get(
        stubManageUrl(
          NO_CHANGE_REQUESTS_ORG,
          exporterRegistrationNumber(
            currentYear(),
            NO_CHANGE_REQUESTS_ORG.orgId
          )
        )
      )

      expect(result).toContain('data-testid="no-active-change-requests"')
    })

    test('shows the stub exporter', async () => {
      const { statusCode, result } = await get(stubExporterUrl())

      expect(statusCode).toBe(statusCodes.ok)
      // RA-698 AC09: the stub exporter has a Queried item,
      // which stops only that ORS being changed, so the link still shows.
      expect(result).toContain('data-testid="manage-overseas-sites-link"')
      expect(result).toMatch(
        new RegExp(
          `data-testid="accreditation-number"[^>]*>\\s*A${yearSuffix(currentYear())}EX0500180001PL\\s*<`
        )
      )
      expect(result).toMatch(
        new RegExp(
          `data-testid="expiry-date"[^>]*>\\s*31 Dec ${currentYear()}\\s*<`
        )
      )
    })

    test('rolls the stub accreditation over to the new year without a reload', async () => {
      const accreditationNumber = (suffix) =>
        new RegExp(
          `data-testid="accreditation-number"[^>]*>\\s*A${suffix}EX0500180001PL\\s*<`
        )
      vi.useFakeTimers({ toFake: ['Date'] })

      vi.setSystemTime(new Date(`${CURRENT_YEAR}-12-31T23:59:59.999Z`))
      const before = await get(stubExporterUrl(CURRENT_YEAR))
      vi.setSystemTime(new Date(`${CURRENT_YEAR + 1}-01-01T00:00:00Z`))
      const after = await get(stubExporterUrl(CURRENT_YEAR + 1))

      expect(before.result).toMatch(
        accreditationNumber(yearSuffix(CURRENT_YEAR))
      )
      expect(after.statusCode).toBe(statusCodes.ok)
      expect(after.result).toMatch(
        accreditationNumber(yearSuffix(CURRENT_YEAR + 1))
      )
    })

    test('shows the stub reprocessor with its location', async () => {
      const { statusCode, result } = await get(
        stubManageUrl(
          MANAGE_EXPORTER_ORG,
          reprocessorRegistrationNumber(currentYear()),
          'Glass'
        )
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        new RegExp(
          `data-testid="page-caption"[^>]*>\\s*Manage Accreditation Test Ltd \\(${currentYear()}, Glass - Remelt\\)\\s*<`
        )
      )
      expect(result).toMatch(
        /data-testid="site-address"[^>]*>\s*Unit 18, Furnace Lane, Doncaster, DN4 5HT\s*</
      )
      expect(result).toMatch(
        new RegExp(
          `data-testid="registration-number"[^>]*>\\s*R${yearSuffix(currentYear())}ER0500180002GR\\s*<`
        )
      )
    })

    // RA-697: org 50021 has an Approved registration and no accreditation.
    test('shows the stub registration-only exporter', async () => {
      const { statusCode, result } = await get(
        stubManageUrl(
          REGISTRATION_ONLY_ORG,
          exporterRegistrationNumber(currentYear(), REGISTRATION_ONLY_ORG.orgId)
        )
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        new RegExp(
          `data-testid="page-caption"[^>]*>\\s*Registration Only Exports Ltd \\(${currentYear()}, Plastic\\)\\s*<`
        )
      )
      expect(result).toMatch(
        /data-testid="registration-status-tag"[^>]*>\s*Granted\s*</
      )
      expect(result).toMatch(
        new RegExp(
          `data-testid="registration-number"[^>]*>\\s*R${yearSuffix(currentYear())}EX0500210001PL\\s*<`
        )
      )
      expect(result).not.toContain('data-testid="accreditation-number"')
      expect(result).toContain('data-testid="manage-overseas-sites-link"')
      const statuses = [
        ...result.matchAll(
          /data-testid="change-requests-status-(draft|submission|query)[^"]*"[^>]*>\s*([^<]+?)\s*</g
        )
      ].map(([, kind, status]) => [kind, status])
      expect(statuses).toEqual([['query', 'Queried']])
    })

    // RA-765: 50018 is Approved for this year only; 50021 was never granted.
    test.each([
      ['exporter', MANAGE_EXPORTER_ORG, exporterRegistrationNumber, 'Plastic'],
      [
        'glass reprocessor',
        MANAGE_EXPORTER_ORG,
        reprocessorRegistrationNumber,
        'glass_re_melt'
      ]
    ])(
      "offers the stub %s next year's accreditation",
      async (_label, org, registrationNumber, material) => {
        const nextYear = currentYear() + 1
        const number = registrationNumber(currentYear())

        const { result } = await get(stubManageUrl(org, number, material))

        expect(result).toMatch(
          new RegExp(
            `href="/operator-accreditation/${org.orgId}/${number}/${material}/${nextYear}"[^>]*data-testid="apply-banner-link"[^>]*>\\s*Start your ${nextYear} application\\s*<`
          )
        )
      }
    )

    test('offers the stub registration-only exporter no accreditation', async () => {
      const { statusCode, result } = await get(
        stubManageUrl(
          REGISTRATION_ONLY_ORG,
          exporterRegistrationNumber(currentYear(), REGISTRATION_ONLY_ORG.orgId)
        )
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).not.toContain('data-testid="apply-banner"')
    })

    // RA-765: one stub org for each case of the banner.
    test.each([
      ['apply for current year', REAPPLY_CURRENT_YEAR_ORG, 0],
      ['refused next year', REFUSED_NEXT_YEAR_ORG, 1],
      ['lapsed accreditation', LAPSED_ACCREDITATION_ORG, 0]
    ])(
      'the stub %s org is offered the year it can apply for',
      async (_label, org, offset) => {
        const offered = currentYear() + offset
        const number = exporterRegistrationNumber(currentYear(), org.orgId)

        const { statusCode, result } = await get(stubManageUrl(org, number))

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toMatch(
          new RegExp(
            `href="/operator-accreditation/${org.orgId}/${number}/Plastic/${offered}"[^>]*data-testid="apply-banner-link"[^>]*>\\s*Start your ${offered} application\\s*<`
          )
        )
      }
    )

    test('the stub org that has applied for next year is offered no year', async () => {
      const { statusCode, result } = await get(
        stubManageUrl(
          APPLIED_NEXT_YEAR_ORG,
          exporterRegistrationNumber(currentYear(), APPLIED_NEXT_YEAR_ORG.orgId)
        )
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="accreditation-summary"')
      expect(result).not.toContain('data-testid="apply-banner"')
    })

    test('shows the stub exporter with no change requests', async () => {
      const { statusCode, result } = await get(
        stubManageUrl(
          NO_CHANGE_REQUESTS_ORG,
          exporterRegistrationNumber(
            currentYear(),
            NO_CHANGE_REQUESTS_ORG.orgId
          )
        )
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        new RegExp(
          `data-testid="accreditation-number"[^>]*>\\s*A${yearSuffix(currentYear())}EX0500200001PL\\s*<`
        )
      )
    })

    test.each([
      ['not Approved', createdRegistrationNumber, statusCodes.notFound],
      ['missing', missingRegistrationNumber, statusCodes.notFound]
    ])(
      'responds as the backend does for the stub registration that is %s',
      async (_case, registrationNumber, expectedStatus) => {
        const { statusCode } = await get(
          stubManageUrl(
            MANAGE_EXPORTER_ORG,
            registrationNumber(currentYear()),
            'Wood'
          )
        )

        expect(statusCode).toBe(expectedStatus)
      }
    )
  })
})
