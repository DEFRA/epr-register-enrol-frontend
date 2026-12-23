import { describe, test, expect, vi, beforeEach } from 'vitest'

import { statusCodes } from '../../../common/constants/status-codes.js'
import { apiClient } from '../../../common/api-client.js'
import { initUpload } from '../../../common/helpers/upload/init-upload.js'
import { proxyUploadToCdp } from '../../../common/helpers/upload/proxy-upload-to-cdp.js'
import {
  MANAGE_URL,
  makeManageApp,
  mockManageGets,
  noChangeRequests,
  registrationOnlyExporter,
  apiError
} from '../../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../../common/test-helpers/manage-page.js'

vi.mock('../../../common/helpers/upload/init-upload.js', () => ({
  initUpload: vi.fn()
}))
vi.mock('../../../common/helpers/upload/proxy-upload-to-cdp.js', () => ({
  proxyUploadToCdp: vi.fn()
}))
vi.mock('../../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

const ITEM_ID = '0b6a3c1e-5d2f-4a8b-9c71-1e2d3f4a5b01'
const ITEM_URL = `${MANAGE_URL}/change-requests/${ITEM_ID}`
const CHANGES = '/api/v1/accreditation-changes/reex-org-123/app-current'

const SITE = {
  siteId: 901801,
  orsId: '001',
  siteName: 'Rotterdam Recycling BV',
  addressLine1: 'Industrieweg 44',
  townOrCity: 'Rotterdam',
  country: 'Netherlands',
  coordinates: '51.9, 4.4',
  contactName: 'Jan de Vries',
  contactEmail: 'jan@rotterdam.example',
  contactPhone: '+31 10 123 4567',
  repatriatedLoads: 'Returned by sea',
  interimSites: [
    {
      siteId: 901802,
      siteNumber: '2',
      siteName: 'Calais Storage SARL',
      country: 'France',
      operationCodes: ['R13'],
      removedAt: null
    }
  ]
}

const INTERIM = {
  siteId: 901802,
  siteNumber: '2',
  country: 'France',
  operationCodes: ['R13'],
  values: {
    siteName: 'Calais Storage SARL',
    addressLine1: '1 Quay Street',
    townOrCity: 'Calais',
    contactName: 'Marie',
    contactEmail: 'marie@calais.example',
    contactPhone: '+33 1 23 45 67 89'
  },
  editableFields: [
    'siteName',
    'addressLine1',
    'addressLine2',
    'townOrCity',
    'stateOrRegion',
    'postcode',
    'contactName',
    'contactEmail',
    'contactPhone'
  ],
  lockedFields: ['country', 'operationCodes']
}

// An interim site the queried item adds, keyed by its add change.
const ADDED_CHANGE_ID = '7c1e2d3f-4a5b-4c6d-8e7f-901a2b3c4d5e'
const ADDED_INTERIM = {
  ...INTERIM,
  siteId: null,
  siteNumber: null,
  changeId: ADDED_CHANGE_ID,
  country: 'Belgium',
  operationCodes: ['R12'],
  values: {
    ...INTERIM.values,
    siteName: 'Antwerp Hub',
    townOrCity: 'Antwerp'
  }
}

const EDITABLE = [
  'siteName',
  'addressLine1',
  'addressLine2',
  'townOrCity',
  'stateOrRegion',
  'postcode',
  'contactName',
  'contactEmail',
  'contactPhone',
  'rejectedLoadsArrangements',
  'besEvidence'
]

const queriedItem = (extra = {}, queryExtra = {}) => ({
  itemId: ITEM_ID,
  siteId: SITE.siteId,
  orsId: SITE.orsId,
  siteName: SITE.siteName,
  changeType: 'add-overseas-site',
  status: 'Queried',
  answers: {},
  effective: { country: 'Netherlands', coordinates: '51.9, 4.4' },
  besEvidenceRequired: false,
  besEvidence: {
    besEvidenceUploads: [
      { fileId: 'old-file', filename: 'old.pdf' },
      { fileId: 'new-file', filename: 'new.pdf' }
    ]
  },
  missingFields: [],
  isComplete: true,
  validFrom: null,
  withdrawnAt: null,
  caseManagementReference: 'CR-1',
  query: {
    queryNote: 'Please confirm the contact details.',
    raisedAt: '2027-06-01T09:00:00Z',
    querySubmissions: [],
    editableFields: EDITABLE,
    lockedFields: ['country', 'coordinates', 'operationCodes'],
    preQueryBesFileIds: ['old-file'],
    interimSites: [INTERIM],
    ...queryExtra
  },
  ...extra
})

const viewWith = (item) => ({
  ...noChangeRequests,
  organisationId: 'reex-org-123',
  registrationReference: 'R27EX0500180001PL',
  materialType: 'Plastic',
  hasOpenQuery: item.status === 'Queried',
  sites: [
    {
      siteId: SITE.siteId,
      orsId: SITE.orsId,
      accreditationStatus: 'Approved',
      pendingRequestStatus: item.status,
      lockedFields: [],
      site: SITE
    }
  ],
  requests: [
    {
      requestId: 'R1',
      changeType: 'add-overseas-site',
      status: 'Submitted',
      createdAt: '2027-04-01T09:00:00Z',
      updatedAt: '2027-04-01T09:00:00Z',
      submittedAt: '2027-04-01T11:00:00Z',
      submittedBy: { fullName: 'Sam Patel' },
      sites: [item],
      tonnageBandUpgrade: null
    }
  ]
})

const app = makeManageApp()

describe('responding to a queried item (RA-698)', () => {
  const page = setupManagePageServer()
  const post = (url, payload = {}) =>
    page.server.inject({ method: 'POST', url, payload })

  let patch
  let postSpy

  beforeEach(() => {
    patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
    postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({})
  })

  const load = (item = queriedItem()) =>
    mockManageGets([app], undefined, viewWith(item))

  // The item's page, as the redirect lands on it with the session's flash.
  const itemPageAfter = (response, item) => {
    const cookie = response.headers['set-cookie']
      ?.map((c) => c.split(';')[0])
      .join('; ')
    load(item)
    return page.server.inject({
      method: 'GET',
      url: ITEM_URL,
      headers: { cookie }
    })
  }

  const NOT_QUERIED =
    'This application is no longer awaiting a response to a query.'

  describe('the detail page', () => {
    // AC02B: a registered-only item has no interim sites to change, so its
    // instruction does not offer them.
    test.each([
      [{}, true],
      [{ changeType: 'update-overseas-site', selected: false }, false],
      [{ changeType: 'update-overseas-site', selected: true }, true]
    ])(
      'the instruction %j mentions interim sites: %s',
      async (extra, mentions) => {
        load(queriedItem(extra))

        const { result } = await page.get(ITEM_URL)

        if (mentions) {
          expect(result).toContain('add, change or remove interim sites')
        } else {
          expect(result).toContain('Change the details you can change and')
          expect(result).not.toContain('interim sites')
        }
      }
    )

    test('hides the regulator’s query note and shows Change links only for editable fields', async () => {
      load(
        queriedItem(
          {},
          { editableFields: ['siteName', 'contactName', 'besEvidence'] }
        )
      )

      const { result } = await page.get(ITEM_URL)

      expect(result).not.toContain('Please confirm the contact details.')
      expect(result).not.toContain('data-testid="query-note"')
      expect(result).not.toContain('The regulator&#39;s query')
      expect(result).toContain('data-testid="row-site-name-action"')
      expect(result).toContain('data-testid="row-contact-name-action"')
      expect(result).toContain('data-testid="row-bes-evidence-action"')
      expect(result).not.toContain('data-testid="row-location-action"')
      expect(result).not.toContain('data-testid="row-repatriated-loads-action"')
      expect(result).not.toContain('row-operation-codes-action')
      expect(result).toContain('data-testid="save-and-continue-button"')
    })

    test('gives each interim site a Change link', async () => {
      load()

      const { result } = await page.get(ITEM_URL)

      expect(result).toContain('data-testid="change-interim-site-901802"')
      expect(result).toContain(`${ITEM_URL}/interim-sites/901802`)
    })

    // The details page lists an Update approved ORS item's interim site
    // changes in place of the ORS's interim sites, but a queried one keeps the list, as a
    // queried add does, so the operator can answer for each interim site.
    test('gives each interim site a Change link on a queried Update approved ORS item', async () => {
      load(
        queriedItem({
          changeType: 'update-overseas-site',
          selected: true,
          interimSiteChanges: []
        })
      )

      const { result } = await page.get(ITEM_URL)

      expect(result).toContain('data-testid="change-interim-site-901802"')
      expect(result).not.toContain('data-testid="interim-changes"')
      expect(result).not.toContain('data-testid="no-interim-changes"')
    })

    // The backend doesn't list an interim site the item removes.
    test('gives no Change link to an interim site the query does not list', async () => {
      load(queriedItem({}, { interimSites: [] }))

      const { result } = await page.get(ITEM_URL)

      expect(result).toContain('Calais Storage SARL')
      expect(result).not.toContain('change-interim-site-901802')
    })

    // The backend lists one the item changes at its requested values.
    test("lists an interim site at the query's values for it", async () => {
      load(
        queriedItem(
          {},
          {
            interimSites: [
              {
                ...INTERIM,
                values: { ...INTERIM.values, siteName: 'Calais Requested' }
              }
            ]
          }
        )
      )

      const { result } = await page.get(ITEM_URL)

      expect(result).toContain('Calais Requested')
      expect(result).toContain('data-testid="change-interim-site-901802"')
    })

    test('has no Change links once the item is Updated', async () => {
      load(queriedItem({ status: 'Updated' }))

      const { result } = await page.get(ITEM_URL)

      expect(result).not.toContain('-action"')
      expect(result).not.toContain('change-interim-site')
      expect(result).not.toContain('save-and-continue-button')
    })

    test('shows the success banner after a change', async () => {
      load()
      const response = await post(`${ITEM_URL}/site-name`, {
        siteName: 'New name'
      })
      const cookie = response.headers['set-cookie']
        ?.map((c) => c.split(';')[0])
        .join('; ')

      const { result } = await page.server.inject({
        method: 'GET',
        url: ITEM_URL,
        headers: { cookie }
      })

      expect(result).toContain('data-testid="success-banner"')
      expect(result).toContain('ORS name updated')
    })
  })

  describe('the ORS steps', () => {
    test('GET the name page with the current name', async () => {
      load()

      const { statusCode, result } = await page.get(`${ITEM_URL}/site-name`)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('value="Rotterdam Recycling BV"')
    })

    test('POST the name patches the item and returns to the detail page', async () => {
      load()

      const response = await post(`${ITEM_URL}/site-name`, {
        siteName: '  New name '
      })

      expect(patch).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/answers`,
        {
          siteName: 'New name'
        }
      )
      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(response.headers.location).toBe(ITEM_URL)
    })

    test('POST a blank name shows the error without patching', async () => {
      load()

      const { statusCode } = await post(`${ITEM_URL}/site-name`, {
        siteName: ''
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(patch).not.toHaveBeenCalled()
    })

    test('the location page shows country and coordinates greyed out', async () => {
      load()

      const { result } = await page.get(`${ITEM_URL}/location`)

      expect(result).toMatch(/data-testid="locked-country"[^>]*>/)
      expect(result).toContain('value="Netherlands"')
      expect(result).toContain('disabled')
      expect(result).not.toContain('name="country"')
      expect(result).not.toContain('name="coordinates"')
    })

    test('POST the location patches the address only', async () => {
      load()

      await post(`${ITEM_URL}/location`, {
        addressLine1: '1 New Street',
        addressLine2: '',
        townOrCity: 'Rotterdam',
        stateOrRegion: '',
        postcode: '3000 AA',
        country: 'France'
      })

      expect(patch).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/answers`,
        {
          addressLine1: '1 New Street',
          addressLine2: '',
          townOrCity: 'Rotterdam',
          stateOrRegion: '',
          postcode: '3000 AA'
        }
      )
    })

    test('POST contact details maps the form fields to the backend ones', async () => {
      load()

      await post(`${ITEM_URL}/contact-details`, {
        siteContactName: 'Pat',
        siteContactEmail: 'pat@example.com',
        siteContactPhone: ''
      })

      expect(patch).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/answers`,
        {
          contactName: 'Pat',
          contactEmail: 'pat@example.com',
          contactPhone: ''
        }
      )
    })

    test('POST the rejected loads arrangements', async () => {
      load()

      await post(`${ITEM_URL}/rejected-loads`, {
        repatriatedLoads: 'Sent back by rail'
      })

      expect(patch).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/answers`,
        {
          rejectedLoadsArrangements: 'Sent back by rail'
        }
      )
    })

    test('a backend 400 is shown against the field it names', async () => {
      load()
      patch.mockRejectedValue(
        Object.assign(new Error('400'), {
          status: 400,
          response: JSON.stringify({
            errors: { siteName: ['That name is taken'] }
          })
        })
      )

      const { statusCode, result } = await post(`${ITEM_URL}/site-name`, {
        siteName: 'Taken'
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('That name is taken')
    })

    test('a backend 409 returns to the detail page', async () => {
      load()
      patch.mockRejectedValue(Object.assign(new Error('409'), { status: 409 }))

      const response = await post(`${ITEM_URL}/site-name`, {
        siteName: 'New name'
      })

      expect(response.headers.location).toBe(ITEM_URL)
    })

    test('another backend failure is not swallowed', async () => {
      load()
      patch.mockRejectedValue(Object.assign(new Error('500'), { status: 500 }))

      const { statusCode } = await post(`${ITEM_URL}/site-name`, {
        siteName: 'New name'
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('a field the query leaves closed goes back to the detail page', async () => {
      load(queriedItem({}, { editableFields: ['contactName'] }))

      const response = await page.get(`${ITEM_URL}/site-name`)

      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(response.headers.location).toBe(ITEM_URL)
    })

    test('a step for an item that is not Queried goes back to the detail page', async () => {
      load(queriedItem({ status: 'Updated' }))

      const response = await page.get(`${ITEM_URL}/site-name`)

      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(response.headers.location).toBe(ITEM_URL)
      expect(patch).not.toHaveBeenCalled()
    })

    test('returns 404 for a tonnage item', async () => {
      mockManageGets([app], undefined, {
        ...viewWith(queriedItem()),
        requests: [
          {
            requestId: 'T1',
            sites: [],
            tonnageBandUpgrade: queriedItem({
              changeType: 'upgrade-tonnage-band'
            })
          }
        ]
      })

      const { statusCode } = await page.get(`${ITEM_URL}/site-name`)

      expect(statusCode).toBe(statusCodes.notFound)
    })

    test('returns 404 when the flag is off', async () => {
      page.setInYearChangesEnabled(false)
      load()

      const { statusCode } = await page.get(`${ITEM_URL}/site-name`)

      expect(statusCode).toBe(statusCodes.notFound)
    })
  })

  describe('the interim site pages', () => {
    const INTERIM_URL = `${ITEM_URL}/interim-sites/901802`

    test("the summary shows an existing site's country and recycling operations with no Change link", async () => {
      load()

      const { result } = await page.get(INTERIM_URL)

      expect(result).toContain('Calais Storage SARL')
      expect(result).toContain('data-testid="change-site-name"')
      expect(result).toContain('data-testid="change-contact-email"')
      expect(result).not.toContain('data-testid="change-country"')
      expect(result).not.toContain('data-testid="change-operation-codes"')
      expect(result).toContain('R13')
    })

    test('a type with no interim sites keeps country and operations fixed', async () => {
      load(queriedItem({ changeType: 'update-overseas-site', selected: false }))

      const { result } = await page.get(INTERIM_URL)

      expect(result).not.toContain('data-testid="change-country"')
      expect(result).not.toContain('data-testid="change-operation-codes"')
    })

    test('POST the interim name patches the interim site', async () => {
      load()

      const response = await post(`${INTERIM_URL}/site-name`, {
        siteName: 'Calais Depot'
      })

      expect(patch).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/interim-sites/901802/answers`,
        { siteName: 'Calais Depot' }
      )
      expect(response.headers.location).toBe(INTERIM_URL)
    })

    test('POST the interim address and contact', async () => {
      load()

      await post(`${INTERIM_URL}/location`, {
        addressLine1: '2 Quay Street',
        townOrCity: 'Calais'
      })
      await post(`${INTERIM_URL}/contact-details`, {
        siteContactName: 'Marie',
        siteContactEmail: 'marie@calais.example',
        siteContactPhone: '+33 1 23 45 67 89'
      })

      expect(patch).toHaveBeenCalledTimes(2)
      expect(patch.mock.calls[1][1]).toEqual({
        contactName: 'Marie',
        contactEmail: 'marie@calais.example',
        contactPhone: '+33 1 23 45 67 89'
      })
    })

    test('an interim site that is not on the ORS goes back to the detail page', async () => {
      load()

      const response = await page.get(`${ITEM_URL}/interim-sites/1/site-name`)

      expect(response.headers.location).toBe(ITEM_URL)
    })
  })

  describe('an interim site the item adds (RA-667)', () => {
    const ADDED_URL = `${ITEM_URL}/interim-sites/${ADDED_CHANGE_ID}`
    const loadWithAdded = () =>
      load(queriedItem({}, { interimSites: [INTERIM, ADDED_INTERIM] }))

    test('the detail page lists it with a Change link', async () => {
      loadWithAdded()

      const { result } = await page.get(ITEM_URL)

      expect(result).toContain(
        `data-testid="change-interim-site-${ADDED_CHANGE_ID}"`
      )
      expect(result).toContain(ADDED_URL)
      expect(result).toContain('Antwerp Hub, Belgium, R12')
    })

    test('its summary keeps country and recycling operations fixed', async () => {
      loadWithAdded()

      const { result } = await page.get(ADDED_URL)

      expect(result).toContain('Antwerp Hub')
      expect(result).toContain(`${ADDED_URL}/site-name`)
      expect(result).toContain('data-testid="change-contact-email"')
      expect(result).not.toContain('data-testid="change-country"')
      expect(result).toContain('Belgium')
    })

    test('the summary of a site added in the response lets country and recycling operations change (AC02B)', async () => {
      load(
        queriedItem(
          {},
          {
            interimSites: [
              INTERIM,
              {
                ...ADDED_INTERIM,
                inResponse: true,
                editableFields: [
                  ...INTERIM.editableFields,
                  'country',
                  'operationCodes'
                ],
                lockedFields: []
              }
            ]
          }
        )
      )

      const { result } = await page.get(ADDED_URL)

      expect(result).toContain('data-testid="change-country"')
      expect(result).toContain('data-testid="change-operation-codes"')
      expect(result).toContain(
        `${ITEM_URL}/response/interim-site-changes/${ADDED_CHANGE_ID}`
      )
      expect(result).toContain('Belgium')
    })

    test('POST its name patches the addition by its change id', async () => {
      loadWithAdded()

      const response = await post(`${ADDED_URL}/site-name`, {
        siteName: 'Antwerp Hub BV'
      })

      expect(patch).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/interim-sites/${ADDED_CHANGE_ID}/answers`,
        { siteName: 'Antwerp Hub BV' }
      )
      expect(response.headers.location).toBe(ADDED_URL)
    })

    test('POST its contact with a blank phone shows the shared error', async () => {
      loadWithAdded()

      const response = await post(`${ADDED_URL}/contact-details`, {
        siteContactName: 'An',
        siteContactEmail: 'an@example.com',
        siteContactPhone: ''
      })

      expect(response.statusCode).toBe(statusCodes.badRequest)
      expect(patch).not.toHaveBeenCalled()
    })

    test('an addition the item does not have goes back to the detail page', async () => {
      loadWithAdded()

      const response = await page.get(
        `${ITEM_URL}/interim-sites/00000000-0000-4000-8000-000000000000/site-name`
      )

      expect(response.headers.location).toBe(ITEM_URL)
    })
  })

  describe('interim sites added, changed and removed in the response (AC02B)', () => {
    const RESPONSE = `${ITEM_URL}/response`
    const IN_RESPONSE = {
      ...ADDED_INTERIM,
      inResponse: true,
      changeId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'
    }
    const REMOVED = {
      changeId: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
      siteId: 901803,
      siteName: 'Dunkirk Depot',
      country: 'France',
      operationCodes: ['R12']
    }
    const FORM = {
      siteName: 'Ghent Yard',
      addressLine1: '5 Dock Road',
      townOrCity: 'Ghent',
      contactName: 'Els',
      contactEmail: 'els@ghent.example',
      contactPhone: '+32 9 123 45 67',
      country: 'Belgium',
      operationCodes: ['R12', 'R13']
    }

    test('the detail page offers Add, Remove, Undo and tags a site added in the response', async () => {
      load(
        queriedItem(
          {},
          {
            interimSites: [INTERIM, IN_RESPONSE],
            removedInterimSites: [REMOVED]
          }
        )
      )

      const { result } = await page.get(ITEM_URL)

      expect(result).toContain(`${RESPONSE}/interim-sites/new`)
      expect(result).toContain(`${RESPONSE}/interim-sites/901802/remove`)
      expect(result).toContain(
        `${RESPONSE}/interim-site-changes/${IN_RESPONSE.changeId}/remove`
      )
      expect(result).toContain(
        `${RESPONSE}/interim-site-changes/${IN_RESPONSE.changeId}`
      )
      expect(result).toContain(
        `data-testid="interim-site-${IN_RESPONSE.changeId}-state"`
      )
      expect(result).toContain('Dunkirk Depot')
      expect(result).toContain(
        `${RESPONSE}/interim-site-changes/${REMOVED.changeId}/undo`
      )
    })

    test.each([
      ['update-overseas-site', false],
      ['add-new-overseas-site', false]
    ])(
      'a registered-only %s has no add or remove links',
      async (changeType, selected) => {
        load(queriedItem({ changeType, selected }))

        const { result } = await page.get(ITEM_URL)

        expect(result).not.toContain('add-interim-site-link')
        expect(result).not.toContain('/response/interim-sites/')
      }
    )

    test('the new interim site form takes country and recycling operations', async () => {
      load()

      const { result } = await page.get(`${RESPONSE}/interim-sites/new`)

      expect(result).toContain('data-testid="country-input"')
      expect(result).toContain('data-testid="operation-R13"')
    })

    test('POST a new interim site adds it to the item', async () => {
      load()

      const response = await post(`${RESPONSE}/interim-sites/new`, FORM)

      expect(postSpy).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/interim-sites`,
        expect.objectContaining({
          siteName: 'Ghent Yard',
          country: 'Belgium',
          operationCodes: ['R12', 'R13']
        })
      )
      expect(response.headers.location).toBe(ITEM_URL)
    })

    test('POST a new interim site without a country shows the error', async () => {
      load()

      const response = await post(`${RESPONSE}/interim-sites/new`, {
        ...FORM,
        country: ''
      })

      expect(response.statusCode).toBe(statusCodes.badRequest)
      expect(postSpy).not.toHaveBeenCalled()
    })

    test('POST a change to an existing interim site keeps its country and operations', async () => {
      load()

      const response = await post(`${RESPONSE}/interim-sites/901802`, FORM)

      expect(patch).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/interim-sites/901802/answers`,
        expect.objectContaining({
          country: INTERIM.country,
          operationCodes: INTERIM.operationCodes
        })
      )
      expect(response.headers.location).toBe(ITEM_URL)
    })

    test('POST a change to a site added in the response patches it by change id', async () => {
      load(queriedItem({}, { interimSites: [INTERIM, IN_RESPONSE] }))

      await post(
        `${RESPONSE}/interim-site-changes/${IN_RESPONSE.changeId}`,
        FORM
      )

      expect(patch).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/interim-sites/${IN_RESPONSE.changeId}/answers`,
        expect.objectContaining({
          siteName: 'Ghent Yard',
          country: 'Belgium',
          operationCodes: ['R12', 'R13']
        })
      )
    })

    test('POST a change to a submitted addition keeps its country and operations', async () => {
      load(queriedItem({}, { interimSites: [INTERIM, ADDED_INTERIM] }))

      await post(`${RESPONSE}/interim-site-changes/${ADDED_CHANGE_ID}`, {
        ...FORM,
        country: 'France',
        operationCodes: ['R13']
      })

      expect(patch).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/interim-sites/${ADDED_CHANGE_ID}/answers`,
        expect.objectContaining({
          country: 'Belgium',
          operationCodes: ['R12']
        })
      )
    })

    test('POST remove deletes an existing interim site', async () => {
      load()
      const del = vi.spyOn(apiClient, 'delete').mockResolvedValue({})

      const response = await post(`${RESPONSE}/interim-sites/901802/remove`)

      expect(del).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/interim-sites/901802`
      )
      expect(response.headers.location).toBe(ITEM_URL)
    })

    test('POST remove and undo delete a change by its id', async () => {
      load(queriedItem({}, { interimSites: [INTERIM, IN_RESPONSE] }))
      const del = vi.spyOn(apiClient, 'delete').mockResolvedValue({})

      await post(
        `${RESPONSE}/interim-site-changes/${IN_RESPONSE.changeId}/remove`
      )
      await post(`${RESPONSE}/interim-site-changes/${REMOVED.changeId}/undo`)

      expect(del).toHaveBeenNthCalledWith(
        1,
        `${CHANGES}/items/${ITEM_ID}/interim-sites/${IN_RESPONSE.changeId}`
      )
      expect(del).toHaveBeenNthCalledWith(
        2,
        `${CHANGES}/items/${ITEM_ID}/interim-sites/${REMOVED.changeId}`
      )
    })

    test('an item that is no longer Queried is refused with a message on its page', async () => {
      load()
      vi.spyOn(apiClient, 'delete').mockRejectedValue(
        apiError(statusCodes.conflict)
      )

      const response = await post(`${RESPONSE}/interim-sites/901802/remove`)

      expect(response.headers.location).toBe(ITEM_URL)
    })

    test('a registered-only type is sent back to the item page', async () => {
      load(queriedItem({ changeType: 'update-overseas-site', selected: false }))

      const response = await page.get(`${RESPONSE}/interim-sites/new`)

      expect(response.headers.location).toBe(ITEM_URL)
    })
  })

  describe('the BES evidence page', () => {
    test('lists the files from before the query without a remove button', async () => {
      load()

      const { result } = await page.get(`${ITEM_URL}/bes-evidence`)

      expect(result).toContain('data-testid="bes-file-old-file"')
      expect(result).not.toContain('remove-file-old-file')
      expect(result).toContain('data-testid="remove-file-new-file"')
    })

    test('removing a new file calls the backend and returns to the page', async () => {
      load()
      const del = vi.spyOn(apiClient, 'delete').mockResolvedValue({})

      const response = await post(`${ITEM_URL}/bes-evidence/new-file/delete`)

      expect(del).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/bes-evidence/files/new-file`
      )
      expect(response.headers.location).toBe(`${ITEM_URL}/bes-evidence`)
    })

    test('a file from before the query stays, whatever the backend says', async () => {
      load()
      vi.spyOn(apiClient, 'delete').mockRejectedValue(
        Object.assign(new Error('422'), { status: 422 })
      )

      const response = await post(`${ITEM_URL}/bes-evidence/old-file/delete`)

      expect(response.statusCode).toBe(statusCodes.redirect)
    })

    test('the status page without an upload keeps the Welsh prefix', async () => {
      load()

      const response = await page.get(`/cy${ITEM_URL}/bes-evidence/status`)

      expect(response.headers.location).toBe(
        `/cy${MANAGE_URL}/change-requests/${ITEM_ID}/bes-evidence`
      )
    })

    test('the status page without an upload goes back to the upload page', async () => {
      load()

      const response = await page.get(`${ITEM_URL}/bes-evidence/status`)

      expect(response.headers.location).toBe(
        `${MANAGE_URL}/change-requests/${ITEM_ID}/bes-evidence`
      )
    })
  })

  describe('uploading BES evidence', () => {
    const BES = `${ITEM_URL}/bes-evidence`
    const boundary = 'respond-bes-boundary'
    const CRLF = '\r\n'

    const multipart = ({
      filename = 'evidence.pdf',
      fields = {
        validFromDay: '1',
        validFromMonth: '11',
        validFromYear: '2026',
        validToDay: '30',
        validToMonth: '11',
        validToYear: '2027'
      }
    } = {}) => {
      const parts = []
      if (filename) {
        parts.push(
          `--${boundary}${CRLF}Content-Disposition: form-data; name="file"; filename="${filename}"${CRLF}Content-Type: application/pdf${CRLF}${CRLF}content${CRLF}`
        )
      } else {
        parts.push(
          `--${boundary}${CRLF}Content-Disposition: form-data; name="file"; filename=""${CRLF}Content-Type: application/octet-stream${CRLF}${CRLF}${CRLF}`
        )
      }
      for (const [name, value] of Object.entries(fields)) {
        parts.push(
          `--${boundary}${CRLF}Content-Disposition: form-data; name="${name}"${CRLF}${CRLF}${value}${CRLF}`
        )
      }
      parts.push(`--${boundary}--${CRLF}`)
      return Buffer.from(parts.join(''))
    }

    const upload = (options) =>
      page.server.inject({
        method: 'POST',
        url: BES,
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`
        },
        payload: multipart(options)
      })

    beforeEach(() => {
      vi.mocked(initUpload).mockReset().mockResolvedValue({
        fileUploadId: 'upload-1',
        uploadUrl: 'http://cdp/upload/upload-1',
        statusUrl: 'http://cdp/status/upload-1'
      })
      vi.mocked(proxyUploadToCdp).mockReset().mockResolvedValue()
    })

    test('GET shows a rejected upload from the query string', async () => {
      load()

      const { statusCode } = await page.get(`${BES}?uploadError=virus`)

      expect(statusCode).toBe(statusCodes.ok)
    })

    test('GET shows an error for a failed upload', async () => {
      load()

      const { result } = await page.get(`${BES}?reason=uploadFailed`)

      expect(result).toContain('data-testid="file-error"')
      expect(result).toContain('aria-describedby="file-error"')
    })

    test('POST with no file shows the error', async () => {
      load()

      const { statusCode, result } = await upload({ filename: '' })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(result).toContain('data-testid="file-error"')
      expect(initUpload).not.toHaveBeenCalled()
    })

    test('POST with a disallowed file type shows the error', async () => {
      load()

      const { statusCode } = await upload({ filename: 'malware.exe' })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(initUpload).not.toHaveBeenCalled()
    })

    test('POST with a filename already used shows the error', async () => {
      load()

      const { statusCode } = await upload({ filename: 'old.pdf' })

      expect(statusCode).toBe(statusCodes.badRequest)
    })

    test('POST with no valid from date shows the error', async () => {
      load()

      const { statusCode } = await upload({ fields: {} })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(initUpload).not.toHaveBeenCalled()
    })

    test('POST with an invalid valid to date shows the error', async () => {
      load()

      const { statusCode } = await upload({
        fields: {
          validFromDay: '1',
          validFromMonth: '11',
          validFromYear: '2026',
          validToDay: '1',
          validToMonth: '1',
          validToYear: '2020'
        }
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(initUpload).not.toHaveBeenCalled()
    })

    test('POST starts the upload and goes to the status page', async () => {
      load()

      const response = await upload()

      expect(initUpload).toHaveBeenCalledWith(
        expect.objectContaining({
          s3Path: expect.stringContaining(ITEM_ID)
        })
      )
      expect(proxyUploadToCdp).toHaveBeenCalled()
      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(response.headers.location).toBe(`${BES}/status`)
    })

    test('POST shows an error when the upload cannot be started', async () => {
      load()
      vi.mocked(initUpload).mockRejectedValue(new Error('cdp down'))

      const { statusCode } = await upload()

      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    describe('the status page', () => {
      const startUpload = async () => {
        const response = await upload()
        return response.headers['set-cookie']
          ?.map((c) => c.split(';')[0])
          .join('; ')
      }
      const getStatus = (cookie) =>
        page.server.inject({
          method: 'GET',
          url: `${BES}/status`,
          headers: { cookie }
        })
      const withStatus = (status) => {
        const original = apiClient.get.getMockImplementation()
        vi.spyOn(apiClient, 'get').mockImplementation((path, ...rest) =>
          path.includes('/status/upload-1')
            ? Promise.resolve(status)
            : original(path, ...rest)
        )
      }

      test('shows the progress page while the file is processing', async () => {
        load()
        const cookie = await startUpload()
        withStatus({ uploadStatus: 'pending', processingStatus: 'scanning' })

        const { statusCode } = await getStatus(cookie)

        expect(statusCode).toBe(statusCodes.ok)
      })

      test('saves a ready file and returns to the detail page', async () => {
        load()
        const cookie = await startUpload()
        withStatus({ uploadStatus: 'ready', form: { file: {} } })

        const response = await getStatus(cookie)

        expect(postSpy).toHaveBeenCalledWith(
          `${CHANGES}/items/${ITEM_ID}/bes-evidence/files`,
          expect.objectContaining({ fileUploadId: 'upload-1' })
        )
        expect(response.headers.location).toBe(ITEM_URL)
      })

      test('goes back to the upload page for a file the scan rejected', async () => {
        load()
        const cookie = await startUpload()
        withStatus({
          uploadStatus: 'ready',
          form: { file: { hasError: true } }
        })

        const response = await getStatus(cookie)

        expect(response.headers.location).toBe(`${BES}?reason=uploadFailed`)
        expect(postSpy).not.toHaveBeenCalled()
      })

      test('goes back to the upload page when the backend refuses the file', async () => {
        load()
        const cookie = await startUpload()
        withStatus({ uploadStatus: 'ready', form: { file: {} } })
        postSpy.mockRejectedValue(
          Object.assign(new Error('boom'), { status: 500 })
        )

        const response = await getStatus(cookie)

        expect(response.statusCode).toBe(statusCodes.redirect)
        expect(response.headers.location).toBe(`${BES}?reason=uploadFailed`)
      })
    })

    test('removing a file shows an error when the backend fails', async () => {
      load()
      vi.spyOn(apiClient, 'delete').mockRejectedValue(
        Object.assign(new Error('500'), { status: 500 })
      )

      const { statusCode } = await post(`${BES}/new-file/delete`)

      expect(statusCode).toBe(statusCodes.internalServerError)
    })
  })

  describe('the declaration', () => {
    const DECLARATION = `${ITEM_URL}/declaration`
    const details = { fullName: 'Sam Patel', jobTitle: 'Director' }

    test('GET shows the declaration', async () => {
      load()

      const { statusCode, result } = await page.get(DECLARATION)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="full-name-input"')
      expect(result).toContain('Confirm and submit')
    })

    test('GET goes back to the detail page while required BES evidence is missing', async () => {
      load(queriedItem({ missingFields: ['besEvidence'] }))

      const response = await page.get(DECLARATION)

      expect(response.headers.location).toBe(ITEM_URL)
    })

    test('POST without the declaration shows the errors', async () => {
      load()

      const { statusCode } = await post(DECLARATION, { fullName: '' })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(postSpy).not.toHaveBeenCalled()
    })

    test('POST resubmits the item and returns to the manage page', async () => {
      load()

      const response = await post(DECLARATION, details)

      expect(postSpy).toHaveBeenCalledWith(
        `${CHANGES}/items/${ITEM_ID}/resubmit`,
        expect.objectContaining(details),
        { timeout: 20000 }
      )
      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(response.headers.location).toBe(MANAGE_URL)
    })

    test('the manage page then shows the Application updated banner', async () => {
      load()
      const response = await post(DECLARATION, details)
      const cookie = response.headers['set-cookie']
        ?.map((c) => c.split(';')[0])
        .join('; ')

      const { result } = await page.server.inject({
        method: 'GET',
        url: MANAGE_URL,
        headers: { cookie }
      })

      expect(result).toContain('Application updated')
    })

    test('a 422 (nothing changed) returns to the detail page with the reason', async () => {
      load()
      postSpy.mockRejectedValue(
        Object.assign(new Error('422'), { status: 422 })
      )

      const response = await post(DECLARATION, details)

      expect(response.headers.location).toBe(ITEM_URL)
    })

    // RA-884: the regulator's determination closed the query while the
    // declaration was open, so the backend refuses the reply.
    test('a 409 returns to the detail page with the not-queried message', async () => {
      load()
      postSpy.mockRejectedValue(apiError(statusCodes.conflict))

      const response = await post(DECLARATION, details)

      expect(response.headers.location).toBe(ITEM_URL)
      const { result } = await itemPageAfter(
        response,
        queriedItem({ status: 'DulyMade' })
      )
      expect(result).toContain('data-testid="error-summary-link"')
      expect(result).toContain(NOT_QUERIED)
    })

    test('a backend failure keeps the declaration with an error', async () => {
      load()
      postSpy.mockRejectedValue(
        Object.assign(new Error('503'), { status: 503 })
      )

      const { statusCode } = await post(DECLARATION, details)

      expect(statusCode).toBe(statusCodes.internalServerError)
    })

    test('saving and coming back later does not resubmit', async () => {
      load()

      const response = await post(DECLARATION, {
        ...details,
        submitAction: 'saveAndComeLater'
      })

      expect(response.headers.location).toBe(ITEM_URL)
      expect(postSpy).not.toHaveBeenCalled()
    })
  })
  describe('pages that cannot be shown', () => {
    const BES = `${ITEM_URL}/bes-evidence`
    const INTERIM_URL = `${ITEM_URL}/interim-sites/901802`

    test.each([
      ['GET', BES],
      ['POST', `${BES}/new-file/delete`],
      ['GET', `${ITEM_URL}/declaration`],
      ['POST', `${ITEM_URL}/declaration`],
      ['GET', INTERIM_URL],
      ['GET', `${INTERIM_URL}/site-name`]
    ])(
      '%s %s goes back to the detail page once the item is no longer Queried',
      async (method, url) => {
        load(queriedItem({ status: 'Updated' }))

        const response = await page.server.inject({ method, url, payload: {} })

        expect(response.statusCode).toBe(statusCodes.redirect)
        expect(response.headers.location).toBe(ITEM_URL)
      }
    )

    // RA-884: a determination closed the query (DulyMade), or the item has
    // since been decided or withdrawn, so a reply gets the not-queried message.
    test.each(['DulyMade', 'Approved', 'Rejected', 'Withdrawn'])(
      'a reply once the query is closed (%s) goes back with the not-queried message',
      async (status) => {
        load(queriedItem({ status }))

        const response = await post(`${ITEM_URL}/declaration`, {
          fullName: 'Sam Patel',
          jobTitle: 'Director'
        })

        expect(response.headers.location).toBe(ITEM_URL)
        expect(postSpy).not.toHaveBeenCalled()
        const { result } = await itemPageAfter(
          response,
          queriedItem({ status })
        )
        expect(result).toContain(NOT_QUERIED)
      }
    )

    test('a step page once the query is closed goes back with the not-queried message', async () => {
      load(queriedItem({ status: 'DulyMade' }))

      const response = await page.get(`${ITEM_URL}/site-name`)

      expect(response.headers.location).toBe(ITEM_URL)
      const { result } = await itemPageAfter(
        response,
        queriedItem({ status: 'DulyMade' })
      )
      expect(result).toContain(NOT_QUERIED)
    })

    test("the operator's own reply (Updated) goes back without the message", async () => {
      load(queriedItem({ status: 'Updated' }))

      const response = await post(`${ITEM_URL}/declaration`, {
        fullName: 'Sam Patel',
        jobTitle: 'Director'
      })

      expect(response.headers.location).toBe(ITEM_URL)
      const { result } = await itemPageAfter(
        response,
        queriedItem({ status: 'Updated' })
      )
      expect(result).not.toContain(NOT_QUERIED)
    })

    test('the BES status page goes back to the detail page once the item is no longer Queried', async () => {
      load()
      vi.mocked(initUpload).mockResolvedValue({
        fileUploadId: 'upload-1',
        uploadUrl: 'http://cdp/upload/upload-1',
        statusUrl: 'http://cdp/status/upload-1'
      })
      vi.mocked(proxyUploadToCdp).mockResolvedValue()
      const boundary = 'status-boundary'
      const field = (name, value) =>
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
      const started = await page.server.inject({
        method: 'POST',
        url: BES,
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`
        },
        payload: Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.pdf"\r\nContent-Type: application/pdf\r\n\r\ncontent\r\n` +
            field('validFromDay', '1') +
            field('validFromMonth', '11') +
            field('validFromYear', '2026') +
            `--${boundary}--\r\n`
        )
      })
      const cookie = started.headers['set-cookie']
        ?.map((c) => c.split(';')[0])
        .join('; ')
      load(queriedItem({ status: 'Updated' }))

      const response = await page.server.inject({
        method: 'GET',
        url: `${BES}/status`,
        headers: { cookie }
      })

      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(response.headers.location).toBe(ITEM_URL)
    })

    test('is a 404 for a registration-only operator', async () => {
      mockManageGets([], registrationOnlyExporter, viewWith(queriedItem()))

      const { statusCode } = await page.get(`${ITEM_URL}/site-name`)

      expect(statusCode).toBe(statusCodes.notFound)
    })

    test('shows the service problem page when the changes cannot be loaded', async () => {
      mockManageGets(
        [app],
        undefined,
        apiError(statusCodes.internalServerError)
      )

      const { statusCode } = await page.get(`${ITEM_URL}/site-name`)

      expect(statusCode).not.toBe(statusCodes.ok)
    })
  })

  describe('the remaining step pages', () => {
    const INTERIM_URL = `${ITEM_URL}/interim-sites/901802`

    test.each([
      `${ITEM_URL}/contact-details`,
      `${ITEM_URL}/rejected-loads`,
      `${INTERIM_URL}/site-name`,
      `${INTERIM_URL}/location`,
      `${INTERIM_URL}/contact-details`
    ])('GET %s shows the current values', async (url) => {
      load()

      const { statusCode } = await page.get(url)

      expect(statusCode).toBe(statusCodes.ok)
    })

    test('POST a blank interim name shows the error without patching', async () => {
      load()

      const { statusCode } = await post(`${INTERIM_URL}/site-name`, {
        siteName: ''
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(patch).not.toHaveBeenCalled()
    })

    test('POST an interim name that is too long shows the error', async () => {
      load()

      const { statusCode } = await post(`${INTERIM_URL}/site-name`, {
        siteName: 'x'.repeat(500)
      })

      expect(statusCode).toBe(statusCodes.badRequest)
    })

    test('POST an interim address with the required lines blank shows the errors', async () => {
      load()

      const { statusCode } = await post(`${INTERIM_URL}/location`, {
        addressLine1: '',
        townOrCity: ''
      })

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(patch).not.toHaveBeenCalled()
    })

    test('POST an interim address with a line that is too long shows the error', async () => {
      load()

      const { statusCode } = await post(`${INTERIM_URL}/location`, {
        addressLine1: '1 Quay Street',
        townOrCity: 'Calais',
        postcode: 'x'.repeat(500)
      })

      expect(statusCode).toBe(statusCodes.badRequest)
    })

    test('the detail page shows the repatriated loads answer the item has given', async () => {
      load(
        queriedItem({
          effective: {
            country: 'Netherlands',
            rejectedLoadsArrangements: 'Sent back by rail'
          }
        })
      )

      const { result } = await page.get(ITEM_URL)

      expect(result).toContain('Sent back by rail')
    })
  })

  describe('BES evidence limits', () => {
    const BES = `${ITEM_URL}/bes-evidence`
    const boundary = 'limits'
    const upload = (size = 10) =>
      page.server.inject({
        method: 'POST',
        url: BES,
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`
        },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="fresh.pdf"\r\nContent-Type: application/pdf\r\n\r\n`
          ),
          Buffer.alloc(size, 'a'),
          Buffer.from(`\r\n--${boundary}--\r\n`)
        ])
      })

    test('POST with too many files already held shows the error', async () => {
      const held = Array.from({ length: 10 }, (_, index) => ({
        fileId: `held-${index}`,
        filename: `held-${index}.pdf`
      }))
      const view = viewWith(queriedItem())
      mockManageGets([app], undefined, {
        ...view,
        sites: [
          {
            ...view.sites[0],
            site: { ...SITE, besEvidence: { besEvidenceUploads: held } }
          }
        ]
      })

      const { statusCode } = await upload()

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(initUpload).not.toHaveBeenCalled()
    })

    test('POST with a file that is too large shows the error', async () => {
      load()

      const { statusCode } = await upload(20 * 1024 * 1024 + 1)

      expect(statusCode).toBe(statusCodes.badRequest)
      expect(initUpload).not.toHaveBeenCalled()
    })
  })

  // RA-935: an approved ORS imported without Basel codes, recycling
  // operations or (steel/aluminium) conditions of export has them added in the
  // response, while the ORS holds none (the backend lists them editable).
  describe('answers the approved ORS lacks (RA-935)', () => {
    const lackingItem = (extra = {}, queryExtra = {}) =>
      queriedItem(
        {
          changeType: 'update-overseas-site',
          selected: true,
          interimSiteChanges: [],
          effective: {
            country: 'Netherlands',
            coordinates: '51.9, 4.4',
            operationCodes: ['R3']
          },
          missingFields: ['baselCodes'],
          isComplete: false,
          ...extra
        },
        { editableFields: [...EDITABLE, 'baselCodes'], ...queryExtra }
      )

    describe('the detail page', () => {
      test('a missing answer the query leaves open has a Change link and the Missing information tag', async () => {
        load(lackingItem())

        const { result } = await page.get(ITEM_URL)

        expect(result).toContain('data-testid="row-basel-codes-missing"')
        expect(result).toContain('Missing information')
        expect(result).toContain(
          `href="${ITEM_URL}/basel-codes" data-testid="row-basel-codes-action"`
        )
        // R-codes held by the ORS: shown, no link, no tag.
        expect(result).toMatch(
          /data-testid="row-recycling-operation-value">\s*R3\s*</
        )
        expect(result).not.toContain('row-recycling-operation-action')
        expect(result).not.toContain('row-recycling-operation-missing')
      })
    })

    describe('the recycling operations page', () => {
      const RCODES = `${ITEM_URL}/recycling-operation`
      const noCodes = (extra = {}) =>
        lackingItem(
          {
            effective: { country: 'Netherlands' },
            missingFields: ['operationCodes'],
            ...extra
          },
          { editableFields: [...EDITABLE, 'operationCodes'] }
        )

      test('the detail page links to it and tags it missing', async () => {
        load(noCodes())

        const { result } = await page.get(ITEM_URL)

        expect(result).toContain(
          'data-testid="row-recycling-operation-missing"'
        )
        expect(result).toContain(`href="${RCODES}"`)
      })

      test('GET shows the material’s codes', async () => {
        load(noCodes())

        const { statusCode, result } = await page.get(RCODES)

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="option-R3"')
      })

      test('POST patches the codes and returns with the banner', async () => {
        load(noCodes())

        const response = await post(RCODES, {
          recyclingOperationCodes: ['R3', 'R13']
        })

        expect(patch).toHaveBeenCalledWith(
          `${CHANGES}/items/${ITEM_ID}/answers`,
          { operationCodes: ['R3', 'R13'] }
        )
        expect(response.headers.location).toBe(ITEM_URL)
        const { result } = await itemPageAfter(response, noCodes())
        expect(result).toContain('Recycling operations updated')
      })

      test('POST with none chosen shows the error without patching', async () => {
        load(noCodes())

        const { statusCode } = await post(RCODES, {})

        expect(statusCode).toBe(statusCodes.badRequest)
        expect(patch).not.toHaveBeenCalled()
      })
    })

    // Asked of steel and aluminium only.
    describe('the conditions of export page', () => {
      const STEEL_ITEM_URL = ITEM_URL.replace('/Plastic/', '/Steel/')
      const COE = `${STEEL_ITEM_URL}/conditions-of-export`
      const noConditions = () =>
        lackingItem(
          { missingFields: ['conditionsOfExport'] },
          { editableFields: [...EDITABLE, 'conditionsOfExport'] }
        )
      const loadSteel = (item) =>
        mockManageGets(
          [makeManageApp({ material: 'steel' })],
          undefined,
          viewWith(item)
        )

      test('the detail page links to it and tags it missing for steel', async () => {
        loadSteel(noConditions())

        const { result } = await page.get(STEEL_ITEM_URL)

        expect(result).toContain(
          'data-testid="row-conditions-of-export-missing"'
        )
        expect(result).toContain(`href="${COE}"`)
      })

      test('POST patches the answer and returns with the banner', async () => {
        loadSteel(noConditions())

        const response = await post(COE, { conditionsOfExport: 'no' })

        expect(patch).toHaveBeenCalledWith(
          `${CHANGES}/items/${ITEM_ID}/answers`,
          { conditionsOfExport: false }
        )
        expect(response.headers.location).toBe(STEEL_ITEM_URL)
      })

      test('POST with no answer shows the error without patching', async () => {
        loadSteel(noConditions())

        const { statusCode } = await post(COE, {})

        expect(statusCode).toBe(statusCodes.badRequest)
        expect(patch).not.toHaveBeenCalled()
      })

      test('is not asked of plastic', async () => {
        load(noConditions())

        const detail = await page.get(ITEM_URL)
        const response = await page.get(`${ITEM_URL}/conditions-of-export`)

        expect(detail.result).not.toContain('row-conditions-of-export')
        expect(response.headers.location).toBe(ITEM_URL)
      })
    })

    describe('the declaration', () => {
      const DECLARATION = `${ITEM_URL}/declaration`
      const details = { fullName: 'Sam Patel', jobTitle: 'Director' }
      const MISSING = 'Add the missing information before you continue.'

      test.each(['GET', 'POST'])(
        '%s goes back to the detail page while an answer is missing',
        async (method) => {
          load(lackingItem())

          const response = await page.server.inject({
            method,
            url: DECLARATION,
            payload: method === 'POST' ? details : undefined
          })

          expect(response.headers.location).toBe(ITEM_URL)
          expect(postSpy).not.toHaveBeenCalled()
          const { result } = await itemPageAfter(response, lackingItem())
          expect(result).toContain('data-testid="error-summary-link"')
          expect(result).toContain(MISSING)
        }
      )

      // The query leaves it closed, so the response cannot add it.
      test('a missing answer the query leaves closed does not hold it up', async () => {
        load(lackingItem({}, { editableFields: EDITABLE }))

        const { statusCode } = await page.get(DECLARATION)

        expect(statusCode).toBe(statusCodes.ok)
      })

      test('a 422 for a missing answer returns to the detail page saying so', async () => {
        load(lackingItem({ missingFields: [] }))
        postSpy.mockRejectedValue(
          Object.assign(new Error('422'), {
            status: 422,
            response: JSON.stringify({
              errors: { baselCodes: ['Enter the Basel convention codes'] }
            })
          })
        )

        const response = await post(DECLARATION, details)

        expect(response.headers.location).toBe(ITEM_URL)
        const { result } = await itemPageAfter(response, lackingItem())
        expect(result).toContain(MISSING)
        expect(result).not.toContain('Change at least one detail')
      })
    })
    describe('the Basel convention codes page', () => {
      const BASEL = `${ITEM_URL}/basel-codes`

      test('GET shows the add-ORS Basel page, back to the detail page', async () => {
        load(lackingItem())

        const { statusCode, result } = await page.get(BASEL)

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="basel-code-1-input"')
        expect(result).toContain(
          `href="${ITEM_URL}" class="govuk-link" data-testid="cancel-link"`
        )
      })

      test('POST patches the codes and returns to the detail page with the banner', async () => {
        load(lackingItem())

        const response = await post(BASEL, {
          visibleCount: '2',
          'code-0': ' b3011 ',
          'code-1': 'A1181'
        })

        expect(patch).toHaveBeenCalledWith(
          `${CHANGES}/items/${ITEM_ID}/answers`,
          { baselCodes: ['B3011', 'A1181'] }
        )
        expect(response.headers.location).toBe(ITEM_URL)
        const { result } = await itemPageAfter(
          response,
          lackingItem({
            effective: {
              country: 'Netherlands',
              baselCodes: ['B3011', 'A1181']
            },
            missingFields: []
          })
        )
        expect(result).toContain('Basel convention codes updated')
        // Added, so no longer missing, but still changeable.
        expect(result).toMatch(
          /data-testid="row-basel-codes-value">\s*B3011, A1181\s*</
        )
        expect(result).not.toContain('row-basel-codes-missing')
        expect(result).toContain('data-testid="row-basel-codes-action"')
      })

      test('POST adding a code shows the page again with another box, saving nothing', async () => {
        load(lackingItem())

        const { statusCode, result } = await post(BASEL, {
          visibleCount: '1',
          'code-0': 'B3011',
          action: 'addCode'
        })

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="basel-code-2-input"')
        expect(patch).not.toHaveBeenCalled()
      })

      test('POST an unknown code shows the error without patching', async () => {
        load(lackingItem())

        const { statusCode } = await post(BASEL, {
          visibleCount: '1',
          'code-0': 'NOTACODE'
        })

        expect(statusCode).toBe(statusCodes.badRequest)
        expect(patch).not.toHaveBeenCalled()
      })

      test('a backend 400 is shown on the page', async () => {
        load(lackingItem())
        patch.mockRejectedValue(
          Object.assign(new Error('400'), {
            status: 400,
            response: JSON.stringify({
              errors: { baselCodes: ['Those codes are not allowed'] }
            })
          })
        )

        const { statusCode, result } = await post(BASEL, {
          visibleCount: '1',
          'code-0': 'B3011'
        })

        expect(statusCode).toBe(statusCodes.badRequest)
        expect(result).toContain('Those codes are not allowed')
      })

      test('a backend 422 is shown on the page with its status', async () => {
        load(lackingItem())
        patch.mockRejectedValue(
          Object.assign(new Error('422'), {
            status: 422,
            response: JSON.stringify({
              errors: { baselCodes: ['The site already holds Basel codes'] }
            })
          })
        )

        const { statusCode, result } = await post(BASEL, {
          visibleCount: '1',
          'code-0': 'B3011'
        })

        expect(statusCode).toBe(statusCodes.unprocessableEntity)
        expect(result).toContain('The site already holds Basel codes')
      })

      test('a backend 409 returns to the detail page', async () => {
        load(lackingItem())
        patch.mockRejectedValue(apiError(statusCodes.conflict))

        const response = await post(BASEL, {
          visibleCount: '1',
          'code-0': 'B3011'
        })

        expect(response.headers.location).toBe(ITEM_URL)
      })

      // The ORS holds Basel codes, so the backend leaves them locked.
      test.each(['GET', 'POST'])(
        '%s goes back to the detail page when the query leaves them closed',
        async (method) => {
          load(lackingItem({ missingFields: [] }, { editableFields: EDITABLE }))

          const response = await page.server.inject({
            method,
            url: BASEL,
            payload: method === 'POST' ? { 'code-0': 'B3011' } : undefined
          })

          expect(response.headers.location).toBe(ITEM_URL)
          expect(patch).not.toHaveBeenCalled()
        }
      )
    })
  })
})

