import { describe, expect, test } from 'vitest'

import { stubReaccreditationOffer } from './stub-reaccreditation-offer.js'

const THIS_YEAR = 2027
const query = {
  registrationId: 'REG001',
  materialType: 'Plastic',
  thisYear: THIS_YEAR
}

// As the stub's raw applications.
const app = (year, overrides = {}) => ({
  applicationStatus: 'Approved',
  accreditationReference: `A${year}`,
  material: 'plastic',
  registrationId: 'REG001',
  yearlyMetrics: { year: String(year) },
  createdAt: `${year - 1}-09-01T09:00:00Z`,
  dateLastEdited: `${year - 1}-09-01T09:00:00Z`,
  ...overrides
})

const offer = (year, action) => ({
  offer: { year, action },
  thisYear: THIS_YEAR
})
const noOffer = { offer: null, thisYear: THIS_YEAR }

describe('stubReaccreditationOffer', () => {
  test('offers to start next year when this year is Approved', () => {
    expect(stubReaccreditationOffer([app(THIS_YEAR)], query)).toEqual(
      offer(THIS_YEAR + 1, 'Start')
    )
  })

  test('offers to start this year when Approved only in an earlier year', () => {
    expect(stubReaccreditationOffer([app(THIS_YEAR - 2)], query)).toEqual(
      offer(THIS_YEAR, 'Start')
    )
  })

  test.each(['Saved', 'Started'])(
    'offers to continue a year whose application is %s',
    (applicationStatus) => {
      expect(
        stubReaccreditationOffer(
          [app(THIS_YEAR), app(THIS_YEAR + 1, { applicationStatus })],
          query
        )
      ).toEqual(offer(THIS_YEAR + 1, 'Continue'))
    }
  )

  test('offers to continue a draft even when the latest earlier approval has no accreditation number', () => {
    expect(
      stubReaccreditationOffer(
        [
          app(THIS_YEAR, { accreditationReference: null }),
          app(THIS_YEAR + 1, { applicationStatus: 'Saved' })
        ],
        query
      )
    ).toEqual(offer(THIS_YEAR + 1, 'Continue'))
  })

  test('offers to continue a draft even when nothing earlier was Approved', () => {
    expect(
      stubReaccreditationOffer(
        [app(THIS_YEAR, { applicationStatus: 'Saved' })],
        query
      )
    ).toEqual(offer(THIS_YEAR, 'Continue'))
  })

  test.each(['Withdrawn', 'Rejected'])(
    'offers a year again when its only application was %s',
    (applicationStatus) => {
      expect(
        stubReaccreditationOffer(
          [app(THIS_YEAR), app(THIS_YEAR + 1, { applicationStatus })],
          query
        )
      ).toEqual(offer(THIS_YEAR + 1, 'Start'))
    }
  )

  test.each([
    [
      'nothing was ever Approved',
      [app(THIS_YEAR, { applicationStatus: 'Submitted' })]
    ],
    [
      'the latest earlier approval has no accreditation number',
      [app(THIS_YEAR, { accreditationReference: null })]
    ],
    [
      'next year is already submitted',
      [app(THIS_YEAR), app(THIS_YEAR + 1, { applicationStatus: 'Submitted' })]
    ],
    [
      'only another registration or material was Approved',
      [
        app(THIS_YEAR, { registrationId: 'REG999' }),
        app(THIS_YEAR, { material: 'wood' })
      ]
    ]
  ])('offers nothing when %s', (_label, applications) => {
    expect(stubReaccreditationOffer(applications, query)).toEqual(noOffer)
  })

  test('reads the year and material from older-shaped applications', () => {
    expect(
      stubReaccreditationOffer(
        [
          app(THIS_YEAR, {
            yearlyMetrics: undefined,
            year: String(THIS_YEAR),
            material: undefined,
            materialType: 'Plastic'
          })
        ],
        query
      )
    ).toEqual(offer(THIS_YEAR + 1, 'Start'))
  })

  test('judges by the approval in the latest earlier year', () => {
    expect(
      stubReaccreditationOffer(
        [app(THIS_YEAR - 1), app(THIS_YEAR, { accreditationReference: null })],
        query
      )
    ).toEqual(noOffer)
  })

  test('judges by the latest-edited approval within the same year', () => {
    expect(
      stubReaccreditationOffer(
        [
          app(THIS_YEAR, {
            createdAt: '2026-06-01T09:00:00Z',
            dateLastEdited: '2026-01-01T09:00:00Z'
          }),
          app(THIS_YEAR, {
            accreditationReference: null,
            createdAt: '2026-01-01T09:00:00Z',
            dateLastEdited: '2026-06-01T09:00:00Z'
          })
        ],
        query
      )
    ).toEqual(noOffer)
  })

  const undated = app(THIS_YEAR, {
    accreditationReference: null,
    dateLastEdited: undefined
  })
  test.each([
    ['before', [undated, app(THIS_YEAR)]],
    ['after', [app(THIS_YEAR), undated]]
  ])(
    'treats an undated approval listed %s a dated one as the older',
    (_label, applications) => {
      expect(stubReaccreditationOffer(applications, query)).toEqual(
        offer(THIS_YEAR + 1, 'Start')
      )
    }
  )

  test('follows the latest-created live application in a year', () => {
    expect(
      stubReaccreditationOffer(
        [
          app(THIS_YEAR),
          app(THIS_YEAR + 1, {
            applicationStatus: 'Submitted',
            createdAt: '2027-01-01T09:00:00Z',
            dateLastEdited: '2027-06-01T09:00:00Z'
          }),
          app(THIS_YEAR + 1, {
            applicationStatus: 'Saved',
            createdAt: '2027-06-01T09:00:00Z',
            dateLastEdited: '2027-01-01T09:00:00Z'
          })
        ],
        query
      )
    ).toEqual(offer(THIS_YEAR + 1, 'Continue'))
  })
})
