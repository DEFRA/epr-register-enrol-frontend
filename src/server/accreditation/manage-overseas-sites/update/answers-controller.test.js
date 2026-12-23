import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  vi,
  beforeEach
} from 'vitest'
import * as cheerio from 'cheerio'
import { createServer } from '../../../server.js'
import { seedOrganisationNumber } from '../../../common/test-helpers/in-year-session.js'
import { statusCodes } from '../../../common/constants/status-codes.js'
import { apiClient } from '../../../common/api-client.js'
import { setFeatureFlag } from '../../../common/test-helpers/feature-flags.js'

// RA-935: an approved ORS imported without Basel codes, recycling operations
// or (steel and aluminium) conditions of export can have them added by its
// update, while it holds none.

const APP = 'a26000000000000000050052'
const UPDATE = `/accreditation/manage-overseas-sites/${APP}/update/905202`
const ADDABLE = ['operationCodes', 'baselCodes', 'conditionsOfExport']

const SITE = {
  siteId: 905202,
  orsId: '002',
  siteName: 'Hamburg Steel',
  addressLine1: '2 Dock Road',
  townOrCity: 'Hamburg',
  country: 'Germany',
  coordinates: '53.5511, 9.9937',
  operationCodes: [],
  conditionsOfExport: null,
  contactName: 'Site Manager',
  contactEmail: 'site@example.com',
  contactPhone: '+49 1234',
  repatriatedLoads: 'Returned to the UK exporter.',
  isEu: true,
  isOecd: true
}

const DETAILS = {
  siteName: SITE.siteName,
  addressLine1: SITE.addressLine1,
  addressLine2: null,
  townOrCity: SITE.townOrCity,
  contactName: SITE.contactName,
  contactEmail: SITE.contactEmail,
  contactPhone: SITE.contactPhone,
  repatriatedLoads: SITE.repatriatedLoads
}

function updateItem({ effective = {}, missingFields = [] } = {}) {
  return {
    siteId: 905202,
    orsId: '002',
    siteName: SITE.siteName,
    changeType: 'update-overseas-site',
    selected: true,
    previous: DETAILS,
    proposed: DETAILS,
    effective: {
      country: SITE.country,
      coordinates: SITE.coordinates,
      operationCodes: null,
      baselCodes: null,
      conditionsOfExport: null,
      ...effective
    },
    interimSiteChanges: [],
    missingFields,
    isComplete: missingFields.length === 0,
    status: 'InProgress'
  }
}

function makeView({
  item = null,
  pending = null,
  addableFields = ADDABLE,
  heldBaselCodes = [],
  site = SITE,
  materialType = 'Steel'
} = {}) {
  const activeRequest = item
    ? { requestId: 'req-1', status: 'InProgress', sites: [item] }
    : null
  return {
    organisationId: 'reex-org-50052',
    applicationId: APP,
    registrationReference: 'R26EX0500520001ST',
    materialType,
    sites: [
      {
        siteId: 905202,
        orsId: '002',
        accreditationStatus: 'Approved',
        pendingRequestStatus: pending ?? (item ? 'InProgress' : null),
        lockedFields: [],
        site,
        addableFields,
        heldBaselCodes
      }
    ],
    activeRequest,
    requests: activeRequest ? [activeRequest] : []
  }
}

function mockGet(view) {
  return vi.spyOn(apiClient, 'get').mockResolvedValue(view)
}

function apiError(status, response) {
  return Object.assign(new Error(`HTTP ${status}`), { status, response })
}

const ROWS = {
  operationCodes: ['recycling-operation', 'recycling-operation'],
  baselCodes: ['basel-codes', 'basel-codes'],
  conditionsOfExport: ['conditions-of-export', 'conditions-of-export']
}

