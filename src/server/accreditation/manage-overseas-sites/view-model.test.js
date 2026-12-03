import { describe, expect, test } from 'vitest'

import {
  approvedSiteActions,
  buildSummaryRows,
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
          { siteId: 1, changeType: 'withdraw-overseas-site' },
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

describe('buildSummaryRows: BES evidence a withdrawn ORS holds (RA-676)', () => {
  const t = (key) => key
  const file = { fileId: 'f1', filename: 'held.pdf' }
  const rows = (validTo, missingFields) =>
    buildSummaryRows({
      t,
      applicationId: 'a1',
      entry: {
        siteId: 7,
        lockedFields: [],
        site: { validTo, besEvidence: { besEvidenceUploads: [file] } }
      },
      requestSite: {
        effective: {},
        besEvidenceRequired: true,
        missingFields,
        besEvidence: { besEvidenceUploads: [file] }
      }
    }).find((row) => row.files)

  test('lists the held files with a remove link, and is not missing when they count', () => {
    const row = rows('2026-01-01', [])
    expect(row.missing).toBe(false)
    expect(row.files[0].deleteUrl).toBeTruthy()
    expect(row.value).toBe('held.pdf')
  })

  test('is missing when the backend says the held files no longer count', () => {
    expect(rows('2026-01-01', ['besEvidence']).missing).toBe(true)
  })

  test('an ORS that was never withdrawn keeps its files without a remove link', () => {
    const row = rows(undefined, [])
    expect(row.files[0].deleteUrl).toBeNull()
    expect(row.missing).toBe(true)
  })
})
