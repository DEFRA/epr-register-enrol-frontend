import { readFileSync } from 'node:fs'
import { describe, test, expect } from 'vitest'

import { applicationStatusTag } from '../../common/constants/applicationStatusTags.js'
import {
  changeKindLabel,
  changeKindsFor,
  changeTypeLabel,
  filterItems,
  filterOptions,
  findItem,
  flattenItems,
  itemStatusTag,
  readFilters,
  sortItems,
  summariseByKind
} from './change-request-items.js'

const english = JSON.parse(
  readFileSync(
    new URL('../../../locales/en/translation.json', import.meta.url),
    'utf-8'
  )
)
const t = (key, values = {}) =>
  (key.split('.').reduce((node, part) => node?.[part], english) ?? key).replace(
    /{{(\w+)}}/g,
    (_, name) => values[name]
  )

const SUBMITTER = { fullName: 'Sam Patel', email: 'sam.patel@example.com' }

const siteItem = (itemId, overrides = {}) => ({
  siteId: 1,
  orsId: '001',
  siteName: 'Bharat Recycling',
  itemId,
  changeType: 'update-overseas-site',
  status: 'Submitted',
  validFrom: null,
  withdrawnAt: null,
  ...overrides
})

const request = (requestId, overrides = {}) => ({
  requestId,
  changeType: 'add-overseas-site',
  status: 'Submitted',
  createdAt: '2027-03-01T09:00:00Z',
  updatedAt: '2027-03-01T11:00:00Z',
  submittedAt: '2027-03-01T11:00:00Z',
  submittedBy: SUBMITTER,
  sites: [],
  tonnageBandUpgrade: null,
  ...overrides
})

const accreditationSites = [
  {
    siteId: 1,
    orsId: '001',
    site: {
      siteId: 1,
      siteName: 'Bharat Recycling',
      addressLine1: '1 Industrial Road',
      country: 'India'
    }
  },
  {
    siteId: 2,
    orsId: '002',
    site: {
      siteId: 2,
      siteName: 'Paris Paper',
      siteAddress: '2 Rue du Port, Paris, France',
      country: 'France'
    }
  }
]

