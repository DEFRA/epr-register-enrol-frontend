import { describe, expect, test } from 'vitest'

import {
  approvedSiteActions,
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
    expect(summary.isInDraftRequest(1)).toBe(false)
    expect(summary.isWithdrawalInDraft(1)).toBe(false)
    expect(summary.readyForSubmissionCount).toBe(0)
  })

  // RA-676
  test('says whether the draft item for an ORS withdraws it', () => {
    const summary = changeRequestsSummary({
      sites: [],
      activeRequest: {
        sites: [
          { siteId: 1, changeType: 'deaccredit-overseas-site' },
          { siteId: 2, changeType: 'update-overseas-site' }
        ]
      }
    })
    expect(summary.isWithdrawalInDraft(1)).toBe(true)
    expect(summary.isWithdrawalInDraft(2)).toBe(false)
    expect(summary.isWithdrawalInDraft(3)).toBe(false)
  })
})

const APP = 'a26000000000000000050018'

describe('approvedSiteActions (RA-682, RA-676)', () => {
  test('an approved ORS with no active item offers Change and Withdraw', () => {
    expect(approvedSiteActions(APP, 7, null, false)).toEqual({
      pending: false,
      inProgress: false,
      viewUrl: null,
      changeUrl: `/accreditation/manage-overseas-sites/${APP}/update/7`,
      withdrawUrl: `/accreditation/manage-overseas-sites/${APP}/withdraw/7`
    })
  })

  test('a Submitted request holds it: Pending and no link', () => {
    expect(approvedSiteActions(APP, 7, 'Submitted', false)).toEqual({
      pending: true,
      inProgress: false,
      viewUrl: null,
      changeUrl: null,
      withdrawUrl: null
    })
  })

  test('its update in the draft is In progress, with View to the update and no Withdraw', () => {
    expect(approvedSiteActions(APP, 7, 'InProgress', true)).toEqual({
      pending: false,
      inProgress: true,
      viewUrl: `/accreditation/manage-overseas-sites/${APP}/update/7`,
      changeUrl: null,
      withdrawUrl: null
    })
  })

  test('its withdrawal in the draft is In progress, with View to the withdrawal', () => {
    expect(approvedSiteActions(APP, 7, 'InProgress', true, true)).toEqual({
      pending: false,
      inProgress: true,
      viewUrl: `/accreditation/manage-overseas-sites/${APP}/withdraw/7`,
      changeUrl: null,
      withdrawUrl: null
    })
  })

  test('a draft held for a site in another request shows no View', () => {
    expect(approvedSiteActions(APP, 7, 'InProgress', false).viewUrl).toBeNull()
  })
})