// A new ORS isn't on an accreditation until it is granted, so
// its query is answered on the registration's item routes, from the item's own
// answers, and a registration-only operator can answer one too.
describe('responding to a queried new ORS (RA-667)', () => {
  const page = setupManagePageServer()
  const post = (url, payload = {}) =>
    page.server.inject({ method: 'POST', url, payload })
  const REGISTRATION =
    '/api/v1/accreditation-changes/reex-org-123/registrations/REG001/Plastic'

  let patch
  let postSpy
  let del

  beforeEach(() => {
    patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
    postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({})
    del = vi.spyOn(apiClient, 'delete').mockResolvedValue({})
  })

  const newOrsItem = ({ selected = true, ...extra } = {}) =>
    queriedItem(
      {
        changeType: 'add-new-overseas-site',
        siteId: -1,
        orsId: '016',
        siteName: 'Lisbon Plastics',
        selected,
        answers: {
          siteName: 'Lisbon Plastics',
          addressLine1: '1 Rua Nova',
          townOrCity: 'Lisbon',
          country: 'India',
          contactName: 'Ana Silva'
        },
        effective: {
          siteName: 'Lisbon Plastics',
          addressLine1: '1 Rua Nova',
          townOrCity: 'Lisbon',
          country: 'India',
          contactName: 'Ana Silva'
        },
        ...extra
      },
      {
        editableFields: selected
          ? EDITABLE
          : EDITABLE.filter(
              (f) => f !== 'rejectedLoadsArrangements' && f !== 'besEvidence'
            ),
        interimSites: selected ? [ADDED_INTERIM] : []
      }
    )

  const newOrsView = (item) => ({ ...viewWith(item), sites: [] })

  const loadAccredited = (item = newOrsItem()) =>
    mockManageGets([app], undefined, newOrsView(item))

  const loadRegistrationOnly = (item = newOrsItem({ selected: false })) =>
    mockManageGets([], registrationOnlyExporter, newOrsView(item))

  test('the detail page offers Change links for the new ORS and the interim site it adds', async () => {
    loadAccredited()

    const { result } = await page.get(ITEM_URL)

    expect(result).toContain('data-testid="row-site-name-action"')
    expect(result).toContain(`${ITEM_URL}/interim-sites/${ADDED_CHANGE_ID}`)
    expect(result).toContain('data-testid="save-and-continue-button"')
  })

  test("the name page shows the new ORS's own name", async () => {
    loadAccredited()

    const { result } = await page.get(`${ITEM_URL}/site-name`)

    expect(result).toContain('value="Lisbon Plastics"')
  })

  test("POST the name patches the item on the registration's routes", async () => {
    loadAccredited()

    const response = await post(`${ITEM_URL}/site-name`, {
      siteName: 'Lisbon Recycling'
    })

    expect(patch).toHaveBeenCalledWith(
      `${REGISTRATION}/items/${ITEM_ID}/answers`,
      { siteName: 'Lisbon Recycling' }
    )
    expect(response.headers.location).toBe(ITEM_URL)
  })

  test("POST an added interim site's name patches it by its change id", async () => {
    loadAccredited()

    await post(`${ITEM_URL}/interim-sites/${ADDED_CHANGE_ID}/site-name`, {
      siteName: 'Antwerp Depot'
    })

    expect(patch).toHaveBeenCalledWith(
      `${REGISTRATION}/items/${ITEM_ID}/interim-sites/${ADDED_CHANGE_ID}/answers`,
      { siteName: 'Antwerp Depot' }
    )
  })

  test("removing a new BES file deletes it on the registration's routes", async () => {
    loadAccredited()

    await post(`${ITEM_URL}/bes-evidence/new-file/delete`)

    expect(del).toHaveBeenCalledWith(
      `${REGISTRATION}/items/${ITEM_ID}/bes-evidence/files/new-file`
    )
  })

  test("the declaration resubmits on the registration's routes", async () => {
    loadAccredited()

    const response = await post(`${ITEM_URL}/declaration`, {
      fullName: 'Jane Smith',
      jobTitle: 'Director',
      declaration: 'confirmed'
    })

    expect(postSpy).toHaveBeenCalledWith(
      `${REGISTRATION}/items/${ITEM_ID}/resubmit`,
      expect.objectContaining({ fullName: 'Jane Smith' }),
      { timeout: 20000 }
    )
    expect(response.statusCode).toBe(statusCodes.redirect)
  })

  test('a registration-only operator can answer a query on a new registered ORS', async () => {
    loadRegistrationOnly()

    const detail = await page.get(ITEM_URL)
    await post(`${ITEM_URL}/site-name`, { siteName: 'Lisbon Recycling' })

    expect(detail.result).toContain('data-testid="row-site-name-action"')
    expect(detail.result).not.toContain(
      'data-testid="row-repatriated-loads-action"'
    )
    expect(patch).toHaveBeenCalledWith(
      `${REGISTRATION}/items/${ITEM_ID}/answers`,
      { siteName: 'Lisbon Recycling' }
    )
  })

  // And resubmits it, with no BES step to pass.
  test('a registration-only operator resubmits a new registered ORS on the registration routes', async () => {
    loadRegistrationOnly()

    const declaration = await page.get(`${ITEM_URL}/declaration`)
    const response = await post(`${ITEM_URL}/declaration`, {
      fullName: 'Jane Smith',
      jobTitle: 'Director',
      declaration: 'confirmed'
    })

    expect(declaration.statusCode).toBe(statusCodes.ok)
    expect(postSpy).toHaveBeenCalledWith(
      `${REGISTRATION}/items/${ITEM_ID}/resubmit`,
      expect.objectContaining({ fullName: 'Jane Smith' }),
      { timeout: 20000 }
    )
    expect(response.statusCode).toBe(statusCodes.redirect)
  })
})