describe('flattenItems', () => {
  test('gives a registered ORS update’s row the name and address the operator proposed', () => {
    const [row] = flattenItems(
      [
        request('r1', {
          sites: [
            siteItem('item-1', {
              selected: false,
              proposed: {
                siteName: 'Renamed Recycling',
                addressLine1: '9 New Road',
                country: 'Spain'
              }
            })
          ]
        })
      ],
      accreditationSites
    )

    expect(row.siteName).toBe('Renamed Recycling')
    expect(row.siteAddress).toBe('9 New Road, Spain')
  })

  test('gives an approved ORS update’s row the ORS’s own address', () => {
    const [row] = flattenItems(
      [
        request('r1', {
          sites: [
            siteItem('item-1', {
              selected: true,
              proposed: { addressLine1: '9 New Road', country: 'Spain' }
            })
          ]
        })
      ],
      accreditationSites
    )

    expect(row.siteAddress).toBe('1 Industrial Road, India')
  })

  test('gives one row per ORS item and per tonnage item, carrying its request’s fields and its own reference', () => {
    const rows = flattenItems(
      [
        request('r1', {
          sites: [
            siteItem('item-1', {
              caseManagementReference: 'IYC-ORS-2027-00001'
            }),
            siteItem('item-2', {
              siteId: 2,
              orsId: '002',
              siteName: 'Paris Paper',
              status: 'Queried',
              caseManagementReference: 'IYC-ORS-2027-00002'
            })
          ]
        }),
        request('r2', {
          submittedAt: null,
          submittedBy: null,
          status: 'InProgress',
          tonnageBandUpgrade: {
            itemId: 'item-3',
            changeType: 'upgrade-tonnage-band',
            status: 'InProgress',
            validFrom: null,
            withdrawnAt: null,
            requestedBand: 'UpTo5000'
          }
        })
      ],
      accreditationSites
    )

    expect(rows).toEqual([
      {
        itemId: 'item-1',
        changeType: 'update-overseas-site',
        selected: false,
        status: 'Submitted',
        chargePence: null,
        isTonnage: false,
        siteId: 1,
        orsId: '001',
        siteName: 'Bharat Recycling',
        siteAddress: '1 Industrial Road, India',
        submittedAt: '2027-03-01T11:00:00Z',
        submittedBy: SUBMITTER,
        updatedAt: '2027-03-01T11:00:00Z',
        reference: 'IYC-ORS-2027-00001'
      },
      expect.objectContaining({
        itemId: 'item-2',
        status: 'Queried',
        siteName: 'Paris Paper',
        reference: 'IYC-ORS-2027-00002',
        // Older ORS records carry only the flattened siteAddress.
        siteAddress: '2 Rue du Port, France'
      }),
      {
        itemId: 'item-3',
        changeType: 'upgrade-tonnage-band',
        selected: false,
        status: 'InProgress',
        chargePence: null,
        isTonnage: true,
        siteId: null,
        orsId: null,
        siteName: null,
        siteAddress: null,
        submittedAt: null,
        submittedBy: null,
        updatedAt: '2027-03-01T11:00:00Z',
        reference: null
      }
    ])
  })

  test('gives no rows when there are no requests', () => {
    expect(flattenItems([], accreditationSites)).toEqual([])
  })

  test('still lists an ORS item whose site is no longer on the accreditation, without an address', () => {
    const [row] = flattenItems(
      [
        request('r1', {
          sites: [siteItem('item-9', { siteId: 99, orsId: '099' })]
        })
      ],
      accreditationSites
    )

    expect(row).toMatchObject({ itemId: 'item-9', siteAddress: null })
  })

  // RA-659: a new ORS is on no site list until granted, nor ever once
  // refused, so its row reads its own answers.
  test.each(['Submitted', 'Rejected'])(
    'gives a %s new ORS the address from its own answers',
    (status) => {
      const [row] = flattenItems(
        [
          request('r1', {
            sites: [
              siteItem('item-new', {
                siteId: null,
                orsId: '012',
                siteName: 'Test ORS',
                changeType: 'add-new-overseas-site',
                status,
                answers: { addressLine1: '1 Odos Nea', country: 'Greece' }
              })
            ]
          })
        ],
        accreditationSites
      )

      expect(row).toMatchObject({
        itemId: 'item-new',
        siteAddress: '1 Odos Nea, Greece'
      })
    }
  )

  // RA-697: a registration-only item's siteId is its ORS id's integer value,
  // not the accreditation's key for the same ORS.
  test('finds a registration-only item’s site by ORS id', () => {
    const [row] = flattenItems(
      [
        request('r1', {
          sites: [
            siteItem('item-4', {
              siteId: 7,
              orsId: '002',
              siteName: 'Paris Paper'
            })
          ]
        })
      ],
      accreditationSites
    )

    expect(row).toMatchObject({
      itemId: 'item-4',
      siteId: 7,
      siteAddress: '2 Rue du Port, France'
    })
  })
})

describe('sortItems', () => {
  const row = (itemId, status, submittedAt, updatedAt = submittedAt) => ({
    itemId,
    status,
    submittedAt,
    updatedAt
  })
  const ids = (rows) => rows.map((r) => r.itemId)

  test('puts the statuses needing attention first, in the agreed order', () => {
    const date = '2027-03-01T09:00:00Z'
    const rows = [
      row('withdrawn', 'Withdrawn', date),
      row('refused', 'Rejected', date),
      row('granted', 'Approved', date),
      row('duly-made', 'DulyMade', date),
      row('updated', 'Updated', date),
      row('submitted', 'Submitted', date),
      row('in-progress', 'InProgress', null, date),
      row('queried', 'Queried', date)
    ]

    expect(ids(sortItems(rows))).toEqual([
      'queried',
      'in-progress',
      'submitted',
      'updated',
      'duly-made',
      'granted',
      'refused',
      'withdrawn'
    ])
  })

  test('orders items with the same status by submitted date, newest first', () => {
    const rows = [
      row('march', 'Submitted', '2027-03-01T09:00:00Z', '2027-09-01T09:00:00Z'),
      row('may', 'Submitted', '2027-05-01T09:00:00Z', '2027-05-01T09:00:00Z'),
      row('april', 'Submitted', '2027-04-01T09:00:00Z', '2027-04-01T09:00:00Z')
    ]

    expect(ids(sortItems(rows))).toEqual(['may', 'april', 'march'])
  })

  test('orders in progress items, which have no submitted date, by last updated, newest first', () => {
    const rows = [
      row('older', 'InProgress', null, '2027-02-01T09:00:00Z'),
      row('newer', 'InProgress', null, '2027-06-01T09:00:00Z')
    ]

    expect(ids(sortItems(rows))).toEqual(['newer', 'older'])
  })

  test('puts an unknown status after every known one', () => {
    const date = '2027-03-01T09:00:00Z'

    expect(
      ids(sortItems([row('odd', 'Expired', date), row('w', 'Withdrawn', date)]))
    ).toEqual(['w', 'odd'])
  })

  test('leaves its input unchanged', () => {
    const rows = [
      row('w', 'Withdrawn', '2027-03-01T09:00:00Z'),
      row('q', 'Queried', '2027-03-01T09:00:00Z')
    ]

    sortItems(rows)

    expect(ids(rows)).toEqual(['w', 'q'])
  })
})

