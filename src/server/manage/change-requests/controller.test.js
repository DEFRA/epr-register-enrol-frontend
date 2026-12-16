import { beforeEach, describe, test, expect, vi } from 'vitest'

import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { operatorCanAccessOrganisation } from '../../common/helpers/reex-organisation-service.js'
import { stubApiClient } from '../../common/stub-api-client.js'
import { persistentStubApiClient } from '../../common/persistentStubApiClient.js'
import {
  MANAGE_EXPORTER_ORG,
  MANAGE_EXPORTER_ORG_REPROCESSOR,
  NO_CHANGE_REQUESTS_ORG,
  REGISTRATION_ONLY_ORG,
  exporterRegistrationNumber,
  reprocessorRegistrationNumber
} from '../../common/constants/test-orgs.js'
import {
  MANAGE_REEX_ORG_ID as REEX_ORG_ID,
  MANAGE_REGISTRATION_ID as REGISTRATION_ID,
  MANAGE_REGISTRATION_NUMBER as REGISTRATION_NUMBER,
  MANAGE_MATERIAL as MATERIAL,
  MANAGE_CURRENT_YEAR as CURRENT_YEAR,
  MANAGE_URL,
  apiError,
  makeManageApp,
  mockManageGets,
  noChangeRequests,
  registrationOnlyExporter
} from '../../common/test-helpers/manage-api.js'
import { setupManagePageServer } from '../../common/test-helpers/manage-page.js'
import { currentYear } from '../../common/helpers/currentYear.js'
import { fetchPaymentStatuses } from '../helpers/payment-statuses.js'

vi.mock('../../common/helpers/reex-organisation-service.js', () => ({
  operatorCanAccessOrganisation: vi.fn()
}))

// The real payment statuses, which a test can replace once: a
// registration-only operator's are never read.
vi.mock('../helpers/payment-statuses.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    fetchPaymentStatuses: vi.fn((...args) =>
      actual.fetchPaymentStatuses(...args)
    )
  }
})

const PAGE_URL = `${MANAGE_URL}/change-requests`
// Read before any test spies on apiClient, which in tests is this same client.
const persistentGet = persistentStubApiClient.get
const WELSH_PAGE_URL = `/cy${PAGE_URL}`

const SUBMITTER = { fullName: 'Sam Patel', email: 'sam.patel@example.com' }

const accreditationSite = (siteId, siteName, addressLine1, country) => ({
  siteId,
  orsId: String(siteId).padStart(3, '0'),
  accreditationStatus: 'Approved',
  pendingRequestId: null,
  pendingRequestStatus: null,
  lockedFields: [],
  site: { siteId, siteName, addressLine1, country }
})

