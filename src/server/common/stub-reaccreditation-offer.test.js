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
  ...overrides
})

const offer = (year, action) => ({ offer: { year, action } })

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
    expect(stubReaccreditationOffer(applications, query)).toEqual({
      offer: null
    })
  })
})