// RA-659: RA-681's labels, approved or registered from the item's selected flag.
describe('changeTypeLabel', () => {
  test.each([
    ['add-overseas-site', false, 'Add registered ORS to accreditation'],
    ['add-overseas-site', true, 'Add registered ORS to accreditation'],
    ['update-overseas-site', true, 'Update approved ORS'],
    ['update-overseas-site', false, 'Update registered ORS'],
    ['update-overseas-site', undefined, 'Update registered ORS'],
    ['add-new-overseas-site', false, 'New registered ORS'],
    ['add-new-overseas-site', true, 'New approved ORS'],
    ['withdraw-overseas-site', true, 'Withdraw approved ORS'],
    ['upgrade-tonnage-band', false, 'Tonnage band upgrade'],
    ['remove-overseas-site', false, 'Change application'],
    [undefined, false, 'Change application']
  ])('labels %s (selected %s) as "%s"', (changeType, selected, label) => {
    expect(changeTypeLabel(changeType, t, selected)).toBe(label)
  })
})

describe('changeKindLabel', () => {
  test.each([
    ['new-registered-ors', 'New registered ORS'],
    ['new-approved-ors', 'New approved ORS'],
    ['add-overseas-site', 'Add registered ORS to accreditation'],
    ['update-registered-ors', 'Update registered ORS'],
    ['update-approved-ors', 'Update approved ORS'],
    ['withdraw-overseas-site', 'Withdraw approved ORS'],
    ['upgrade-tonnage-band', 'Tonnage band upgrade'],
    ['remove-overseas-site', 'Change application']
  ])('labels %s "%s"', (kind, label) => {
    expect(changeKindLabel(kind, t)).toBe(label)
  })
})

describe('changeKindsFor', () => {
  test('gives an accredited operator every kind, new before added, updated, withdrawn and the tonnage band, registered before approved', () => {
    expect(changeKindsFor({ isRegistrationOnly: false })).toEqual([
      'new-registered-ors',
      'new-approved-ors',
      'add-overseas-site',
      'update-registered-ors',
      'update-approved-ors',
      'withdraw-overseas-site',
      'upgrade-tonnage-band'
    ])
  })

  test('gives a registration-only operator only the registered ORS kinds', () => {
    expect(changeKindsFor({ isRegistrationOnly: true })).toEqual([
      'new-registered-ors',
      'update-registered-ors'
    ])
  })
})

describe('item status tags', () => {
  test.each([
    ['Queried', 'Queried', 'govuk-tag--orange'],
    ['InProgress', 'In progress', 'govuk-tag--blue'],
    ['Submitted', 'Submitted', 'govuk-tag--green'],
    ['Updated', 'Updated', 'govuk-tag--turquoise'],
    ['DulyMade', 'Duly made', 'govuk-tag--turquoise'],
    ['Approved', 'Granted', 'govuk-tag--green'],
    ['Rejected', 'Refused', 'govuk-tag--red'],
    ['Withdrawn', 'Withdrawn', 'govuk-tag--grey']
  ])('shows %s as %s with the shared colour', (status, text, classes) => {
    expect(applicationStatusTag(status, t)).toEqual({ text, classes })
  })

  test('calls an In progress item Ready to submit on the list', () => {
    expect(itemStatusTag('InProgress', t)).toEqual({
      text: 'Ready to submit',
      classes: 'govuk-tag--blue'
    })
  })

  test('keeps the shared label for every other status', () => {
    expect(itemStatusTag('Submitted', t)).toEqual(
      applicationStatusTag('Submitted', t)
    )
  })
})