describe('#updateOverseasSite adding missing answers (RA-935)', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    seedOrganisationNumber(server, '50052')
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.restoreAllMocks()
    setFeatureFlag('inYearChangesEnabled', true)
  })

  describe('Site details', () => {
    test('AC1-3: each missing answer is tagged and links to its step', async () => {
      mockGet(makeView())
      const { statusCode, result } = await server.inject(UPDATE)

      expect(statusCode).toBe(statusCodes.ok)
      for (const [row, step] of Object.values(ROWS)) {
        expect(result).toContain(`data-testid="row-${row}-missing"`)
        expect(result).toContain(
          `href="${UPDATE}/details/${step}" data-testid="row-${row}-action"`
        )
      }
      expect(result).not.toContain('data-testid="row-coordinates-action"')
      expect(result).not.toContain('data-testid="row-site-name-missing"')
    })

    test('AC5: an added answer shows, untagged, and can still be changed; the rest stay missing', async () => {
      mockGet(
        makeView({
          item: updateItem({
            effective: { operationCodes: ['R4'], conditionsOfExport: true },
            missingFields: ['baselCodes']
          })
        })
      )
      const { result } = await server.inject(UPDATE)

      expect(result).toMatch(
        /data-testid="row-recycling-operation-value">\s*R4\s*</
      )
      expect(result).toMatch(
        /data-testid="row-conditions-of-export-value">\s*Yes\s*</
      )
      expect(result).not.toContain(
        'data-testid="row-recycling-operation-missing"'
      )
      expect(result).not.toContain(
        'data-testid="row-conditions-of-export-missing"'
      )
      expect(result).toContain('data-testid="row-basel-codes-missing"')
      for (const [row, step] of Object.values(ROWS)) {
        expect(result).toContain(
          `href="${UPDATE}/details/${step}" data-testid="row-${row}-action"`
        )
      }
    })

    test('AC4: answers the ORS holds are read only, with no tag', async () => {
      mockGet(
        makeView({
          addableFields: [],
          heldBaselCodes: ['B1010', 'GC030'],
          site: { ...SITE, operationCodes: ['R4'], conditionsOfExport: false }
        })
      )
      const { result } = await server.inject(UPDATE)

      expect(result).toMatch(
        /data-testid="row-basel-codes-value">\s*B1010, GC030\s*</
      )
      expect(result).toMatch(
        /data-testid="row-conditions-of-export-value">\s*No\s*</
      )
      for (const [row] of Object.values(ROWS)) {
        expect(result).not.toContain(`data-testid="row-${row}-missing"`)
        expect(result).not.toContain(`data-testid="row-${row}-action"`)
      }
    })

    test('AC3: conditions of export are not asked of other materials', async () => {
      mockGet(
        makeView({
          materialType: 'Plastic',
          addableFields: ['operationCodes', 'baselCodes']
        })
      )
      const { result } = await server.inject(UPDATE)
      expect(result).not.toContain('data-testid="row-conditions-of-export')
    })

    test('an ORS held by a submitted request shows no tags or links', async () => {
      mockGet(makeView({ pending: 'Submitted' }))
      const { result } = await server.inject(UPDATE)
      for (const [row] of Object.values(ROWS)) {
        expect(result).not.toContain(`data-testid="row-${row}-missing"`)
        expect(result).not.toContain(`data-testid="row-${row}-action"`)
      }
    })
  })

  // Save and continue checks the ORS before the change application, so the
  // operator hears of missing answers on the page that tags them.
  describe('Save and continue', () => {
    const CONTINUE = `${UPDATE}/continue`
    const CHANGE_APPLICATION =
      '/manage/50052/R26EX0500520001ST/Steel/change-application'
    const MISSING = 'Add the missing information before you continue.'
    const MISSING_CY =
      '[Welsh] Add the missing information before you continue.'
    const stillMissing = () =>
      makeView({
        item: updateItem({
          effective: { operationCodes: ['R4'] },
          missingFields: ['conditionsOfExport', 'baselCodes']
        })
      })
    const nothingMissing = () =>
      makeView({
        item: updateItem({
          effective: {
            operationCodes: ['R4'],
            baselCodes: ['B1010'],
            conditionsOfExport: true
          }
        })
      })

    test('the button goes through the check', async () => {
      mockGet(stillMissing())
      const { result } = await server.inject(UPDATE)
      expect(result).toContain(
        `href="${CONTINUE}" data-testid="save-and-continue"`
      )
    })

    test('with an answer still missing, stays on the ORS with the error linking to the first missing row', async () => {
      mockGet(stillMissing())
      const { statusCode, result } = await server.inject(CONTINUE)

      expect(statusCode).toBe(statusCodes.badRequest)
      const $ = cheerio.load(result)
      const link = $('[data-testid="error-summary"] a')
      expect(link.text().trim()).toBe(MISSING)
      expect(link.attr('href')).toBe('#row-basel-codes')
      expect($('#row-basel-codes').length).toBe(1)
      expect($('[data-testid="row-basel-codes-missing"]').length).toBe(1)
      expect($('[data-testid="row-conditions-of-export-missing"]').length).toBe(
        1
      )
      expect($('[data-testid="save-and-continue"]').attr('href')).toBe(CONTINUE)
    })

    test('with nothing missing, goes on to the change application', async () => {
      mockGet(nothingMissing())
      const { statusCode, headers } = await server.inject(CONTINUE)
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(CHANGE_APPLICATION)
    })

    test('in Welsh, the error is in Welsh', async () => {
      mockGet(stillMissing())
      const { statusCode, result } = await server.inject(`/cy${CONTINUE}`)
      expect(statusCode).toBe(statusCodes.badRequest)
      const $ = cheerio.load(result)
      const link = $('[data-testid="error-summary"] a')
      expect(link.text().trim()).toBe(MISSING_CY)
      expect(link.attr('href')).toBe('#row-basel-codes')
    })

    test('in Welsh, with nothing missing, goes on to the Welsh change application', async () => {
      mockGet(nothingMissing())
      const { statusCode, headers } = await server.inject(`/cy${CONTINUE}`)
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(`/cy${CHANGE_APPLICATION}`)
    })

    test('with no update started, goes back to the ORS', async () => {
      mockGet(makeView())
      const { statusCode, headers } = await server.inject(CONTINUE)
      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(UPDATE)
    })
  })

  describe('Basel codes', () => {
    const STEP = `${UPDATE}/details/basel-codes`

    test("renders the application's page with the codes added, back to the ORS", async () => {
      mockGet(
        makeView({
          item: updateItem({ effective: { baselCodes: ['A1181', 'GC030'] } })
        })
      )
      const { statusCode, result } = await server.inject(STEP)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('[data-testid="basel-code-1-input"]').val()).toBe('A1181')
      expect($('[data-testid="basel-code-2-input"]').val()).toBe('GC030')
      expect($('[data-testid="cancel-link"]').attr('href')).toBe(UPDATE)
    })

    test.each([
      ['the ORS holds them', { addableFields: ['operationCodes'] }],
      ['a submitted request holds the ORS', { pending: 'Submitted' }]
    ])('goes back to the ORS when %s, saving nothing', async (_, options) => {
      mockGet(makeView(options))
      const patch = vi.spyOn(apiClient, 'patch')
      const page = await server.inject(STEP)
      const posted = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { action: 'continue', visibleCount: '1', 'code-0': 'A1181' }
      })
      expect(page.headers.location).toBe(UPDATE)
      expect(posted.headers.location).toBe(UPDATE)
      expect(patch).not.toHaveBeenCalled()
    })

    test('Add another code shows a further field, saving nothing', async () => {
      mockGet(makeView())
      const patch = vi.spyOn(apiClient, 'patch')
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { action: 'addCode', visibleCount: '1', 'code-0': 'A1181' }
      })
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('[data-testid="basel-code-1-input"]').val()).toBe('A1181')
      expect($('[data-testid="basel-code-2-input"]').length).toBe(1)
      expect(patch).not.toHaveBeenCalled()
    })

    test.each([
      [{ 'code-0': '' }, 'Enter at least one Basel Convention or OECD code'],
      [{ 'code-0': 'XYZ' }, 'Enter a valid Basel Convention or OECD code']
    ])('validates as the application does (%o)', async (fields, message) => {
      mockGet(makeView())
      const patch = vi.spyOn(apiClient, 'patch')
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { action: 'continue', visibleCount: '1', ...fields }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain(message)
      expect(patch).not.toHaveBeenCalled()
    })

    test('starts the update, adds the codes and goes back to the ORS', async () => {
      mockGet(makeView())
      const post = vi.spyOn(apiClient, 'post').mockResolvedValue({})
      const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: {
          action: 'continue',
          visibleCount: '2',
          'code-0': 'a1181',
          'code-1': 'GC030'
        }
      })
      expect(post).toHaveBeenCalledWith(
        expect.stringMatching(/requests\/current\/sites$/),
        { siteId: 905202, changeType: 'update-overseas-site' }
      )
      expect(patch).toHaveBeenCalledWith(
        expect.stringMatching(/requests\/current\/sites\/905202$/),
        { baselCodes: ['A1181', 'GC030'] }
      )
      expect(headers.location).toBe(`${UPDATE}?updated=basel-codes`)
    })

    test('the ORS then says its Basel codes were updated', async () => {
      mockGet(
        makeView({
          item: updateItem({ effective: { baselCodes: ['A1181'] } })
        })
      )
      const { result } = await server.inject(`${UPDATE}?updated=basel-codes`)
      expect(result).toContain('Basel convention codes updated.')
      expect(result).toMatch(/data-testid="row-basel-codes-value">\s*A1181\s*</)
    })

    test("shows the backend's refusal on the page", async () => {
      mockGet(makeView({ item: updateItem() }))
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(400, { errors: { baselCodes: ['Already recorded'] } })
      )
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { action: 'continue', visibleCount: '1', 'code-0': 'A1181' }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Already recorded')
    })

    test("shows a 409's message on the page", async () => {
      mockGet(makeView({ item: updateItem() }))
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(409, JSON.stringify('Already sent to the regulator'))
      )
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { action: 'continue', visibleCount: '1', 'code-0': 'A1181' }
      })
      expect(statusCode).toBe(statusCodes.conflict)
      expect(result).toContain('Already sent to the regulator')
    })
  })

  describe('Recycling operations', () => {
    const STEP = `${UPDATE}/details/recycling-operation`

    test("renders the application's page with the material's codes and those added", async () => {
      mockGet(
        makeView({
          item: updateItem({ effective: { operationCodes: ['R4'] } })
        })
      )
      const { statusCode, result } = await server.inject(STEP)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('[data-testid="option-R4"]').attr('checked')).toBeDefined()
      expect($('[data-testid="option-R12"]').attr('checked')).toBeUndefined()
      expect($('[data-testid="option-R3"]').length).toBe(0)
      expect($('[data-testid="cancel-link"]').attr('href')).toBe(UPDATE)
    })

    test('goes back to the ORS when it holds them', async () => {
      mockGet(makeView({ addableFields: ['baselCodes'] }))
      const { headers } = await server.inject(STEP)
      expect(headers.location).toBe(UPDATE)
    })

    test('validates as the application does', async () => {
      mockGet(makeView())
      const patch = vi.spyOn(apiClient, 'patch')
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { recyclingOperationCodes: 'R12' }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Select R4')
      expect(patch).not.toHaveBeenCalled()
    })

    test('adds the codes and goes back to the ORS', async () => {
      mockGet(makeView({ item: updateItem() }))
      const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { recyclingOperationCodes: ['R4', 'R13'] }
      })
      expect(patch).toHaveBeenCalledWith(
        expect.stringMatching(/requests\/current\/sites\/905202$/),
        { operationCodes: ['R4', 'R13'] }
      )
      expect(headers.location).toBe(`${UPDATE}?updated=recycling-operation`)
    })

    test("shows the backend's refusal on the page", async () => {
      mockGet(makeView({ item: updateItem() }))
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(400, { errors: { OperationCodes: ['Not allowed'] } })
      )
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { recyclingOperationCodes: 'R4' }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Not allowed')
    })
  })

  describe('Conditions of export', () => {
    const STEP = `${UPDATE}/details/conditions-of-export`

    test("renders the application's page with the answer added", async () => {
      mockGet(
        makeView({
          item: updateItem({ effective: { conditionsOfExport: false } })
        })
      )
      const { statusCode, result } = await server.inject(STEP)
      expect(statusCode).toBe(statusCodes.ok)
      const $ = cheerio.load(result)
      expect($('[data-testid="radio-no"]').attr('checked')).toBeDefined()
      expect($('[data-testid="radio-yes"]').attr('checked')).toBeUndefined()
      expect($('[data-testid="cancel-link"]').attr('href')).toBe(UPDATE)
    })

    test('is not asked of other materials', async () => {
      mockGet(makeView({ materialType: 'Plastic' }))
      const patch = vi.spyOn(apiClient, 'patch')
      const page = await server.inject(STEP)
      const posted = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { conditionsOfExport: 'yes' }
      })
      expect(page.headers.location).toBe(UPDATE)
      expect(posted.headers.location).toBe(UPDATE)
      expect(patch).not.toHaveBeenCalled()
    })

    test('needs an answer', async () => {
      mockGet(makeView())
      const patch = vi.spyOn(apiClient, 'patch')
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: {}
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="error-summary"')
      expect(patch).not.toHaveBeenCalled()
    })

    test.each([
      ['yes', true],
      ['no', false]
    ])('adds %s and goes back to the ORS', async (answer, value) => {
      mockGet(makeView({ item: updateItem() }))
      const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
      const { headers } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { conditionsOfExport: answer }
      })
      expect(patch).toHaveBeenCalledWith(
        expect.stringMatching(/requests\/current\/sites\/905202$/),
        { conditionsOfExport: value }
      )
      expect(headers.location).toBe(`${UPDATE}?updated=conditions-of-export`)
    })

    test("shows the backend's refusal on the page", async () => {
      mockGet(makeView({ item: updateItem() }))
      vi.spyOn(apiClient, 'patch').mockRejectedValue(
        apiError(400, { errors: { conditionsOfExport: ['Not allowed'] } })
      )
      const { statusCode, result } = await server.inject({
        method: 'POST',
        url: STEP,
        payload: { conditionsOfExport: 'yes' }
      })
      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('Not allowed')
    })
  })
})
