import { vi } from 'vitest'

import { config } from '../../config/config.js'
import { createServer } from '../server.js'
import { statusCodes } from '../common/constants/status-codes.js'
import { currentYear, yearSuffix } from '../common/helpers/currentYear.js'

const YY = yearSuffix(currentYear())

describe('#operatorController', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('Should provide expected response in English', async () => {
    const { result, statusCode } = await server.inject({
      method: 'GET',
      url: '/en/operator'
    })

    expect(result).toEqual(
      expect.stringContaining('Operator Testing Flows Landing Page')
    )
    expect(statusCode).toBe(statusCodes.ok)
  })

  test('Should provide expected Welsh', async () => {
    const { result, statusCode } = await server.inject({
      method: 'GET',
      url: '/cy/operator'
    })

    expect(result).toEqual(
      expect.stringContaining('[Welsh] Operator Landing Page')
    )
    expect(statusCode).toBe(statusCodes.ok)
  })

  test('Should provide expected response for default locale', async () => {
    const { result, statusCode } = await server.inject({
      method: 'GET',
      url: '/operator'
    })

    expect(result).toEqual(expect.stringContaining('Operator'))
    expect(statusCode).toBe(statusCodes.ok)
  })

  describe('RA-425 manage page links', () => {
    const DELTA_GREEN_MANAGE = 'href="/manage/50003/'
    const REPROCESSOR_MANAGE = `href="/manage/50018/R${YY}ER0500180002GR/glass_re_melt"`
    const EXPORTER_MANAGE = `href="/manage/50018/R${YY}EX0500180001PL/Plastic"`

    function setConfig({ inYearChangesEnabled, stubEnabled }) {
      const realGet = config.get.bind(config)
      vi.spyOn(config, 'get').mockImplementation((key) => {
        if (key === 'featureFlags.inYearChangesEnabled') {
          return inYearChangesEnabled
        }
        if (key === 'api.stubEnabled') {
          return stubEnabled
        }
        return realGet(key)
      })
    }

    async function getOperatorPage() {
      const { result } = await server.inject({
        method: 'GET',
        url: '/operator'
      })
      return result
    }

    const linkWithTestId = (href, testId) =>
      new RegExp(`${href}[^>]*data-testid="${testId}"`)

    afterEach(() => {
      vi.restoreAllMocks()
    })

    // RA-697: the backend's dev seed now has the manage test org's reprocessor too.
    test.each([true, false])(
      "links to the manage test org's glass reprocessor (stub API %s)",
      async (stubEnabled) => {
        setConfig({ inYearChangesEnabled: true, stubEnabled })

        const result = await getOperatorPage()

        expect(result).toMatch(
          linkWithTestId(REPROCESSOR_MANAGE, 'manage-reprocessor-link')
        )
        expect(result).toContain(
          'Reprocessor manage registration and accreditation for Manage Accreditation Test Ltd, Glass'
        )
        expect(result).not.toContain(DELTA_GREEN_MANAGE)
      }
    )

    test.each([true, false])(
      'lists the seeded exporter manage page when the flag is on (stub API %s)',
      async (stubEnabled) => {
        setConfig({ inYearChangesEnabled: true, stubEnabled })

        const result = await getOperatorPage()

        expect(result).toMatch(
          linkWithTestId(EXPORTER_MANAGE, 'manage-exporter-link')
        )
        expect(result).toContain(
          'Exporter manage registration and accreditation for Manage Accreditation Test Ltd, Plastic'
        )
        // RA-492: the in-year add-ORS journey's own exporter.
        expect(result).toMatch(
          linkWithTestId(
            `href="/manage/50019/R${YY}EX0500190001PL/Plastic"`,
            'manage-in-year-change-link'
          )
        )
        expect(result).toMatch(
          linkWithTestId(
            `href="/manage/50020/R${YY}EX0500200001PL/Plastic"`,
            'manage-no-change-requests-link'
          )
        )
        expect(result).toContain(
          'Exporter manage registration and accreditation for No Change Requests Ltd, Plastic'
        )
      }
    )

    // RA-697: org 50021, registered and never accredited.
    test.each([true, false])(
      'lists the registration-only exporter manage page when the flag is on (stub API %s)',
      async (stubEnabled) => {
        setConfig({ inYearChangesEnabled: true, stubEnabled })

        const result = await getOperatorPage()

        expect(result).toMatch(
          linkWithTestId(
            `href="/manage/50021/R${YY}EX0500210001PL/Plastic"`,
            'manage-registration-only-link'
          )
        )
        expect(result).toContain(
          'Exporter manage registration for Registration Only Exports Ltd, Plastic (registration only)'
        )
      }
    )

    // RA-697: org 50022, registered with no accreditation and no ORSs.
    test.each([true, false])(
      'lists the no-overseas-sites exporter manage page when the flag is on (stub API %s)',
      async (stubEnabled) => {
        setConfig({ inYearChangesEnabled: true, stubEnabled })

        const result = await getOperatorPage()

        expect(result).toMatch(
          linkWithTestId(
            `href="/manage/50022/R${YY}EX0500220001PL/Plastic"`,
            'manage-no-overseas-sites-link'
          )
        )
        expect(result).toContain(
          'Exporter manage registration for No Overseas Sites Exports Ltd, Plastic (no approved or registered sites)'
        )
      }
    )

    // RA-600: the GOV.UK Pay manual test orgs and how to seed and clear them.
    test('lists the GOV.UK Pay scenario orgs with the commands to seed and clear them', async () => {
      setConfig({ inYearChangesEnabled: true, stubEnabled: true })

      const result = await getOperatorPage()

      expect(result).toContain('data-testid="gov-pay-heading"')
      expect(result).toContain('It is for the local mono repo stack only.')
      expect(result).toMatch(
        linkWithTestId(
          `href="/manage/50034/R${YY}EX0500340001PL/Plastic"`,
          'gov-pay-scenario-50034'
        )
      )
      expect(result).toContain(
        'E: 5 paid and 3 free changes, to pay by bank transfer'
      )
      expect(result).toContain('<code>./scripts/payment-test-data.sh</code>')
      expect(result).toContain(
        '<code>./scripts/payment-test-data.sh reset</code>'
      )
    })

    // RA-934: the over-limit org is over the £50,000 card limit.
    test('describes the over-limit scenario at the £50,000 card limit', async () => {
      setConfig({ inYearChangesEnabled: true, stubEnabled: true })

      const result = await getOperatorPage()

      expect(result).toMatch(
        linkWithTestId(
          `href="/manage/50035/R${YY}EX0500350001PL/Plastic"`,
          'gov-pay-scenario-50035'
        )
      )
      expect(result).toContain(
        'F: 153 paid changes, over the £50,000 card limit'
      )
    })

    test.each([
      [50038, 'E', 'I: England (EA)'],
      [50039, 'W', 'J: Wales (NRW)'],
      [50040, 'S', 'K: Scotland (SEPA)'],
      [50041, 'N', 'L: Northern Ireland (NIEA)']
    ])(
      'links the %s agency org by its own agency letter',
      async (orgId, agency, scenario) => {
        setConfig({ inYearChangesEnabled: true, stubEnabled: true })

        const result = await getOperatorPage()

        expect(result).toMatch(
          linkWithTestId(
            `href="/manage/${orgId}/R${YY}${agency}X0${orgId}0001PL/Plastic"`,
            `gov-pay-scenario-${orgId}`
          )
        )
        expect(result).toContain(scenario)
      }
    )

    // RA-765: one org for each case of the manage page's apply banner.
    test.each([
      [
        50026,
        'manage-reapply-current-year-link',
        'Reapply Current Year Ltd, Plastic (apply for current year)'
      ],
      [
        50027,
        'manage-applied-next-year-link',
        'Applied Next Year Ltd, Plastic (already applied for next year)'
      ],
      [
        50028,
        'manage-refused-next-year-link',
        'Refused Next Year Ltd, Plastic (refused next year)'
      ],
      [
        50029,
        'manage-lapsed-accreditation-link',
        'Lapsed Accreditation Ltd, Plastic (lapsed accreditation)'
      ]
    ])(
      'lists apply banner org %s when the flag is on',
      async (orgId, testId, label) => {
        setConfig({ inYearChangesEnabled: true, stubEnabled: true })

        const result = await getOperatorPage()

        expect(result).toMatch(
          linkWithTestId(
            `href="/manage/${orgId}/R${YY}EX0${orgId}0001PL/Plastic"`,
            testId
          )
        )
        expect(result).toContain(
          `Exporter manage registration and accreditation for ${label}`
        )
      }
    )

    test('lists the in-year change org first and the reprocessor last', async () => {
      setConfig({ inYearChangesEnabled: true, stubEnabled: true })

      const result = await getOperatorPage()
      const manageTestIds = [
        ...result.matchAll(/data-testid="(manage-[a-z-]+-link)"/g)
      ].map(([, testId]) => testId)

      expect(manageTestIds[0]).toBe('manage-in-year-change-link')
      expect(manageTestIds.at(-1)).toBe('manage-reprocessor-link')
    })

    test('does not list any manage page when the flag is off', async () => {
      setConfig({ inYearChangesEnabled: false, stubEnabled: true })

      const result = await getOperatorPage()

      expect(result).not.toContain('/manage/')
      expect(result).not.toContain('manage-registration-only-link')
      expect(result).not.toContain('manage-refused-next-year-link')
    })
  })
})
