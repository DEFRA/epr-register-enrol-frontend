import { describe, expect, test } from 'vitest'

import {
  approvedSiteActions,
  registeredSiteActions,
  changeRequestsSummary,
  findRequestSite
} from './view-model.js'

describe('findRequestSite', () => {
  const view = (sites, requestSites) => ({
    sites,
    activeRequest: { sites: requestSites }
  })

  test('finds the request site by the site key', () => {
    const item = { siteId: 901807 }
    expect(findRequestSite(view([], [item]), '901807')).toBe(item)
  })

  // RA-697: as isItemForSite, a registration-only item's siteId is its ORS
  // id's integer value, not the accreditation's key for the ORS.
  test('matches by ORS id when the item and the site both have one', () => {
    const item = { siteId: 4, orsId: '004' }
    const sites = [
      { siteId: 901807, orsId: '004' },
      { siteId: 4, orsId: '003' }
    ]
    expect(findRequestSite(view(sites, [item]), 901807)).toBe(item)
    expect(findRequestSite(view(sites, [item]), 4)).toBeUndefined()
  })

  test('finds nothing with no draft', () => {
    expect(findRequestSite({ sites: [], activeRequest: null }, 1)).toBe(
      undefined
    )
  })
})

describe('changeRequestsSummary', () => {
  test('copes with a view with no sites list', () => {
    const summary = changeRequestsSummary({ activeRequest: null })
    expect(summary.pendingRequestStatus(1)).toBeNull()
    expect(summary.readyForSubmissionCount).toBe(0)
  })
})

const APP = 'a26000000000000000050018'

describe('approvedSiteActions (RA-682, RA-676)', () => {
  test('an approved ORS with no active item offers Change and Withdraw', () => {
    expect(approvedSiteActions(APP, 7, null)).toEqual({
      pending: false,
      inProgress: false,
      changeUrl: `/accreditation/manage-overseas-sites/${APP}/update/7`,
      withdrawUrl: `/accreditation/manage-overseas-sites/${APP}/withdraw/7`
    })
  })

  test.each([
    ['a Submitted request', 'Submitted', { pending: true, inProgress: false }],
    ['the draft', 'InProgress', { pending: false, inProgress: true }]
  ])('%s holds it: no link', (_, status, held) => {
    expect(approvedSiteActions(APP, 7, status)).toEqual({
      ...held,
      changeUrl: null,
      withdrawUrl: null
    })
  })
})

describe('registeredSiteActions (RA-492)', () => {
  test('a registered ORS with no active item offers Add to accreditation', () => {
    expect(registeredSiteActions(APP, 7, null)).toEqual({
      pending: false,
      inProgress: false,
      addUrl: `/accreditation/manage-overseas-sites/${APP}/sites/7`
    })
  })

  test.each(['Submitted', 'InProgress'])(
    'a %s request holds it: no link',
    (status) => {
      expect(registeredSiteActions(APP, 7, status).addUrl).toBeNull()
    }
  )

  test('registration only: nothing to add it to', () => {
    expect(registeredSiteActions(null, 7, null).addUrl).toBeNull()
  })
})