// An update of a registered ORS is on the registration's draft, not an
// accreditation's, so its query is answered on the registration's item routes,
// over what the update proposes, and a registration-only operator can answer
// one. It has no rejected loads, BES evidence or interim sites.
describe('responding to a queried update of a registered ORS (RA-856)', () => {
  const page = setupManagePageServer()
  const post = (url, payload = {}) =>
    page.server.inject({ method: 'POST', url, payload })
  const REGISTRATION =
    '/api/v1/accreditation-changes/reex-org-123/registrations/REG001/Plastic'

  let patch
  let postSpy

  beforeEach(() => {
    patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({})
    postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({})
  })

  // The update proposes a new name; the operator's response changed the
  // contact, which is kept as an answer beside the proposal.
  const registeredUpdate = () =>
    queriedItem(
      {
        changeType: 'update-overseas-site',
        siteId: 4,
        orsId: '004',
        siteName: 'Porto Plastics',
        selected: false,
        proposed: {
          siteName: 'Porto Renamed',
          addressLine1: '1 Rua Nova',
          townOrCity: 'Porto',
          contactName: 'Rui Costa',
          contactEmail: 'rui@example.com',
          country: 'Portugal'
        },
        answers: { contactName: 'Marta Silva' },
        effective: {
          siteName: 'Porto Renamed',
          addressLine1: '1 Rua Nova',
          townOrCity: 'Porto',
          contactName: 'Marta Silva',
          contactEmail: 'rui@example.com',
          country: 'Portugal'
        }
      },
      {
        editableFields: EDITABLE.filter(
          (f) => f !== 'rejectedLoadsArrangements' && f !== 'besEvidence'
        ),
        interimSites: []
      }
    )

  const updateView = (item) => ({ ...viewWith(item), sites: [] })

  const loadRegistrationOnly = () =>
    mockManageGets([], registrationOnlyExporter, updateView(registeredUpdate()))

  const loadAccredited = () =>
    mockManageGets([app], undefined, updateView(registeredUpdate()))

  test('a registration-only operator sees the response over the proposal', async () => {
    loadRegistrationOnly()

    const { result } = await page.get(ITEM_URL)

    expect(result).toContain('Porto Renamed')
    expect(result).toContain('Marta Silva')
    expect(result).not.toContain('Rui Costa')
    expect(result).toContain('data-testid="row-site-name-action"')
    expect(result).not.toContain('data-testid="row-repatriated-loads-action"')
  })

  test("the name page offers what the update proposes, on the registration's routes", async () => {
    loadRegistrationOnly()

    const { result } = await page.get(`${ITEM_URL}/site-name`)
    await post(`${ITEM_URL}/site-name`, { siteName: 'Porto Recycling' })

    expect(result).toContain('value="Porto Renamed"')
    expect(patch).toHaveBeenCalledWith(
      `${REGISTRATION}/items/${ITEM_ID}/answers`,
      { siteName: 'Porto Recycling' }
    )
  })

  test("an operator with an accreditation answers it on the registration's routes too", async () => {
    loadAccredited()

    await post(`${ITEM_URL}/site-name`, { siteName: 'Porto Recycling' })

    expect(patch).toHaveBeenCalledWith(
      `${REGISTRATION}/items/${ITEM_ID}/answers`,
      { siteName: 'Porto Recycling' }
    )
  })

  test("the declaration resubmits on the registration's routes, with no BES step to pass", async () => {
    loadRegistrationOnly()

    const declaration = await page.get(`${ITEM_URL}/declaration`)
    const response = await post(`${ITEM_URL}/declaration`, {
      fullName: 'Jane Smith',
      jobTitle: 'Director',
      declaration: 'confirmed'
    })

    expect(declaration.statusCode).toBe(statusCodes.ok)
    expect(postSpy).toHaveBeenCalledWith(
      `${REGISTRATION}/items/${ITEM_ID}/resubmit`,
      expect.objectContaining({ fullName: 'Jane Smith' }),
      { timeout: 20000 }
    )
    expect(response.statusCode).toBe(statusCodes.redirect)
  })
})