const orsItem = (itemId, siteId, siteName, changeType, status) => ({
  siteId,
  orsId: String(siteId).padStart(3, '0'),
  siteName,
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

const submittedRequest = (requestId, submittedAt, items) => ({
  requestId,
  changeType: 'add-overseas-site',
  status: 'Submitted',
  createdAt: submittedAt,
  updatedAt: submittedAt,
  submittedAt,
  submittedBy: SUBMITTER,
  // RA-875: Case Management's reference for the whole submission.
  submissionReference: submittedAt ? `SUB-${requestId}` : null,
  sites: items.sites ?? [],
  tonnageBandUpgrade: items.tonnage ?? null
})

const CURRENT_VIEW = {
  ...noChangeRequests,
  sites: [
    accreditationSite(1, 'Bharat Recycling', '1 Industrial Road', 'India'),
    accreditationSite(2, 'Paris Paper', '2 Rue du Port', 'France'),
    accreditationSite(3, 'Berlin Polymers', '3 Hafenstrasse', 'Germany'),
    accreditationSite(4, 'Dragon Plastics', '4 Harbour Way', 'Vietnam')
  ],
  requests: [
    {
      ...submittedRequest('draft', null, {
        sites: [
          {
            ...orsItem(
              'item-in-progress',
              4,
              'Dragon Plastics',
              'add-overseas-site',
              'InProgress'
            ),
            chargePence: 32800
          }
        ]
      }),
      charge: {
        chargeableSites: 1,
        chargePerSitePence: 32800,
        totalPence: 32800
      },
      status: 'InProgress',
      createdAt: '2027-05-01T09:00:00Z',
      updatedAt: '2027-05-02T09:00:00Z',
      submittedBy: null
    },
    submittedRequest('r4', '2027-04-15T09:00:00Z', {
      sites: [
        orsItem(
          'item-updated',
          3,
          'Berlin Polymers',
          'update-overseas-site',
          'Updated'
        )
      ]
    }),
    submittedRequest('r3', '2027-04-01T09:00:00Z', {
      tonnage: tonnageItem('item-tonnage', 'DulyMade')
    }),
    submittedRequest('r2', '2027-03-01T09:00:00Z', {
      sites: [
        orsItem(
          'item-queried',
          1,
          'Bharat Recycling',
          'update-overseas-site',
          'Queried'
        ),
        orsItem(
          'item-submitted',
          2,
          'Paris Paper',
          'update-overseas-site',
          'Submitted'
        )
      ]
    }),
    submittedRequest('r1', '2027-02-01T09:00:00Z', {
      sites: [
        orsItem(
          'item-granted',
          2,
          'Paris Paper',
          'update-overseas-site',
          'Approved'
        ),
        orsItem(
          'item-withdrawn',
          4,
          'Dragon Plastics',
          'add-overseas-site',
          'Withdrawn'
        ),
        orsItem(
          'item-refused',
          1,
          'Bharat Recycling',
          'remove-overseas-site',
          'Rejected'
        )
      ]
    })
  ]
}

const EXPECTED_ORDER = [
  'item-queried',
  'item-in-progress',
  'item-submitted',
  'item-updated',
  'item-tonnage',
  'item-granted',
  'item-refused',
  'item-withdrawn'
]

const currentApp = makeManageApp()

describe('#manageChangeRequestsController', () => {
  const page = setupManagePageServer()
  const { get } = page

  async function getPage(changes = CURRENT_VIEW, apps = [currentApp]) {
    mockManageGets(apps, undefined, changes)
    const response = await get(PAGE_URL)
    expect(response.statusCode).toBe(statusCodes.ok)
    return response.result
  }

  const rowIds = (html) =>
    [...html.matchAll(/data-testid="change-request-row-([^"]+)"/g)].map(
      (match) => match[1]
    )

  function row(html, itemId) {
    const start = html.indexOf(`data-testid="change-request-row-${itemId}"`)
    expect(start).toBeGreaterThan(-1)
    return html.slice(start, html.indexOf('</tr>', start))
  }

  test.each([PAGE_URL, WELSH_PAGE_URL])(
    'GET %s returns 404 when the flag is off, without reading data',
    async (url) => {
      page.setInYearChangesEnabled(false)
      const getSpy = mockManageGets([currentApp])

      const { statusCode } = await get(url)

      expect(statusCode).toBe(statusCodes.notFound)
      expect(getSpy).not.toHaveBeenCalled()
    }
  )

  test('returns 403 without reading data when the operator cannot access the organisation', async () => {
    const getSpy = mockManageGets([currentApp])

    const { statusCode } = await get(
      `/manage/not-my-org/${REGISTRATION_NUMBER}/${MATERIAL}/change-requests`
    )

    expect(statusCode).toBe(statusCodes.forbidden)
    expect(getSpy).not.toHaveBeenCalled()
  })

  describe('service problem', () => {
    function expectServiceProblem({ statusCode, result }) {
      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toMatch(
        new RegExp(`href="${PAGE_URL}"[^>]*data-testid="try-again-link"`)
      )
    }

    test('when the API fails', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(
        apiError(statusCodes.internalServerError)
      )

      expectServiceProblem(await get(PAGE_URL))
    })

    test('when the change requests cannot be read', async () => {
      mockManageGets(
        [currentApp],
        undefined,
        apiError(statusCodes.internalServerError)
      )

      expectServiceProblem(await get(PAGE_URL))
    })
  })

  describe('page content', () => {
    test('shows the heading with an "orgName (year, material)" caption', async () => {
      const result = await getPage()

      expect(result).toMatch(
        /data-testid="page-heading"[^>]*>\s*In-year change applications\s*</
      )
      expect(result).toMatch(
        /data-testid="page-caption"[^>]*>\s*Acme Recycling Ltd \(2027, Plastic\)\s*</
      )
      expect(result).toMatch(/<title>\s*In-year change applications/)
    })

    test('has Requested change, Type, Charge, Status and Action columns', async () => {
      const result = await getPage()

      const head = result.slice(
        result.indexOf('<thead'),
        result.indexOf('</thead>')
      )
      expect(
        [
          ...head.matchAll(/class="govuk-table__header"[^>]*>\s*([^<]+?)\s*</g)
        ].map((m) => m[1])
      ).toEqual(['Requested change', 'Type', 'Charge', 'Status', 'Action'])
    })

    test('lists every item, final ones included, most urgent status first', async () => {
      const result = await getPage()

      expect(rowIds(result)).toEqual(EXPECTED_ORDER)
    })

    test('shows an ORS row’s ORS ID, bold site name, address line, type and status', async () => {
      const result = await getPage()

      const queried = row(result, 'item-queried')
      expect(queried).toMatch(
        /class="app-ors-table__orsid" data-testid="change-request-orsid-item-queried"[^>]*>\s*001\s*</
      )
      expect(queried).toMatch(
        /<strong[^>]*data-testid="change-request-site-name-item-queried"[^>]*>\s*Bharat Recycling\s*</
      )
      expect(queried).toMatch(
        /data-testid="change-request-site-address-item-queried"[^>]*>\s*1 Industrial Road, India\s*</
      )
      expect(queried).toMatch(
        /data-testid="change-request-type-item-queried"[^>]*>\s*Update approved ORS\s*</
      )
      expect(queried).toMatch(
        /class="govuk-tag govuk-tag--yellow"[^>]*data-testid="change-request-status-item-queried"[^>]*>\s*Queried\s*</
      )
    })

    // Figma 800:37654, RA-682 AC05: an update or a tonnage band upgrade has
    // no charge, so shows "-".
    test.each([
      ['item-in-progress', '£328.00'],
      ['item-queried', '-'],
      ['item-tonnage', '-']
    ])('shows %s’s charge as %s', async (itemId, charge) => {
      const result = await getPage()

      expect(row(result, itemId)).toMatch(
        new RegExp(
          `data-testid="change-request-charge-${itemId}"[^>]*>\\s*${charge}\\s*<`
        )
      )
    })

    // RA-875: each item shows its own charge, as the backend gives it.
    test('shows the charge of every chargeable item, and "-" for the rest', async () => {
      const result = await getPage({
        ...CURRENT_VIEW,
        requests: [
          {
            ...submittedRequest('r9', '2027-04-01T09:00:00Z', {
              sites: [
                {
                  ...orsItem(
                    'item-add',
                    1,
                    'Bharat Recycling',
                    'add-overseas-site',
                    'Submitted'
                  ),
                  chargePence: 41000
                },
                {
                  ...orsItem(
                    'item-new-approved',
                    null,
                    'Lisbon Plastics',
                    'add-new-overseas-site',
                    'Submitted'
                  ),
                  selected: true,
                  chargePence: 30000
                },
                {
                  ...orsItem(
                    'item-new-registered',
                    null,
                    'Porto Paper',
                    'add-new-overseas-site',
                    'Submitted'
                  ),
                  chargePence: 0
                },
                orsItem(
                  'item-withdraw',
                  2,
                  'Paris Paper',
                  'withdraw-overseas-site',
                  'Submitted'
                )
              ]
            })
          }
        ]
      })

      const chargeOf = (itemId) =>
        row(result, itemId).match(
          new RegExp(
            `data-testid="change-request-charge-${itemId}"[^>]*>\\s*([^<]+?)\\s*<`
          )
        )[1]
      expect(
        [
          'item-add',
          'item-new-approved',
          'item-new-registered',
          'item-withdraw'
        ].map(chargeOf)
      ).toEqual(['£410.00', '£300.00', '-', '-'])
    })

    const newOrsWithoutId = {
      ...orsItem(
        'item-new',
        null,
        'Lisbon Plastics',
        'add-new-overseas-site',
        'InProgress'
      ),
      orsId: null
    }

    test('leaves the ORS ID column empty when an ORS has no ORS ID yet', async () => {
      const result = await getPage({
        ...CURRENT_VIEW,
        requests: [
          submittedRequest('r9', '2027-04-01T09:00:00Z', {
            sites: [
              orsItem(
                'item-numbered',
                7,
                'Porto Plastics',
                'update-overseas-site',
                'Submitted'
              ),
              newOrsWithoutId
            ]
          })
        ]
      })

      const newRow = row(result, 'item-new')
      expect(newRow).toMatch(
        /<span class="app-ors-table__orsid" data-testid="change-request-orsid-item-new"><\/span>/
      )
      expect(newRow).toMatch(
        /data-testid="change-request-site-name-item-new"[^>]*>\s*Lisbon Plastics\s*</
      )
    })

    test('drops the ORS ID column when no ORS in the list has an ORS ID', async () => {
      const result = await getPage({
        ...CURRENT_VIEW,
        requests: [
          submittedRequest('r9', '2027-04-01T09:00:00Z', {
            sites: [newOrsWithoutId]
          })
        ]
      })

      const newRow = row(result, 'item-new')
      expect(newRow).not.toContain('app-ors-table__orsid')
      expect(newRow).toMatch(
        /data-testid="change-request-site-name-item-new"[^>]*>\s*Lisbon Plastics\s*</
      )
    })

    test.each([
      [
        'item-in-progress',
        'Add registered ORS to accreditation',
        'govuk-tag--grey',
        'Draft'
      ],
      ['item-submitted', 'Update approved ORS', 'govuk-tag--blue', 'Submitted'],
      [
        'item-updated',
        'Update approved ORS',
        'govuk-tag--turquoise',
        'Updated'
      ],
      ['item-tonnage', 'Upgrade tonnage', 'govuk-tag--turquoise', 'Duly made'],
      ['item-granted', 'Update approved ORS', 'govuk-tag--green', 'Granted'],
      ['item-refused', 'Change application', 'govuk-tag--red', 'Refused'],
      [
        'item-withdrawn',
        'Add registered ORS to accreditation',
        'govuk-tag--grey',
        'Withdrawn'
      ]
    ])(
      'labels %s as "%s" with a %s %s tag',
      async (itemId, type, tagClass, status) => {
        const result = await getPage()

        const itemRow = row(result, itemId)
        expect(itemRow).toMatch(
          new RegExp(
            `data-testid="change-request-type-${itemId}"[^>]*>\\s*${type}\\s*<`
          )
        )
        expect(itemRow).toMatch(
          new RegExp(
            `class="govuk-tag ${tagClass}"[^>]*data-testid="change-request-status-${itemId}"[^>]*>\\s*${status}\\s*<`
          )
        )
      }
    )

    // RA-497: a tonnage band upgrade has no site, so shows its requested band.
    test('shows a tonnage band upgrade’s requested band in place of a site', async () => {
      const result = await getPage()

      const tonnage = row(result, 'item-tonnage')
      expect(tonnage).toMatch(
        /data-testid="change-request-requested-band-item-tonnage"[^>]*>\s*Up to 10,000 tonnes\s*</
      )
      expect(tonnage).not.toContain('change-request-site-name-item-tonnage')
      expect(tonnage).not.toContain('change-request-site-address-item-tonnage')
      expect(tonnage).not.toContain('change-request-orsid-item-tonnage')
    })

    // RA-875: the draft's row has Continue instead (see row actions).
    test('links each submitted row’s View to the item’s detail page', async () => {
      const result = await getPage()

      for (const itemId of EXPECTED_ORDER.filter(
        (id) => id !== 'item-in-progress'
      )) {
        expect(row(result, itemId)).toMatch(
          new RegExp(
            `href="${PAGE_URL}/${itemId}"[^>]*data-testid="change-request-view-${itemId}"[^>]*>\\s*View<span class="govuk-visually-hidden">`
          )
        )
      }
    })

    test('names the row in each View link for screen readers', async () => {
      const result = await getPage()

      expect(row(result, 'item-queried')).toContain(
        '<span class="govuk-visually-hidden"> Update approved ORS for Bharat Recycling</span>'
      )
      expect(row(result, 'item-tonnage')).toContain(
        '<span class="govuk-visually-hidden"> Upgrade tonnage</span>'
      )
    })

    test('links back, and home, to the manage page', async () => {
      const result = await getPage()

      expect(result).toMatch(
        new RegExp(`href="${MANAGE_URL}"[^>]*data-testid="back-link"`)
      )
      expect(result).toMatch(
        new RegExp(
          `href="${MANAGE_URL}"[^>]*data-testid="return-to-home-link"[^>]*>\\s*Return to home\\s*<`
        )
      )
    })

    test('keeps the Welsh prefix on its links', async () => {
      mockManageGets([currentApp], undefined, CURRENT_VIEW)

      const { statusCode, result } = await get(WELSH_PAGE_URL)

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        new RegExp(`href="/cy${MANAGE_URL}"[^>]*data-testid="back-link"`)
      )
      expect(result).toMatch(
        new RegExp(
          `href="/cy${PAGE_URL}/item-queried"[^>]*data-testid="change-request-view-item-queried"`
        )
      )
      expect(result).toContain('[Welsh] In-year change applications')
    })
  })

  // RA-875: each row's action follows its submission's state: Continue on a
  // draft, View and pay on the rows of a submission still to pay for, and View
  // otherwise. RA-884: a queried row the operator can answer here is View to
  // its item, unpaid or not.
  describe('row actions', () => {
    const DRAFT_URL = `${MANAGE_URL}/change-application`
    const applicationUrl = (requestId) =>
      `${MANAGE_URL}/change-applications/${requestId}?from=change-requests`

    async function getPageWithPayments(paymentStatuses, url = PAGE_URL) {
      mockManageGets([currentApp], undefined, CURRENT_VIEW, paymentStatuses)
      const response = await get(url)
      expect(response.statusCode).toBe(statusCodes.ok)
      return response.result
    }

    const action = (html, itemId) => {
      const match = row(html, itemId).match(
        new RegExp(
          `<a class="govuk-link" href="([^"]*)"[^>]*data-testid="change-request-view-${itemId}"[^>]*>\\s*([^<]+?)\\s*<span class="govuk-visually-hidden">\\s*([^<]*?)\\s*</span>`
        )
      )
      expect(match).not.toBeNull()
      return { href: match[1], text: match[2], hiddenText: match[3] }
    }

    test('shows Continue to the draft submission page on a draft row', async () => {
      const result = await getPageWithPayments([])

      expect(action(result, 'item-in-progress')).toEqual({
        href: DRAFT_URL,
        text: 'Continue',
        hiddenText: 'Add registered ORS to accreditation for Dragon Plastics'
      })
    })

    test.each(['Outstanding', 'InProgress', 'Unknown'])(
      'shows View and pay on the unqueried rows of a %s submission, to its application page from this list, and View to the item on its queried row',
      async (state) => {
        const result = await getPageWithPayments([{ requestId: 'r2', state }])

        expect(action(result, 'item-submitted')).toMatchObject({
          href: applicationUrl('r2'),
          text: 'View and pay'
        })
        expect(action(result, 'item-queried')).toEqual({
          href: `${PAGE_URL}/item-queried`,
          text: 'View',
          hiddenText: 'Update approved ORS for Bharat Recycling'
        })
        expect(action(result, 'item-updated')).toMatchObject({
          href: `${PAGE_URL}/item-updated`,
          text: 'View'
        })
      }
    )

    test.each(['Paid', 'NotCharged', 'PayingByBankTransfer'])(
      'shows View to the item details on the rows of a %s submission',
      async (state) => {
        const result = await getPageWithPayments([{ requestId: 'r2', state }])

        for (const itemId of ['item-queried', 'item-submitted']) {
          expect(action(result, itemId)).toMatchObject({
            href: `${PAGE_URL}/${itemId}`,
            text: 'View'
          })
        }
      }
    )

    test('shows View when the payment statuses cannot be read', async () => {
      const result = await getPageWithPayments(
        apiError(statusCodes.internalServerError)
      )

      expect(action(result, 'item-queried')).toMatchObject({
        href: `${PAGE_URL}/item-queried`,
        text: 'View'
      })
      expect(action(result, 'item-in-progress').text).toBe('Continue')
    })

    // RA-497: a tonnage band upgrade draft resumes on its own review page.
    test('shows Continue to the tonnage band upgrade review on its draft row', async () => {
      mockManageGets(
        [makeManageApp({ wasteProcessingType: 'reprocessor' })],
        undefined,
        {
          ...noChangeRequests,
          requests: [
            {
              ...submittedRequest('rt', null, {
                tonnage: tonnageItem('item-tonnage', 'InProgress')
              }),
              status: 'InProgress',
              updatedAt: '2027-05-01T09:00:00Z'
            }
          ]
        },
        []
      )
      const response = await get(PAGE_URL)
      expect(response.statusCode).toBe(statusCodes.ok)

      expect(action(response.result, 'item-tonnage')).toEqual({
        href: `${MANAGE_URL}/upgrade-tonnage/review`,
        text: 'Continue',
        hiddenText: 'Upgrade tonnage'
      })
    })

    // RA-497: a reprocessor pays for a tonnage band upgrade too.
    test('shows a reprocessor View and pay, and the charge, on an unpaid tonnage band upgrade', async () => {
      mockManageGets(
        [makeManageApp({ wasteProcessingType: 'reprocessor' })],
        undefined,
        {
          ...noChangeRequests,
          requests: [
            submittedRequest('rt', '2027-05-01T09:00:00Z', {
              tonnage: {
                ...tonnageItem('item-tonnage', 'Submitted'),
                charge: {
                  bandDifferencePence: 163800,
                  adminFeePence: 10000,
                  totalPence: 173800
                }
              }
            })
          ]
        },
        [{ requestId: 'rt', state: 'Outstanding' }]
      )
      const response = await get(PAGE_URL)
      expect(response.statusCode).toBe(statusCodes.ok)

      expect(action(response.result, 'item-tonnage')).toEqual({
        href: applicationUrl('rt'),
        text: 'View and pay',
        hiddenText: 'Upgrade tonnage'
      })
      expect(row(response.result, 'item-tonnage')).toMatch(
        /data-testid="change-request-charge-item-tonnage"[^>]*>\s*£1,738.00\s*</
      )
    })

    test('keeps the Welsh prefix and labels on Continue and View and pay', async () => {
      const result = await getPageWithPayments(
        [{ requestId: 'r2', state: 'Outstanding' }],
        WELSH_PAGE_URL
      )

      expect(action(result, 'item-in-progress')).toMatchObject({
        href: `/cy${DRAFT_URL}`,
        text: '[Welsh] Continue'
      })
      expect(action(result, 'item-submitted')).toMatchObject({
        href: `/cy${applicationUrl('r2')}`,
        text: '[Welsh] View and pay'
      })
      expect(action(result, 'item-queried')).toMatchObject({
        href: `/cy${PAGE_URL}/item-queried`,
        text: '[Welsh] View'
      })
    })

    // RA-884: a queried tonnage band upgrade is not answered on its item page.
    test('shows View and pay on a queried tonnage band upgrade still to pay for', async () => {
      mockManageGets(
        [makeManageApp({ wasteProcessingType: 'reprocessor' })],
        undefined,
        {
          ...noChangeRequests,
          requests: [
            submittedRequest('rt', '2027-05-01T09:00:00Z', {
              tonnage: tonnageItem('item-tonnage', 'Queried')
            })
          ]
        },
        [{ requestId: 'rt', state: 'Outstanding' }]
      )
      const response = await get(PAGE_URL)
      expect(response.statusCode).toBe(statusCodes.ok)

      expect(action(response.result, 'item-tonnage')).toMatchObject({
        href: applicationUrl('rt'),
        text: 'View and pay'
      })
    })

    // RA-884: a registration-only operator answers a new or registered ORS's
    // query only, not an accreditation's item.
    test.each([
      {
        type: 'an approved ORS update',
        selected: true,
        text: 'View and pay',
        href: applicationUrl('r2')
      },
      {
        type: 'a registered ORS update',
        selected: false,
        text: 'View',
        href: `${PAGE_URL}/item-queried`
      }
    ])(
      'shows a registration-only operator $text on a queried $type still to pay for',
      async ({ selected, text, href }) => {
        mockManageGets([], registrationOnlyExporter, {
          ...noChangeRequests,
          requests: [
            submittedRequest('r2', '2027-03-01T09:00:00Z', {
              sites: [
                {
                  ...orsItem(
                    'item-queried',
                    1,
                    'Bharat Recycling',
                    'update-overseas-site',
                    'Queried'
                  ),
                  selected
                }
              ]
            })
          ]
        })
        fetchPaymentStatuses.mockResolvedValueOnce([
          { requestId: 'r2', state: 'Outstanding' }
        ])
        const response = await get(PAGE_URL)
        expect(response.statusCode).toBe(statusCodes.ok)

        expect(action(response.result, 'item-queried')).toMatchObject({
          href,
          text
        })
      }
    )
  })

  describe('with no change requests', () => {
    test('shows the no-results message and a Clear filters link instead of a table', async () => {
      const result = await getPage(noChangeRequests)

      expect(result).not.toContain('data-testid="change-requests-table"')
      expect(result).toMatch(
        /data-testid="no-results-title"[^>]*>\s*There are no matching results\s*</
      )
      expect(result).toMatch(
        /data-testid="no-results-body"[^>]*>\s*Improve your search results by removing one or more of your selected filters.\s*</
      )
      expect(result).toMatch(
        new RegExp(
          `href="${PAGE_URL}"[^>]*data-testid="clear-filters-link"[^>]*>\\s*Clear filters\\s*<`
        )
      )
    })

    test('shows no count line or pagination', async () => {
      const result = await getPage(noChangeRequests)

      expect(result).not.toContain('data-testid="change-requests-count"')
      expect(result).not.toContain('govuk-pagination')
    })
  })

  describe('count line and pagination', () => {
    const MANY_VIEW = {
      ...noChangeRequests,
      sites: CURRENT_VIEW.sites,
      requests: Array.from({ length: 23 }, (_, index) => {
        const number = String(index + 1).padStart(2, '0')
        // Newest first, so the list order follows the item number.
        const submittedAt = new Date(
          Date.UTC(2027, 3, 30 - index, 9)
        ).toISOString()
        return submittedRequest(`many-${number}`, submittedAt, {
          sites: [
            orsItem(
              `item-${number}`,
              1,
              'Bharat Recycling',
              'update-overseas-site',
              'Submitted'
            )
          ]
        })
      })
    }
    const itemIds = (from, to) =>
      Array.from(
        { length: to - from + 1 },
        (_, index) => `item-${String(from + index).padStart(2, '0')}`
      )

    async function getListPage(query, changes = MANY_VIEW, url = PAGE_URL) {
      mockManageGets([currentApp], undefined, changes)
      const response = await get(`${url}${query}`)
      expect(response.statusCode).toBe(statusCodes.ok)
      return response.result
    }

    const countLine = (html) =>
      html.match(
        /<p[^>]*data-testid="change-requests-count"[^>]*>\s*([^<]+?)\s*<\/p>/
      )?.[1]

    const paginationLinks = (html) =>
      [
        ...html.matchAll(
          /class="govuk-link govuk-pagination__link" href="([^"]+)"(?: rel="(prev|next)")?/g
        )
      ].map(([, href, rel]) => [rel ?? 'page', href.replaceAll('&amp;', '&')])

    test('shows all the items, a normal weight count and no pagination for 10 or fewer', async () => {
      const result = await getPage()

      expect(rowIds(result)).toEqual(EXPECTED_ORDER)
      expect(countLine(result)).toBe('Showing 1-8 of 8')
      expect(result).toMatch(
        /<p class="govuk-body" data-testid="change-requests-count">\s*Showing 1-8 of 8\s*<\/p>/
      )
      expect(result).not.toContain('govuk-pagination')
    })

    test('shows the first 10 items with pagination when there are more', async () => {
      const result = await getListPage('')

      expect(rowIds(result)).toEqual(itemIds(1, 10))
      expect(countLine(result)).toBe('Showing 1-10 of 23')
      expect(paginationLinks(result)).toEqual([
        ['page', `${PAGE_URL}?page=1`],
        ['page', `${PAGE_URL}?page=2`],
        ['page', `${PAGE_URL}?page=3`],
        ['next', `${PAGE_URL}?page=2`]
      ])
      expect(result).toMatch(
        new RegExp(
          `href="${PAGE_URL}\\?page=1" aria-label="Page 1" aria-current="page"`
        )
      )
    })

    test('shows the page from the query string', async () => {
      const result = await getListPage('?page=2')

      expect(rowIds(result)).toEqual(itemIds(11, 20))
      expect(countLine(result)).toBe('Showing 11-20 of 23')
      expect(paginationLinks(result)).toEqual([
        ['prev', `${PAGE_URL}?page=1`],
        ['page', `${PAGE_URL}?page=1`],
        ['page', `${PAGE_URL}?page=2`],
        ['page', `${PAGE_URL}?page=3`],
        ['next', `${PAGE_URL}?page=3`]
      ])
    })

    test('keeps the visually hidden " page" on the Previous and Next links', async () => {
      const result = await getListPage('?page=2')

      expect(result).toMatch(
        /rel="prev"[\s\S]*?Previous<span class="govuk-visually-hidden"> page<\/span>/
      )
      expect(result).toMatch(
        /rel="next"[\s\S]*?Next<span class="govuk-visually-hidden"> page<\/span>/
      )
    })

    test('shows the remaining items on the last page', async () => {
      const result = await getListPage('?page=3')

      expect(rowIds(result)).toEqual(itemIds(21, 23))
      expect(countLine(result)).toBe('Showing 21-23 of 23')
      expect(paginationLinks(result).at(-1)).toEqual([
        'page',
        `${PAGE_URL}?page=3`
      ])
    })

    test.each([
      ['a page past the last', '?page=99', 21, 23],
      ['page 0', '?page=0', 1, 10],
      ['a page that is not a number', '?page=last', 1, 10]
    ])('clamps %s to a valid page', async (_, query, from, to) => {
      const result = await getListPage(query)

      expect(rowIds(result)).toEqual(itemIds(from, to))
      expect(countLine(result)).toBe(`Showing ${from}-${to} of 23`)
    })

    test('pages the filtered items and keeps the filters in the links', async () => {
      const filteredView = {
        ...MANY_VIEW,
        requests: [
          ...MANY_VIEW.requests,
          submittedRequest('tonnage', '2027-05-01T09:00:00Z', {
            tonnage: tonnageItem('item-tonnage', 'Submitted')
          })
        ]
      }
      const result = await getListPage(
        '?status=Submitted&type=update-approved-ors&page=2',
        filteredView
      )
      const filtered = `${PAGE_URL}?status=Submitted&type=update-approved-ors`

      expect(rowIds(result)).toEqual(itemIds(11, 20))
      expect(countLine(result)).toBe('Showing 11-20 of 23')
      expect(paginationLinks(result)).toEqual([
        ['prev', `${filtered}&page=1`],
        ['page', `${filtered}&page=1`],
        ['page', `${filtered}&page=2`],
        ['page', `${filtered}&page=3`],
        ['next', `${filtered}&page=3`]
      ])
    })

    test('keeps the reference filter in the pagination links', async () => {
      const oneSubmission = {
        ...MANY_VIEW,
        requests: [
          submittedRequest('big', '2027-05-01T09:00:00Z', {
            sites: MANY_VIEW.requests.flatMap((request) => request.sites)
          }),
          ...MANY_VIEW.requests
        ]
      }
      const result = await getListPage('?reference=SUB-big', oneSubmission)
      const filtered = `${PAGE_URL}?reference=SUB-big`

      expect(countLine(result)).toBe('Showing 1-10 of 23')
      expect(paginationLinks(result).at(-1)).toEqual([
        'next',
        `${filtered}&page=2`
      ])
    })

    test('shows no pagination when the filtered items fit on one page', async () => {
      const result = await getListPage('?type=upgrade-tonnage-band', {
        ...MANY_VIEW,
        requests: [
          ...MANY_VIEW.requests,
          submittedRequest('tonnage', '2027-05-01T09:00:00Z', {
            tonnage: tonnageItem('item-tonnage', 'Submitted')
          })
        ]
      })

      expect(rowIds(result)).toEqual(['item-tonnage'])
      expect(countLine(result)).toBe('Showing 1-1 of 1')
      expect(result).not.toContain('govuk-pagination')
    })

    test('keeps the Welsh prefix and labels in the pagination', async () => {
      const result = await getListPage('?page=2', MANY_VIEW, WELSH_PAGE_URL)

      expect(countLine(result)).toBe('[Welsh] Showing 11-20 of 23')
      expect(paginationLinks(result)[0]).toEqual([
        'prev',
        `${WELSH_PAGE_URL}?page=1`
      ])
      expect(result).toContain('aria-label="[Welsh] Pagination"')
      expect(result).toContain('aria-label="[Welsh] Page 3"')
      expect(result).toMatch(
        /rel="prev"[\s\S]*?\[Welsh\] Previous<span class="govuk-visually-hidden"> \[Welsh\] page<\/span>/
      )
      expect(result).toMatch(
        /rel="next"[\s\S]*?\[Welsh\] Next<span class="govuk-visually-hidden"> \[Welsh\] page<\/span>/
      )
    })
  })

  describe('filters', () => {
    async function getFiltered(query, changes = CURRENT_VIEW, url = PAGE_URL) {
      mockManageGets([currentApp], undefined, changes)
      const response = await get(`${url}${query}`)
      expect(response.statusCode).toBe(statusCodes.ok)
      return response.result
    }

    const filterForm = (html) => {
      const start = html.indexOf('data-testid="change-requests-filters"')
      expect(start).toBeGreaterThan(-1)
      return html.slice(
        html.lastIndexOf('<form', start),
        html.indexOf('</form>', start)
      )
    }

    const options = (html, name) => {
      const start = html.indexOf(`name="${name}"`)
      expect(start).toBeGreaterThan(-1)
      const select = html.slice(start, html.indexOf('</select>', start))
      return [
        ...select.matchAll(
          /<option value="([^"]*)"( selected)?[^>]*>\s*([^<]+?)\s*</g
        )
      ].map(([, value, selected, text]) => ({
        value,
        text,
        selected: Boolean(selected)
      }))
    }
    const selectedValue = (html, name) =>
      options(html, name).find((option) => option.selected)?.value

    const countLine = (html) =>
      html.match(
        /data-testid="change-requests-count"[^>]*>\s*([^<]+?)\s*<\/p>/
      )?.[1]

    test('shows a GET form that submits itself when a select changes, with no Apply button', async () => {
      const form = filterForm(await getFiltered(''))

      expect(form).toMatch(/<form[^>]*method="get"/)
      expect(form).toMatch(new RegExp(`<form[^>]*action="${PAGE_URL}"`))
      expect(form).toMatch(/<form[^>]*data-module="app-auto-submit"/)
      expect(form).toMatch(/<legend[^>]*>\s*Filter by\s*</)
      expect(form).toMatch(/<label[^>]*for="status"[^>]*>\s*Status\s*</)
      expect(form).toMatch(/<label[^>]*for="type"[^>]*>\s*Type\s*</)
      expect(form).not.toMatch(/<button|type="submit"/)
      // A filter change always lands on page 1.
      expect(form).not.toContain('name="page"')
    })

    test('offers a placeholder and all 8 statuses in sort order', async () => {
      const result = await getFiltered('')

      expect(options(result, 'status').map((option) => option.text)).toEqual([
        'Select status',
        'Queried',
        'Draft',
        'Submitted',
        'Updated',
        'Duly made',
        'Granted',
        'Refused',
        'Withdrawn'
      ])
      expect(selectedValue(result, 'status')).toBe('')
    })

    test('offers a placeholder and every kind, registered before approved', async () => {
      const result = await getFiltered('')

      expect(
        options(result, 'type').map(({ value, text }) => [value, text])
      ).toEqual([
        ['', 'Select type'],
        ['new-registered-ors', 'New registered ORS'],
        ['new-approved-ors', 'New approved ORS'],
        ['add-overseas-site', 'Add registered ORS to accreditation'],
        ['update-registered-ors', 'Update registered ORS'],
        ['update-approved-ors', 'Update approved ORS'],
        ['withdraw-overseas-site', 'Withdraw approved ORS'],
        ['upgrade-tonnage-band', 'Upgrade tonnage']
      ])
    })

    // RA-875: every submitted submission, finished or not; the draft has none.
    test('offers a placeholder and every submission reference, newest submitted first', async () => {
      const result = await getFiltered('')

      expect(filterForm(result)).toMatch(
        /<label[^>]*for="reference"[^>]*>\s*Filter by reference\s*</
      )
      expect(
        options(result, 'reference').map(({ value, text }) => [value, text])
      ).toEqual([
        ['', 'Select reference'],
        ['SUB-r4', 'SUB-r4'],
        ['SUB-r3', 'SUB-r3'],
        ['SUB-r2', 'SUB-r2'],
        ['SUB-r1', 'SUB-r1']
      ])
      expect(selectedValue(result, 'reference')).toBe('')
    })

    test('has a Clear filters link to the unfiltered list', async () => {
      const result = await getFiltered('?status=Queried')

      expect(filterForm(result)).toMatch(
        new RegExp(
          `href="${PAGE_URL}"[^>]*data-testid="clear-filters-link"[^>]*>\\s*Clear filters\\s*<`
        )
      )
    })

    test('brings back the full list from Clear filters', async () => {
      const filtered = await getFiltered(
        '?status=Queried&type=add-overseas-site&reference=SUB-r2'
      )
      const clearHref = filtered.match(
        /href="([^"]+)"[^>]*data-testid="clear-filters-link"/
      )[1]

      const result = await getFiltered('', CURRENT_VIEW, clearHref)

      expect(rowIds(result)).toEqual(EXPECTED_ORDER)
      expect(selectedValue(result, 'status')).toBe('')
      expect(selectedValue(result, 'type')).toBe('')
      expect(selectedValue(result, 'reference')).toBe('')
    })

    test('filters by status', async () => {
      const result = await getFiltered('?status=Queried')

      expect(rowIds(result)).toEqual(['item-queried'])
      expect(selectedValue(result, 'status')).toBe('Queried')
      expect(countLine(result)).toBe('Showing 1-1 of 1')
    })

    test('filters by the Draft status, keeping its value InProgress', async () => {
      const result = await getFiltered('?status=InProgress')

      expect(rowIds(result)).toEqual(['item-in-progress'])
      expect(options(result, 'status')).toContainEqual({
        value: 'InProgress',
        text: 'Draft',
        selected: true
      })
      expect(result).toMatch(
        /data-testid="change-request-status-item-in-progress"[^>]*>\s*Draft\s*</
      )
    })

    test('filters by type', async () => {
      const result = await getFiltered('?type=update-approved-ors')

      expect(rowIds(result)).toEqual([
        'item-queried',
        'item-submitted',
        'item-updated',
        'item-granted'
      ])
      expect(selectedValue(result, 'type')).toBe('update-approved-ors')
      expect(countLine(result)).toBe('Showing 1-4 of 4')
    })

    test('filters by status and type together', async () => {
      const result = await getFiltered(
        '?status=Submitted&type=update-approved-ors'
      )

      expect(rowIds(result)).toEqual(['item-submitted'])
      expect(selectedValue(result, 'status')).toBe('Submitted')
      expect(selectedValue(result, 'type')).toBe('update-approved-ors')
    })

    test('filters by submission reference, keeping it selected', async () => {
      const result = await getFiltered('?reference=SUB-r2')

      expect(rowIds(result)).toEqual(['item-queried', 'item-submitted'])
      expect(selectedValue(result, 'reference')).toBe('SUB-r2')
      expect(countLine(result)).toBe('Showing 1-2 of 2')
    })

    test('filters by reference, status and type together', async () => {
      const result = await getFiltered(
        '?reference=SUB-r1&status=Approved&type=update-approved-ors'
      )

      expect(rowIds(result)).toEqual(['item-granted'])
      expect(selectedValue(result, 'reference')).toBe('SUB-r1')
      expect(selectedValue(result, 'status')).toBe('Approved')
      expect(selectedValue(result, 'type')).toBe('update-approved-ors')
    })

    test('shows the no-results message when the reference and status match nothing together', async () => {
      const result = await getFiltered('?reference=SUB-r4&status=Queried')

      expect(result).toContain('data-testid="no-results-title"')
      expect(selectedValue(result, 'reference')).toBe('SUB-r4')
    })

    test('treats a placeholder as no filter for that select only', async () => {
      const result = await getFiltered('?status=&type=add-overseas-site')

      expect(rowIds(result)).toEqual(['item-in-progress', 'item-withdrawn'])
      expect(selectedValue(result, 'status')).toBe('')
    })

    test('ignores unknown filter values', async () => {
      const result = await getFiltered(
        '?status=Expired&type=remove-overseas-site&reference=SUB-unknown'
      )

      expect(rowIds(result)).toEqual(EXPECTED_ORDER)
      expect(selectedValue(result, 'status')).toBe('')
      expect(selectedValue(result, 'type')).toBe('')
      expect(selectedValue(result, 'reference')).toBe('')
    })

    test('ignores an unknown reference but keeps the other filters', async () => {
      const result = await getFiltered('?reference=SUB-unknown&status=Queried')

      expect(rowIds(result)).toEqual(['item-queried'])
      expect(selectedValue(result, 'reference')).toBe('')
    })

    test('shows the no-results message with the filters still set when nothing matches', async () => {
      const result = await getFiltered(
        '?status=Withdrawn&type=update-approved-ors'
      )

      expect(result).not.toContain('data-testid="change-requests-table"')
      expect(result).toMatch(
        /data-testid="no-results-title"[^>]*>\s*There are no matching results\s*</
      )
      expect(selectedValue(result, 'status')).toBe('Withdrawn')
      expect(selectedValue(result, 'type')).toBe('update-approved-ors')
      expect(result).toContain('data-testid="clear-filters-link"')
      expect(result).not.toContain('data-testid="change-requests-count"')
      expect(result).not.toContain('govuk-pagination')
    })

    test('shows the filters when there are no change requests at all', async () => {
      const result = await getFiltered('', noChangeRequests)

      expect(result).toContain('data-testid="no-results-title"')
      expect(filterForm(result)).toContain('name="status"')
    })

    test('keeps the Welsh prefix and labels in the filters', async () => {
      const form = filterForm(
        await getFiltered('?status=Queried', CURRENT_VIEW, WELSH_PAGE_URL)
      )

      expect(form).toMatch(new RegExp(`<form[^>]*action="${WELSH_PAGE_URL}"`))
      expect(form).toContain('[Welsh] Filter by')
      expect(form).toContain('[Welsh] Select status')
      expect(form).toContain('[Welsh] Filter by reference')
      expect(form).toContain('[Welsh] Select reference')
      expect(form).toMatch(
        new RegExp(
          `href="${WELSH_PAGE_URL}"[^>]*data-testid="clear-filters-link"`
        )
      )
    })

    // RA-697 task 011: with no accreditation, the operator can only have ORS
    // updates.
    describe('for a registration-only operator', () => {
      const REGISTRATION_VIEW = {
        ...CURRENT_VIEW,
        applicationId: null,
        accreditationReference: null,
        sites: CURRENT_VIEW.sites.map((entry) => ({
          ...entry,
          accreditationStatus: 'Registered'
        })),
        requests: [
          submittedRequest('r2', '2027-03-01T09:00:00Z', {
            sites: [
              {
                ...orsItem(
                  'item-queried',
                  1,
                  'Bharat Recycling',
                  'update-overseas-site',
                  'Queried'
                ),
                selected: false
              }
            ]
          }),
          submittedRequest('r1', '2027-02-01T09:00:00Z', {
            sites: [
              {
                ...orsItem(
                  'item-granted',
                  2,
                  'Paris Paper',
                  'update-overseas-site',
                  'Approved'
                ),
                selected: false
              }
            ]
          })
        ]
      }

      async function getRegistrationOnly(query = '') {
        const getSpy = mockManageGets(
          [],
          registrationOnlyExporter,
          REGISTRATION_VIEW
        )
        const response = await get(`${PAGE_URL}${query}`)
        expect(response.statusCode).toBe(statusCodes.ok)
        return { result: response.result, getSpy }
      }

      test('lists the registration’s items, read by organisation, registration and material', async () => {
        const { result, getSpy } = await getRegistrationOnly()

        expect(rowIds(result)).toEqual(['item-queried', 'item-granted'])
        expect(row(result, 'item-queried')).toContain('1 Industrial Road')
        expect(getSpy).toHaveBeenCalledWith(
          `/api/v1/accreditation-changes/${REEX_ORG_ID}/registrations/${REGISTRATION_ID}/${MATERIAL}`
        )
        expect(result).toMatch(
          /data-testid="page-caption"[^>]*>\s*Reg Only Exports Ltd \(2027, Plastic\)\s*</
        )
        expect(countLine(result)).toBe('Showing 1-2 of 2')
      })

      test('offers a placeholder and only the new and updated registered ORS types', async () => {
        const { result } = await getRegistrationOnly()

        expect(options(result, 'type')).toEqual([
          { value: '', text: 'Select type', selected: true },
          {
            value: 'new-registered-ors',
            text: 'New registered ORS',
            selected: false
          },
          {
            value: 'update-registered-ors',
            text: 'Update registered ORS',
            selected: false
          }
        ])
        expect(options(result, 'status')).toHaveLength(9)
      })

      test('filters by ORS update and status', async () => {
        const { result } = await getRegistrationOnly(
          '?status=Approved&type=update-registered-ors'
        )

        expect(rowIds(result)).toEqual(['item-granted'])
        expect(selectedValue(result, 'type')).toBe('update-registered-ors')
      })

      test.each([
        'add-overseas-site',
        'update-approved-ors',
        'upgrade-tonnage-band'
      ])('treats type %s like an unknown filter value', async (type) => {
        const { result } = await getRegistrationOnly(`?type=${type}`)

        expect(rowIds(result)).toEqual(['item-queried', 'item-granted'])
        expect(selectedValue(result, 'type')).toBe('')
      })

      test('shows the no-results message with no change requests', async () => {
        mockManageGets([], registrationOnlyExporter, noChangeRequests)

        const { statusCode, result } = await get(PAGE_URL)

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain('data-testid="no-results-title"')
      })

      test('shows the service-problem page when the change requests cannot be read', async () => {
        mockManageGets(
          [],
          registrationOnlyExporter,
          apiError(statusCodes.internalServerError)
        )

        const { statusCode } = await get(PAGE_URL)

        expect(statusCode).toBe(statusCodes.internalServerError)
      })
    })
  })

  describe('year scoping', () => {
    const previousApp = makeManageApp({
      id: 'app-previous',
      year: CURRENT_YEAR - 1,
      createdAt: '2025-10-01T09:00:00Z'
    })
    const PREVIOUS_VIEW = {
      ...noChangeRequests,
      requests: [
        submittedRequest('old', '2026-06-01T09:00:00Z', {
          tonnage: tonnageItem('item-last-year', 'Queried')
        })
      ]
    }

    test('lists only the current-year accreditation’s change requests', async () => {
      const changesFor = vi.fn((applicationId) =>
        applicationId === 'app-previous' ? PREVIOUS_VIEW : CURRENT_VIEW
      )

      const result = await getPage(changesFor, [previousApp, currentApp])

      expect(rowIds(result)).toEqual(EXPECTED_ORDER)
      expect(result).not.toContain('item-last-year')
      expect(changesFor.mock.calls).toEqual([['app-current']])
    })
  })

  test('lists a reprocessor’s tonnage band upgrades', async () => {
    const reprocessor = makeManageApp({ wasteProcessingType: 'reprocessor' })

    const result = await getPage(
      {
        ...noChangeRequests,
        requests: [
          submittedRequest('t1', '2027-03-01T09:00:00Z', {
            tonnage: tonnageItem('item-reprocessor', 'Submitted')
          })
        ]
      },
      [reprocessor]
    )

    expect(rowIds(result)).toEqual(['item-reprocessor'])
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

    const listUrl = (orgId, registrationNumber, material) =>
      `/manage/${orgId}/${registrationNumber}/${material}/change-requests`

    const cellTexts = (html, cell) =>
      [
        ...html.matchAll(
          new RegExp(
            `data-testid="change-request-${cell}-[^"]+"[^>]*>\\s*([^<]+?)\\s*<`,
            'g'
          )
        )
      ].map((match) => match[1])
    const statuses = (html) => cellTexts(html, 'status')

    // RA-697 task 014: including its registration's registration-only ORS
    // update on Dragon, the newest of the four Refused items.
    test('lists the seeded exporter’s items over two pages, most urgent first', async () => {
      const exporterUrl = listUrl(
        MANAGE_EXPORTER_ORG.orgId,
        exporterRegistrationNumber(currentYear(), MANAGE_EXPORTER_ORG.orgId),
        'Plastic'
      )
      const first = await get(exporterUrl)
      const second = await get(`${exporterUrl}?page=2`)

      expect(first.statusCode).toBe(statusCodes.ok)
      expect(second.statusCode).toBe(statusCodes.ok)
      expect([...statuses(first.result), ...statuses(second.result)]).toEqual([
        'Queried',
        'Draft',
        'Draft',
        'Draft',
        'Submitted',
        'Submitted',
        'Submitted',
        'Updated',
        'Duly made',
        'Granted',
        'Granted',
        'Granted',
        'Refused',
        'Refused',
        'Refused',
        'Refused',
        'Refused',
        'Withdrawn',
        'Withdrawn'
      ])
      expect(statuses(second.result)).toHaveLength(9)
      expect(second.result).toContain('Showing 11-19 of 19')
      // The stub's new ORSs, In progress then Submitted.
      expect(cellTexts(first.result, 'type').slice(1, 7)).toEqual([
        'Add registered ORS to accreditation',
        'New approved ORS',
        'New registered ORS',
        'New approved ORS',
        'New registered ORS',
        'Update approved ORS'
      ])
      expect(second.result).toMatch(
        /data-testid="change-request-status-0000\d{4}-0000-0001-a000-050018000012"/
      )
    })

    test('lists the seeded reprocessor’s tonnage band upgrades', async () => {
      const { statusCode, result } = await get(
        listUrl(
          MANAGE_EXPORTER_ORG.orgId,
          reprocessorRegistrationNumber(currentYear()),
          MANAGE_EXPORTER_ORG_REPROCESSOR.material
        )
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(statuses(result)).toEqual(['Submitted', 'Granted', 'Refused'])
      expect(cellTexts(result, 'type')).toEqual([
        'Upgrade tonnage',
        'Upgrade tonnage',
        'Upgrade tonnage'
      ])
    })

    // RA-697 task 011: org 50021 has a registration and no accreditation.
    test('lists the seeded registration-only exporter’s ORS updates, with its two type options', async () => {
      const { statusCode, result } = await get(
        listUrl(
          REGISTRATION_ONLY_ORG.orgId,
          exporterRegistrationNumber(
            currentYear(),
            REGISTRATION_ONLY_ORG.orgId
          ),
          'Plastic'
        )
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(statuses(result)).toEqual([
        'Queried',
        'Submitted',
        'Duly made',
        'Granted',
        'Refused'
      ])
      expect(new Set(cellTexts(result, 'type'))).toEqual(
        new Set(['Update registered ORS'])
      )
      expect(result).toContain('Porto Plasticos Lda')
      expect(result).toContain('Showing 1-5 of 5')
      const typeSelect = result.slice(
        result.indexOf('name="type"'),
        result.indexOf('</select>', result.indexOf('name="type"'))
      )
      expect(
        [...typeSelect.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])
      ).toEqual(['', 'new-registered-ors', 'update-registered-ors'])
    })

    // RA-697 task 014: its row on the accredited exporter's list leads to it.
    test('opens the seeded exporter’s registration-only ORS update on Dragon', async () => {
      const itemId = `0000${currentYear()}-0000-0001-a000-050018000012`
      const { statusCode, result } = await get(
        `${listUrl(MANAGE_EXPORTER_ORG.orgId, exporterRegistrationNumber(currentYear(), MANAGE_EXPORTER_ORG.orgId), 'Plastic')}/${itemId}`
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        /data-testid="page-heading"[^>]*>\s*Dragon Recyclers \(004\)\s*</
      )
      expect(result).toMatch(/data-testid="header-status"[\s\S]*?Refused/)
      expect(result).toContain('Saigon Port Storage')
      expect(result).toContain(
        `CR${String(currentYear()).slice(-2)}050018A012-1`
      )
    })

    // The stub's submitted New approved and New registered ORSs.
    test.each([
      [
        1,
        'Klang Polymer Recovery Sdn Bhd (005)',
        [
          '22 Jalan Perusahaan, Port Klang, Selangor, 42000, Malaysia',
          'B3011',
          'klang-bes-evidence.pdf'
        ]
      ],
      [
        2,
        'Bordeaux Plastiques SAS (006)',
        ['30 Quai de Bacalan, Bordeaux, 33300, France']
      ]
    ])(
      'opens the seeded exporter’s submitted new ORS %i',
      async (item, heading, details) => {
        const year = currentYear()
        const itemId = `0000${year}-0000-000${item}-a000-050018000014`
        const { statusCode, result } = await get(
          `${listUrl(MANAGE_EXPORTER_ORG.orgId, exporterRegistrationNumber(year, MANAGE_EXPORTER_ORG.orgId), 'Plastic')}/${itemId}`
        )

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toMatch(
          new RegExp(
            `data-testid="page-heading"[^>]*>\\s*${heading.replace(/[()]/g, '\\$&')}\\s*<`
          )
        )
        expect(result).toMatch(/data-testid="header-status"[\s\S]*?Submitted/)
        for (const detail of details) {
          expect(result).toContain(detail)
        }
        expect(result).toContain(
          `CR${String(year).slice(-2)}050018A014-${item}`
        )
      }
    )

    // Its interim site, an addition, tagged New with no number.
    test('lists the seeded submitted New approved ORS’s interim site as New', async () => {
      const year = currentYear()
      const itemId = `0000${year}-0000-0001-a000-050018000014`
      const { statusCode, result } = await get(
        `${listUrl(MANAGE_EXPORTER_ORG.orgId, exporterRegistrationNumber(year, MANAGE_EXPORTER_ORG.orgId), 'Plastic')}/${itemId}`
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toMatch(
        /data-testid="interim-sites-heading"[^>]*>\s*Interim site changes \(1\)\s*</
      )
      expect(result).toMatch(
        /-line">Singapore Transfer Terminal, Singapore, R13<\/span>\s*<strong[^>]*-state">New</
      )
    })

    test('shows the no-results message for the org with no change requests', async () => {
      const { statusCode, result } = await get(
        listUrl(
          NO_CHANGE_REQUESTS_ORG.orgId,
          exporterRegistrationNumber(
            currentYear(),
            NO_CHANGE_REQUESTS_ORG.orgId
          ),
          'Plastic'
        )
      )

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="no-results-title"')
    })
  })
})