describe('readFilters', () => {
  test('keeps a known status and type', () => {
    expect(
      readFilters({ status: 'Queried', type: 'upgrade-tonnage-band' })
    ).toEqual({ status: 'Queried', type: 'upgrade-tonnage-band' })
  })

  test.each([
    ['no query values', {}],
    ['the placeholders', { status: '', type: '' }],
    ['unknown values', { status: 'Expired', type: 'remove-overseas-site' }],
    ['the wrong case', { status: 'queried', type: 'UPGRADE-TONNAGE-BAND' }],
    ['repeated values', { status: ['Queried', 'Submitted'], type: ['a', 'b'] }]
  ])('ignores %s', (_, query) => {
    expect(readFilters(query)).toEqual({ status: null, type: null })
  })

  test('ignores an unknown value without dropping the other filter', () => {
    expect(
      readFilters({ status: 'Expired', type: 'add-overseas-site' })
    ).toEqual({ status: null, type: 'add-overseas-site' })
  })
})

describe('filterItems', () => {
  const rows = [
    {
      itemId: 'queried-add',
      status: 'Queried',
      changeType: 'add-overseas-site'
    },
    {
      itemId: 'queried-update',
      status: 'Queried',
      changeType: 'update-overseas-site'
    },
    {
      itemId: 'submitted-add',
      status: 'Submitted',
      changeType: 'add-overseas-site'
    },
    {
      itemId: 'granted-tonnage',
      status: 'Approved',
      changeType: 'upgrade-tonnage-band'
    },
    {
      itemId: 'submitted-approved-update',
      status: 'Submitted',
      changeType: 'update-overseas-site',
      selected: true
    }
  ]
  const ids = (filtered) => filtered.map((row) => row.itemId)

  test('keeps a registered and an approved ORS update apart', () => {
    expect(
      ids(filterItems(rows, { status: null, type: 'update-registered-ors' }))
    ).toEqual(['queried-update'])
    expect(
      ids(filterItems(rows, { status: null, type: 'update-approved-ors' }))
    ).toEqual(['submitted-approved-update'])
  })

  test('keeps every row with no filters', () => {
    expect(ids(filterItems(rows, { status: null, type: null }))).toEqual(
      ids(rows)
    )
  })

  test('filters by status', () => {
    expect(ids(filterItems(rows, { status: 'Queried', type: null }))).toEqual([
      'queried-add',
      'queried-update'
    ])
  })

  test('filters by type', () => {
    expect(
      ids(filterItems(rows, { status: null, type: 'add-overseas-site' }))
    ).toEqual(['queried-add', 'submitted-add'])
  })

  test('filters by status and type together', () => {
    expect(
      ids(filterItems(rows, { status: 'Queried', type: 'add-overseas-site' }))
    ).toEqual(['queried-add'])
  })

  test('gives no rows when nothing matches', () => {
    expect(
      filterItems(rows, { status: 'Withdrawn', type: 'add-overseas-site' })
    ).toEqual([])
  })

  test('leaves its input unchanged', () => {
    const input = [...rows]
    filterItems(input, { status: 'Queried', type: null })
    expect(input).toEqual(rows)
  })
})

describe('filterOptions', () => {
  const texts = (options) => options.map((option) => option.text)

  test('offers a placeholder then every status in sort order', () => {
    const { status } = filterOptions({ status: null, type: null }, t)

    expect(texts(status)).toEqual([
      'Select status',
      'Queried',
      'Ready to submit',
      'Submitted',
      'Updated',
      'Duly made',
      'Granted',
      'Refused',
      'Withdrawn'
    ])
    expect(status.map((option) => option.value)).toEqual([
      '',
      'Queried',
      'InProgress',
      'Submitted',
      'Updated',
      'DulyMade',
      'Approved',
      'Rejected',
      'Withdrawn'
    ])
  })

  test('offers a placeholder then every kind, in kind order', () => {
    const { type } = filterOptions({ status: null, type: null }, t)

    expect(type).toEqual([
      { value: '', text: 'Select type', selected: true },
      {
        value: 'new-registered-ors',
        text: 'New registered ORS',
        selected: false
      },
      { value: 'new-approved-ors', text: 'New approved ORS', selected: false },
      {
        value: 'add-overseas-site',
        text: 'Add registered ORS to accreditation',
        selected: false
      },
      {
        value: 'update-registered-ors',
        text: 'Update registered ORS',
        selected: false
      },
      {
        value: 'update-approved-ors',
        text: 'Update approved ORS',
        selected: false
      },
      {
        value: 'withdraw-overseas-site',
        text: 'Withdraw approved ORS',
        selected: false
      },
      {
        value: 'upgrade-tonnage-band',
        text: 'Tonnage band upgrade',
        selected: false
      }
    ])
  })

  test('selects the active filters', () => {
    const { status, type } = filterOptions(
      { status: 'DulyMade', type: 'update-approved-ors' },
      t
    )
    const selected = (options) =>
      options.filter((option) => option.selected).map((option) => option.value)

    expect(selected(status)).toEqual(['DulyMade'])
    expect(selected(type)).toEqual(['update-approved-ors'])
  })
})

