import { describe, test, expect } from 'vitest'

import {
  APPLICATION_STATUS_TAGS,
  applicationStatusTag
} from './applicationStatusTags.js'

const t = (key) => key

describe('#applicationStatusTag', () => {
  test('pairs the status label with its tag colour', () => {
    expect(applicationStatusTag('Approved', t)).toEqual({
      text: 'common.applicationStatuses.Approved',
      classes: 'govuk-tag--green'
    })
  })

  test('gives an unknown status no colour', () => {
    expect(applicationStatusTag('Unknown', t).classes).toBe('')
  })

  // RA-875 (Q33-Q38): Submitted is blue and Queried yellow, as in Figma and
  // Case Management; every other status keeps its colour.
  test.each([
    ['Saved', 'govuk-tag--grey'],
    ['Draft', 'govuk-tag--grey'],
    ['Started', 'govuk-tag--blue'],
    ['NotStarted', 'govuk-tag--grey'],
    ['InProgress', 'govuk-tag--blue'],
    ['Submitted', 'govuk-tag--blue'],
    ['DulyMade', 'govuk-tag--turquoise'],
    ['Queried', 'govuk-tag--yellow'],
    ['Updated', 'govuk-tag--turquoise'],
    ['AwaitingDecision', 'govuk-tag--purple'],
    ['Approved', 'govuk-tag--green'],
    ['Rejected', 'govuk-tag--red'],
    ['Withdrawn', 'govuk-tag--grey']
  ])('%s is %s', (status, tagClass) => {
    expect(applicationStatusTag(status, t).classes).toBe(tagClass)
  })

  test('uses no light-blue tag', () => {
    const classes = Object.values(APPLICATION_STATUS_TAGS).map(
      (entry) => entry.tagClass
    )
    expect(classes).not.toContain('govuk-tag--light-blue')
  })
})