describe('summariseByKind', () => {
  const row = (changeType, status, selected) => ({
    changeType,
    status,
    selected
  })

  test('gives each kind its highest-priority active status, in kind order', () => {
    expect(
      summariseByKind([
        row('upgrade-tonnage-band', 'DulyMade'),
        row('update-overseas-site', 'Submitted', true),
        row('update-overseas-site', 'Updated', true),
        row('update-overseas-site', 'Queried', true),
        row('add-overseas-site', 'Submitted'),
        row('add-overseas-site', 'InProgress'),
        row('add-new-overseas-site', 'Submitted', false),
        row('upgrade-tonnage-band', 'Updated')
      ])
    ).toEqual([
      { kind: 'new-registered-ors', status: 'Submitted' },
      { kind: 'add-overseas-site', status: 'InProgress' },
      { kind: 'update-approved-ors', status: 'Queried' },
      { kind: 'upgrade-tonnage-band', status: 'Updated' }
    ])
  })

  test('gives a registered and an approved ORS their own entries, registered first', () => {
    expect(
      summariseByKind([
        row('add-new-overseas-site', 'Submitted', true),
        row('update-overseas-site', 'Queried', true),
        row('update-overseas-site', 'Submitted'),
        row('add-new-overseas-site', 'InProgress', false)
      ])
    ).toEqual([
      { kind: 'new-registered-ors', status: 'InProgress' },
      { kind: 'new-approved-ors', status: 'Submitted' },
      { kind: 'update-registered-ors', status: 'Submitted' },
      { kind: 'update-approved-ors', status: 'Queried' }
    ])
  })

  test('ignores final items, even when they outnumber the active ones', () => {
    expect(
      summariseByKind([
        row('update-overseas-site', 'Approved', true),
        row('update-overseas-site', 'Rejected', true),
        row('update-overseas-site', 'DulyMade', true),
        row('update-overseas-site', 'Withdrawn', true)
      ])
    ).toEqual([{ kind: 'update-approved-ors', status: 'DulyMade' }])
  })

  test('gives no entry to a kind whose items are all final', () => {
    expect(
      summariseByKind([
        row('add-overseas-site', 'Approved'),
        row('add-overseas-site', 'Rejected'),
        row('upgrade-tonnage-band', 'Withdrawn'),
        row('update-overseas-site', 'Submitted', true)
      ])
    ).toEqual([{ kind: 'update-approved-ors', status: 'Submitted' }])
  })

  test('is empty with no items, or only final ones', () => {
    expect(summariseByKind([])).toEqual([])
    expect(
      summariseByKind([
        row('add-overseas-site', 'Approved'),
        row('upgrade-tonnage-band', 'Rejected')
      ])
    ).toEqual([])
  })

  test('lists a type it does not know after the known ones', () => {
    expect(
      summariseByKind([
        row('remove-overseas-site', 'Submitted'),
        row('upgrade-tonnage-band', 'Submitted')
      ])
    ).toEqual([
      { kind: 'upgrade-tonnage-band', status: 'Submitted' },
      { kind: 'remove-overseas-site', status: 'Submitted' }
    ])
  })
})

describe('findItem', () => {
  const ors = { itemId: 'aaaaaaaa-0000-4000-8000-000000000001', siteId: 1 }
  const tonnage = { itemId: 'aaaaaaaa-0000-4000-8000-000000000002' }
  const requests = [
    { requestId: 'r2', sites: [], tonnageBandUpgrade: tonnage },
    { requestId: 'r1', sites: [ors], tonnageBandUpgrade: null }
  ]

  test('finds an ORS item and its request', () => {
    expect(findItem(requests, ors.itemId)).toEqual({
      request: requests[1],
      item: ors,
      isTonnage: false
    })
  })

  test('finds a tonnage band upgrade item and its request', () => {
    expect(findItem(requests, tonnage.itemId)).toEqual({
      request: requests[0],
      item: tonnage,
      isTonnage: true
    })
  })

  test('ignores the case of the id', () => {
    expect(findItem(requests, ors.itemId.toUpperCase())?.item).toBe(ors)
  })

  test('returns null for an unknown id', () => {
    expect(
      findItem(requests, 'aaaaaaaa-0000-4000-8000-000000000009')
    ).toBeNull()
  })
})
