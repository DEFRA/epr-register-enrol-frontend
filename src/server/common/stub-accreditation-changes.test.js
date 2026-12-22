import { describe, test, expect, beforeEach } from 'vitest'
import {
  seedStubChangeRequest,
  stubAccreditationChanges
} from './stub-accreditation-changes.js'
import { currentYear } from './helpers/currentYear.js'

const BASE = '/api/v1/accreditation-changes/50018'

function deps(application) {
  return {
    getApplication: async () => application,
    initiateUpload: async () => ({ fileUploadId: 'up-1' }),
    getUploadStatus: async () => ({ form: { file: { filename: 'bes.pdf' } } })
  }
}

// Steel, so conditions of export are asked; site 2 holds the Basel/OECD code
// and rejected loads its registration gave it.
function application(overrides = {}) {
  return {
    applicationStatus: 'Approved',
    isExporter: true,
    materialType: 'Steel',
    overseasSites: {
      sites: [
        { siteId: 1, orsId: '001', selected: true, country: 'Germany' },
        {
          siteId: 2,
          orsId: '002',
          selected: false,
          country: 'India',
          code1: 'B3011',
          repatriatedLoads: 'Returned to the UK.'
        }
      ]
    },
    ...overrides
  }
}

let appSeq = 0

describe('stubAccreditationChanges (RA-492)', () => {
  let base
  let d

  beforeEach(() => {
    appSeq += 1
    base = `${BASE}/app-${appSeq}`
    d = deps(application())
  })

  const call = (method, rest, body) =>
    stubAccreditationChanges(method, `${base}${rest}`, body, d)

  test('an approved ORS lists the answers it lacks as addable, with its held Basel codes (RA-935)', async () => {
    d = deps(
      application({
        overseasSites: {
          sites: [
            { siteId: 1, orsId: '001', selected: true, country: 'Germany' },
            {
              siteId: 2,
              orsId: '002',
              selected: true,
              country: 'India',
              operationCodes: ['R4'],
              code1: 'B3011',
              conditionsOfExport: false
            },
            { siteId: 3, orsId: '003', selected: false, country: 'France' }
          ]
        }
      })
    )

    const view = await call('get', '')

    expect(view.sites.map(({ addableFields }) => addableFields)).toEqual([
      ['operationCodes', 'baselCodes', 'conditionsOfExport'],
      [],
      []
    ])
    expect(view.sites.map(({ heldBaselCodes }) => heldBaselCodes)).toEqual([
      [],
      ['B3011'],
      []
    ])
  })

  test('an approved ORS of a material not asked conditions of export cannot add them (RA-935)', async () => {
    d = deps(application({ materialType: 'Plastic' }))

    const view = await call('get', '')

    expect(view.sites[0].addableFields).toEqual([
      'operationCodes',
      'baselCodes'
    ])
  })

  test('404 for an unknown application, route, site, or a site not in the draft', async () => {
    d = deps(null)
    await expect(call('get', '')).rejects.toMatchObject({ status: 404 })
    d = deps(application())
    await expect(call('get', '/nope')).rejects.toMatchObject({ status: 404 })
    await expect(
      call('post', '/requests/current/sites', { siteId: 99 })
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      call('patch', '/requests/current/sites/2', {})
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      call('post', '/requests/current/submit', {})
    ).rejects.toMatchObject({ status: 404 })
  })

  // RA-875: the stub records no payments, so it owes none, as when the
  // payment statuses were not stubbed and a page read none.
  test('reads no payment statuses', async () => {
    expect(await call('get', '/payment-status')).toEqual([])
  })

  test('adding a site already in the draft does not add it twice', async () => {
    await call('post', '/requests/current/sites', { siteId: 2 })
    const draft = await call('post', '/requests/current/sites', { siteId: 2 })
    expect(draft.sites).toHaveLength(1)
  })

  test('409 for an application that is not a granted exporter', async () => {
    d = deps(application({ applicationStatus: 'Submitted' }))
    await expect(call('get', '')).rejects.toMatchObject({ status: 409 })
  })

  test('add, fill in, submit: the site becomes pending and cannot be added again', async () => {
    const view = await call('get', '')
    expect(view.sites.map((s) => s.accreditationStatus)).toEqual([
      'Approved',
      'Registered'
    ])
    await expect(
      call('post', '/requests/current/sites', { siteId: 1 })
    ).rejects.toMatchObject({ status: 409 })

    const draft = await call('post', '/requests/current/sites', { siteId: 2 })
    expect(draft.sites[0].missingFields).toEqual([
      'coordinates',
      'operationCodes',
      'conditionsOfExport',
      'besEvidence'
    ])
    await expect(
      call('patch', '/requests/current/sites/2', { country: 'France' })
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      call('post', '/requests/current/submit', {})
    ).rejects.toMatchObject({
      status: 422
    })

    await call('patch', '/requests/current/sites/2', {
      coordinates: '1.000000, 2.000000',
      operationCodes: ['R3'],
      conditionsOfExport: false
    })
    const complete = await call(
      'post',
      '/requests/current/sites/2/bes-evidence/files',
      { fileUploadId: 'up-1' }
    )
    expect(complete.isComplete).toBe(true)
    await expect(
      call('delete', '/requests/current/sites/2/bes-evidence/files/nope')
    ).rejects.toMatchObject({ status: 404 })
    const removed = await call(
      'delete',
      '/requests/current/sites/2/bes-evidence/files/up-1'
    )
    expect(removed.sites[0].missingFields).toEqual(['besEvidence'])
    await call('post', '/requests/current/sites/2/bes-evidence/files', {
      fileUploadId: 'up-1'
    })
    expect(complete.charge.totalPence).toBe(32800)

    const submitted = await call('post', '/requests/current/submit', {
      fullName: 'Jane'
    })
    expect(submitted.status).toBe('Submitted')
    const after = await call('get', '')
    expect(after.activeRequest).toBeNull()
    expect(after.sites[1].pendingRequestStatus).toBe('Submitted')
    await expect(
      call('post', '/requests/current/sites', { siteId: 2 })
    ).rejects.toMatchObject({ status: 409 })
  })

  test('removing the last site deletes the draft', async () => {
    await call('post', '/requests/current/sites', { siteId: 2 })
    expect(await call('delete', '/requests/current/sites/2')).toBeNull()
  })
})

describe('stubAccreditationChanges ORS updates (RA-682)', () => {
  let base
  let d
  const UPDATE = 'update-overseas-site'
  const ORS = {
    siteId: 1,
    orsId: '001',
    selected: true,
    siteName: 'Berlin Recycling',
    country: 'Germany',
    townOrCity: 'Berlin',
    // Holds every answer, so its update has none to add (RA-935).
    operationCodes: ['R3'],
    code1: 'B3011',
    conditionsOfExport: true,
    interimSites: [{ siteId: 11, siteName: 'Hub', country: 'Germany' }]
  }

  beforeEach(() => {
    appSeq += 1
    base = `${BASE}/app-${appSeq}`
    d = deps(
      application({
        year: 2026,
        overseasSites: {
          sites: [ORS, { siteId: 2, orsId: '002', selected: false }]
        }
      })
    )
  })

  const call = (method, rest, body) =>
    stubAccreditationChanges(method, `${base}${rest}`, body, d)
  const SITE = '/requests/current/sites/1'
  const start = () =>
    call('post', '/requests/current/sites', { siteId: 1, changeType: UPDATE })

  test('an accredited ORS can be updated, a registered one only added', async () => {
    await expect(
      call('post', '/requests/current/sites', { siteId: 1 })
    ).rejects.toMatchObject({ status: 409 })
    await expect(
      call('post', '/requests/current/sites', { siteId: 2, changeType: UPDATE })
    ).rejects.toMatchObject({ status: 409 })

    const draft = await start()
    expect(draft.sites[0]).toMatchObject({
      changeType: UPDATE,
      siteName: 'Berlin Recycling',
      proposed: expect.objectContaining({ townOrCity: 'Berlin' }),
      interimSiteChanges: [],
      missingFields: ['changes'],
      isComplete: false
    })
    expect(draft.charge).toMatchObject({ chargeableSites: 0, totalPence: 0 })
  })

  test('a patch changes the proposed details only', async () => {
    await start()
    const draft = await call('patch', SITE, {
      siteName: 'Berlin Recyclers',
      addressLine2: '',
      country: 'Germany'
    })
    expect(draft.sites[0].proposed).toMatchObject({
      siteName: 'Berlin Recyclers',
      addressLine2: null,
      townOrCity: 'Berlin'
    })
    expect(draft.sites[0].previous.siteName).toBe('Berlin Recycling')
    expect(draft.sites[0].siteName).toBe('Berlin Recyclers')
  })

  test('an update takes new BES evidence, which is a change, and can remove it', async () => {
    await start()
    const added = await call('post', `${SITE}/bes-evidence/files`, {
      fileUploadId: 'up-1'
    })
    expect(added.sites[0]).toMatchObject({
      besEvidence: { besEvidenceUploads: [{ fileId: 'up-1' }] },
      missingFields: [],
      isComplete: true
    })
    const removed = await call('delete', `${SITE}/bes-evidence/files/up-1`)
    expect(removed.sites[0].missingFields).toEqual(['changes'])
  })

  test('an update is complete once it changes a detail', async () => {
    await start()
    const draft = await call('patch', SITE, { townOrCity: 'Potsdam' })
    expect(draft.sites[0]).toMatchObject({
      missingFields: [],
      isComplete: true
    })
  })

  test('changing an interim site back to what it holds drops the change', async () => {
    await start()
    await call('patch', `${SITE}/interim-sites/11`, { siteName: 'Hub 2' })
    const draft = await call('patch', `${SITE}/interim-sites/11`, {
      siteName: 'Hub',
      country: 'Germany',
      operationCodes: []
    })
    expect(draft.sites[0].interimSiteChanges).toEqual([])
  })

  test('interim sites are added, changed, removed and undone', async () => {
    await start()
    let draft = await call('post', `${SITE}/interim-sites`, {
      siteName: 'Depot'
    })
    const added = draft.sites[0].interimSiteChanges[0]
    expect(added).toMatchObject({ action: 'add', interimSiteId: null })

    draft = await call(
      'patch',
      `${SITE}/interim-site-changes/${added.changeId}`,
      { siteName: 'Depot 2' }
    )
    expect(draft.sites[0].interimSiteChanges[0].proposed.siteName).toBe(
      'Depot 2'
    )

    await call('patch', `${SITE}/interim-sites/11`, { siteName: 'Hub 2' })
    draft = await call('delete', `${SITE}/interim-sites/11`)
    const changes = draft.sites[0].interimSiteChanges
    expect(changes.map((c) => c.action)).toEqual(['add', 'remove'])

    draft = await call(
      'delete',
      `${SITE}/interim-site-changes/${changes[1].changeId}`
    )
    expect(draft.sites[0].interimSiteChanges).toHaveLength(1)
  })

  test('404 for an unknown interim site or change, or an item that is not an update', async () => {
    await start()
    await expect(
      call('patch', `${SITE}/interim-sites/99`, {})
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      call('delete', `${SITE}/interim-site-changes/nope`)
    ).rejects.toMatchObject({ status: 404 })
    await call('post', '/requests/current/sites', { siteId: 2 })
    await expect(
      call('post', '/requests/current/sites/2/interim-sites', {})
    ).rejects.toMatchObject({ status: 404 })
  })

  test('a request with an add as well is charged for the add alone', async () => {
    await start()
    const draft = await call('post', '/requests/current/sites', { siteId: 2 })
    expect(draft.charge.chargeableSites).toBe(1)
  })
})

// RA-676: withdrawing an accredited ORS, as the backend does.
describe('stubAccreditationChanges ORS withdrawals (RA-676)', () => {
  let base
  let d
  const WITHDRAW = 'withdraw-overseas-site'
  const UPDATE = 'update-overseas-site'
  const SITE = '/requests/current/sites/1'

  beforeEach(() => {
    appSeq += 1
    base = `${BASE}/app-${appSeq}`
    d = deps(
      application({
        year: 2026,
        overseasSites: {
          sites: [
            {
              siteId: 1,
              orsId: '001',
              selected: true,
              siteName: 'Berlin Recycling',
              country: 'Germany',
              coordinates: '52.5, 13.4',
              operationCodes: ['R3'],
              conditionsOfExport: true
            },
            { siteId: 2, orsId: '002', selected: false },
            {
              // Withdrawn from the accreditation earlier, with its answers kept.
              siteId: 3,
              orsId: '003',
              selected: false,
              validTo: '2026-03-01T00:00:00.000Z',
              country: 'France',
              coordinates: '48.8, 2.3',
              operationCodes: ['R4'],
              conditionsOfExport: false
            }
          ]
        }
      })
    )
  })

  const call = (method, rest, body) =>
    stubAccreditationChanges(method, `${base}${rest}`, body, d)
  const withdraw = (siteId = 1) =>
    call('post', '/requests/current/sites', { siteId, changeType: WITHDRAW })

  test('an accredited ORS can be withdrawn, a registered one cannot', async () => {
    await expect(withdraw(2)).rejects.toMatchObject({ status: 409 })
    await expect(withdraw(99)).rejects.toMatchObject({ status: 404 })

    const draft = await withdraw()
    expect(draft.sites[0]).toMatchObject({
      changeType: WITHDRAW,
      status: 'InProgress',
      missingFields: [],
      isComplete: true,
      besEvidenceRequired: false
    })
    expect(draft.charge).toMatchObject({ chargeableSites: 0, totalPence: 0 })
    expect(draft.isComplete).toBe(true)
  })

  test('withdrawing the same ORS again keeps one item', async () => {
    await withdraw()
    const again = await withdraw()
    expect(again.sites).toHaveLength(1)
  })

  test('an ORS with another change in the draft cannot be withdrawn, nor changed while withdrawn (Q8)', async () => {
    await call('post', '/requests/current/sites', {
      siteId: 1,
      changeType: UPDATE
    })
    await expect(withdraw()).rejects.toMatchObject({ status: 409 })
    await call('delete', SITE)

    await withdraw()
    await expect(
      call('post', '/requests/current/sites', { siteId: 1, changeType: UPDATE })
    ).rejects.toMatchObject({ status: 409 })
  })

  test('a withdrawal holds nothing to patch', async () => {
    await withdraw()
    await expect(
      call('patch', SITE, { siteName: 'Other' })
    ).rejects.toMatchObject({ status: 409 })
  })

  test('a withdrawal with an add is charged for the add alone', async () => {
    await withdraw()
    const draft = await call('post', '/requests/current/sites', { siteId: 2 })

    expect(draft.charge.chargeableSites).toBe(1)
  })

  test('submitting a withdrawal needs no payment, gives it a reference, and holds the ORS', async () => {
    await withdraw()
    const submitted = await call('post', '/requests/current/submit', {
      fullName: 'Jane Smith',
      jobTitle: 'Director'
    })

    expect(submitted).toMatchObject({
      status: 'Submitted',
      charge: { chargeableSites: 0, totalPence: 0 }
    })
    expect(submitted.sites[0]).toMatchObject({
      status: 'Submitted',
      caseManagementReference: expect.stringMatching(/^IYC-ORS-/)
    })
    // The ORS stays approved, and is now pending.
    const view = await call('get', '')
    expect(view.sites.find((s) => s.siteId === 1)).toMatchObject({
      accreditationStatus: 'Approved',
      pendingRequestStatus: 'Submitted'
    })
    await expect(withdraw()).rejects.toMatchObject({ status: 409 })
  })

  test('a withdrawn ORS locks no answers, so it is added again with them editable (Q9)', async () => {
    const view = await call('get', '')
    const byId = (id) => view.sites.find((s) => s.siteId === id)

    expect(byId(3).accreditationStatus).toBe('Registered')
    expect(byId(3).lockedFields).toEqual([])
    // An ORS that was never withdrawn still locks what it holds.
    expect(byId(1).lockedFields).toEqual([
      'country',
      'coordinates',
      'operationCodes',
      'conditionsOfExport'
    ])

    const draft = await call('post', '/requests/current/sites', { siteId: 3 })
    expect(draft.sites[0].effective).toMatchObject({
      country: 'France',
      coordinates: '48.8, 2.3'
    })
  })
})

// The add answers follow the backend's rules.
// Conditions of export are asked of steel and aluminium only
// (ConditionsOfExportRule). Basel/OECD codes and rejected loads are locked once
// the ORS holds them (its code1-3 and repatriatedLoads), else required, and an
// update refuses them changed.
describe('stubAccreditationChanges add answers (RA-667)', () => {
  let base
  let d
  const HELD = {
    siteId: 2,
    orsId: '002',
    selected: false,
    country: 'India',
    coordinates: '19.0, 72.8',
    operationCodes: ['R3'],
    code1: 'B3011',
    code2: 'b3020',
    repatriatedLoads: 'Returned to the UK.'
  }
  const BARE = {
    siteId: 3,
    orsId: '003',
    selected: false,
    country: 'France',
    isEu: true,
    isOecd: true
  }
  const ACCREDITED = {
    siteId: 1,
    orsId: '001',
    selected: true,
    siteName: 'Berlin Recycling',
    country: 'Germany',
    coordinates: '52.5, 13.4',
    operationCodes: ['R3'],
    conditionsOfExport: true,
    code1: 'B3011',
    repatriatedLoads: 'Returned to the UK.'
  }

  const withMaterial = (materialType) =>
    deps(
      application({
        materialType,
        overseasSites: { sites: [ACCREDITED, HELD, BARE] }
      })
    )

  beforeEach(() => {
    appSeq += 1
    base = `${BASE}/app-${appSeq}`
    d = withMaterial('Plastic')
  })

  const call = (method, rest, body) =>
    stubAccreditationChanges(method, `${base}${rest}`, body, d)
  const add = (siteId) => call('post', '/requests/current/sites', { siteId })

  test('conditions of export are not missing for Plastic, and an answer is refused', async () => {
    const draft = await add(3)
    expect(draft.sites[0].missingFields).not.toContain('conditionsOfExport')
    await expect(
      call('patch', '/requests/current/sites/3', { conditionsOfExport: true })
    ).rejects.toMatchObject({
      status: 400,
      response: { errors: { conditionsOfExport: [expect.any(String)] } }
    })
  })

  test('for Plastic, held conditions of export do not excuse a site outside the EU and OECD from BES evidence', async () => {
    d = deps(
      application({
        materialType: 'Plastic',
        overseasSites: { sites: [{ ...HELD, conditionsOfExport: true }] }
      })
    )
    const draft = await add(2)
    expect(draft.sites[0]).toMatchObject({
      besEvidenceRequired: true,
      missingFields: ['besEvidence']
    })
  })

  test.each(['Steel', 'Aluminium'])(
    'conditions of export are still required for %s',
    async (materialType) => {
      d = withMaterial(materialType)
      const draft = await add(3)
      expect(draft.sites[0].missingFields).toContain('conditionsOfExport')
      const answered = await call('patch', '/requests/current/sites/3', {
        conditionsOfExport: true
      })
      expect(answered.sites[0].missingFields).not.toContain(
        'conditionsOfExport'
      )
    }
  )

  test('Basel/OECD codes and rejected loads the ORS holds are locked, effective and not missing', async () => {
    const view = await call('get', '')
    expect(view.sites.find((s) => s.siteId === 2).lockedFields).toEqual([
      'country',
      'coordinates',
      'operationCodes',
      'baselCodes',
      'rejectedLoadsArrangements'
    ])
    const draft = await add(2)
    expect(draft.sites[0].effective).toMatchObject({
      baselCodes: ['B3011', 'b3020'],
      rejectedLoadsArrangements: 'Returned to the UK.'
    })
    expect(draft.sites[0].missingFields).toEqual(['besEvidence'])
    for (const body of [
      { baselCodes: ['B3011'] },
      { rejectedLoadsArrangements: 'Something else.' }
    ]) {
      await expect(
        call('patch', '/requests/current/sites/2', body)
      ).rejects.toMatchObject({
        status: 400,
        response: { errors: { [Object.keys(body)[0]]: [expect.any(String)] } }
      })
    }
  })

  test('Basel/OECD codes and rejected loads the ORS lacks are required, and stored as the backend stores them', async () => {
    const draft = await add(3)
    expect(draft.sites[0].missingFields).toEqual([
      'coordinates',
      'operationCodes',
      'baselCodes',
      'rejectedLoadsArrangements'
    ])
    const patched = await call('patch', '/requests/current/sites/3', {
      coordinates: '48.8, 2.3',
      operationCodes: ['R3'],
      baselCodes: [' b3011 '],
      rejectedLoadsArrangements: ' Returned to the UK. '
    })
    expect(patched.sites[0]).toMatchObject({
      effective: {
        baselCodes: ['B3011'],
        rejectedLoadsArrangements: 'Returned to the UK.'
      },
      missingFields: [],
      isComplete: true
    })
  })

  test('an update refuses changed locked fields, and takes them sent back as the ORS holds them', async () => {
    await call('post', '/requests/current/sites', {
      siteId: 1,
      changeType: 'update-overseas-site'
    })
    for (const body of [
      { baselCodes: ['B3020'] },
      { rejectedLoadsArrangements: 'Something else.' },
      { country: 'France' },
      { conditionsOfExport: false }
    ]) {
      await expect(
        call('patch', '/requests/current/sites/1', body)
      ).rejects.toMatchObject({
        status: 400,
        response: { errors: { [Object.keys(body)[0]]: [expect.any(String)] } }
      })
    }
    const draft = await call('patch', '/requests/current/sites/1', {
      siteName: 'Berlin Recyclers',
      country: 'Germany',
      baselCodes: ['b3011 '],
      rejectedLoadsArrangements: ' Returned to the UK.'
    })
    expect(draft.sites[0].proposed.siteName).toBe('Berlin Recyclers')
  })

  describe('an update of an approved ORS lacking answers (RA-935)', () => {
    const LACKING = {
      siteId: 4,
      orsId: '004',
      selected: true,
      siteName: 'Madrid Recycling',
      country: 'Spain',
      coordinates: '40.4, -3.7',
      repatriatedLoads: 'Returned to the UK.'
    }
    const startUpdate = async (materialType) => {
      d = deps(
        application({
          materialType,
          overseasSites: { sites: [ACCREDITED, LACKING] }
        })
      )
      return call('post', '/requests/current/sites', {
        siteId: 4,
        changeType: 'update-overseas-site'
      })
    }

    test('is missing each answer until it is added, which counts as a change', async () => {
      const started = await startUpdate('Steel')
      expect(started.sites[0]).toMatchObject({
        missingFields: [
          'changes',
          'operationCodes',
          'baselCodes',
          'conditionsOfExport'
        ],
        isComplete: false
      })

      const withBasel = await call('patch', '/requests/current/sites/4', {
        baselCodes: [' b3011 ']
      })
      expect(withBasel.sites[0]).toMatchObject({
        answers: { baselCodes: ['B3011'] },
        effective: { baselCodes: ['B3011'] },
        missingFields: ['operationCodes', 'conditionsOfExport'],
        isComplete: false
      })

      const added = await call('patch', '/requests/current/sites/4', {
        operationCodes: ['R3'],
        conditionsOfExport: false
      })
      expect(added.sites[0]).toMatchObject({
        effective: { operationCodes: ['R3'], conditionsOfExport: false },
        missingFields: [],
        isComplete: true
      })
    })

    test('conditions of export are neither missing nor taken for plastic', async () => {
      const started = await startUpdate('Plastic')
      expect(started.sites[0].missingFields).toEqual([
        'changes',
        'operationCodes',
        'baselCodes'
      ])

      await expect(
        call('patch', '/requests/current/sites/4', {
          conditionsOfExport: true
        })
      ).rejects.toMatchObject({
        status: 400,
        response: { errors: { conditionsOfExport: [expect.any(String)] } }
      })
    })

    test('the answers the ORS holds stay locked', async () => {
      await startUpdate('Steel')
      await call('post', '/requests/current/sites', {
        siteId: 1,
        changeType: 'update-overseas-site'
      })

      for (const body of [
        { baselCodes: ['B3020'] },
        { operationCodes: ['R4'] },
        { conditionsOfExport: false }
      ]) {
        await expect(
          call('patch', '/requests/current/sites/1', body)
        ).rejects.toMatchObject({
          status: 400,
          response: { errors: { [Object.keys(body)[0]]: [expect.any(String)] } }
        })
      }
    })
  })
})

// RA-697: mirrors the backend so the journey behaves the same in stub mode.
describe('stubAccreditationChanges items (RA-697)', () => {
  let base
  let d

  beforeEach(() => {
    appSeq += 1
    base = `${BASE}/app-${appSeq}`
    d = deps(application())
  })

  const call = (method, rest, body) =>
    stubAccreditationChanges(method, `${base}${rest}`, body, d)

  const completeSite2 = async () => {
    await call('post', '/requests/current/sites', { siteId: 2 })
    await call('patch', '/requests/current/sites/2', {
      coordinates: '1.000000, 2.000000',
      operationCodes: ['R3'],
      conditionsOfExport: true
    })
  }

  test('adding a site creates an In progress add-overseas-site item', async () => {
    const draft = await call('post', '/requests/current/sites', { siteId: 2 })

    expect(draft.sites[0]).toMatchObject({
      itemId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      changeType: 'add-overseas-site',
      status: 'InProgress',
      validFrom: null,
      withdrawnAt: null
    })
    expect(draft.tonnageBandUpgrade).toBeNull()
    const view = await call('get', '')
    expect(view.sites[1]).toMatchObject({
      pendingRequestId: draft.requestId,
      pendingRequestStatus: 'InProgress'
    })
    expect(view.pendingOrsIds).toEqual(['002'])
  })

  test('submit sets every item to Submitted, keeping its id', async () => {
    await completeSite2()
    const { itemId } = (await call('get', '')).activeRequest.sites[0]

    const submitted = await call('post', '/requests/current/submit', {
      fullName: 'Jane'
    })

    expect(submitted.sites[0]).toMatchObject({ itemId, status: 'Submitted' })
    expect(submitted.submittedAt).toEqual(expect.any(String))
  })

  test("RA-739: submit gives each site its own Case Management reference for the accreditation's year", async () => {
    d = deps(application({ year: 2027 }))
    await completeSite2()

    const submitted = await call('post', '/requests/current/submit', {
      fullName: 'Jane'
    })

    expect(submitted.sites[0].caseManagementReference).toMatch(
      /^IYC-ORS-2027-\d{5}$/
    )
  })

  const seedSubmitted = (requestId, sites, extra = {}) =>
    seedStubChangeRequest(`50018/app-${appSeq}`, {
      requestId,
      status: 'Submitted',
      createdAt: '2026-03-01T00:00:00.000Z',
      submittedAt: '2026-03-01T00:00:00.000Z',
      sites,
      ...extra
    })

  const seededSite = (status, extra = {}) => ({
    siteId: 2,
    itemId: `item-${status}`,
    status,
    ...extra
  })

  test('a seeded request shows its items, validity and tonnage item', async () => {
    seedSubmitted('granted', [
      seededSite('Approved', {
        validFrom: '2026-03-01T00:00:00.000Z',
        caseManagementReference: 'IYC-ORS-1'
      })
    ])
    seedSubmitted('tonnage', [], {
      submissionReference: 'SUB-1',
      tonnageBandUpgrade: {
        itemId: 'item-tonnage',
        status: 'Queried',
        caseManagementReference: 'IYC-TBU-1',
        requestedBand: 'UpTo10000'
      }
    })

    const { requests } = await call('get', '')

    const granted = requests.find((r) => r.requestId === 'granted')
    expect(granted.sites[0]).toMatchObject({
      itemId: 'item-Approved',
      changeType: 'add-overseas-site',
      status: 'Approved',
      validFrom: '2026-03-01T00:00:00.000Z',
      withdrawnAt: null,
      caseManagementReference: 'IYC-ORS-1'
    })
    const tonnage = requests.find((r) => r.requestId === 'tonnage')
    expect(tonnage).toMatchObject({
      sites: [],
      tonnageBandUpgrade: {
        itemId: 'item-tonnage',
        changeType: 'upgrade-tonnage-band',
        status: 'Queried',
        requestedBand: 'UpTo10000',
        validFrom: null,
        withdrawnAt: null,
        caseManagementReference: 'IYC-TBU-1'
      }
    })
    expect(tonnage).not.toHaveProperty('caseManagementReference')
    // As the backend's view: the request's one submission reference.
    expect(tonnage).toHaveProperty('submissionReference', 'SUB-1')
  })

  test('a site whose items are all final is not pending and can be added again', async () => {
    seedSubmitted('granted', [seededSite('Approved')])
    seedSubmitted('withdrawn', [seededSite('Withdrawn')])

    const view = await call('get', '')

    expect(view.sites[1]).toMatchObject({
      pendingRequestId: null,
      pendingRequestStatus: null
    })
    expect(view.pendingOrsIds).toEqual([])
    const draft = await call('post', '/requests/current/sites', { siteId: 2 })
    expect(draft.sites[0].status).toBe('InProgress')
  })

  test('a site with an active item in a submitted request is pending and cannot be added', async () => {
    seedSubmitted('queried', [seededSite('Queried')])
    seedSubmitted('refused', [seededSite('Rejected')])

    const view = await call('get', '')

    expect(view.sites[1]).toMatchObject({
      pendingRequestId: 'queried',
      pendingRequestStatus: 'Submitted'
    })
    expect(view.pendingOrsIds).toEqual(['002'])
    await expect(
      call('post', '/requests/current/sites', { siteId: 2 })
    ).rejects.toMatchObject({ status: 409 })
  })

  test('add-site is 409 while any submitted request has an active item for the site, even under a newer draft', async () => {
    seedSubmitted('queried', [seededSite('Queried')])
    seedStubChangeRequest(`50018/app-${appSeq}`, {
      requestId: 'draft',
      status: 'InProgress',
      createdAt: '2026-06-01T00:00:00.000Z',
      sites: [{ siteId: 2 }]
    })

    await expect(
      call('post', '/requests/current/sites', { siteId: 2 })
    ).rejects.toMatchObject({ status: 409 })
  })

  test('a granted reprocessor is listed with no sites, but every write is 409', async () => {
    d = deps(application({ isExporter: false }))

    const view = await call('get', '')

    expect(view.sites).toEqual([])
    expect(view.pendingOrsIds).toEqual([])
    expect(view.requests).toEqual([])
    await expect(
      call('post', '/requests/current/sites', { siteId: 2 })
    ).rejects.toMatchObject({ status: 409 })
    await expect(
      call('post', '/requests/current/submit', {})
    ).rejects.toMatchObject({ status: 409 })
  })
})

// RA-697 task 014: an accredited operator's view also shows its registration's
// registration-only requests for the accreditation's material and year. They
// count towards pending, but never become the active request.
describe('stubAccreditationChanges merges registration-only requests (RA-697)', () => {
  const year = currentYear()
  let registrationId
  let base
  let d

  beforeEach(() => {
    appSeq += 1
    registrationId = `reg-${appSeq}`
    base = `${BASE}/app-${appSeq}`
    d = deps(application({ registrationId, materialType: 'Plastic', year }))
  })

  const registrationKey = (material = 'Plastic', y = year) =>
    `50018/registrations/${registrationId}/${material}/${y}`
  const get = () => stubAccreditationChanges('get', base, undefined, d)
  const seedRegistrationOnly = (key, request) =>
    seedStubChangeRequest(key, {
      status: 'Submitted',
      sites: [
        { siteId: 2, changeType: 'update-overseas-site', status: 'Queried' }
      ],
      ...request
    })

  test('lists the same registration, material and year’s requests, newest first', async () => {
    seedStubChangeRequest(`50018/app-${appSeq}`, {
      requestId: 'own-old',
      status: 'Submitted',
      createdAt: `${year}-02-01T09:00:00.000Z`,
      sites: [{ siteId: 1, status: 'Approved' }]
    })
    seedRegistrationOnly(registrationKey(), {
      requestId: 'registration-only',
      createdAt: `${year}-03-01T09:00:00.000Z`
    })
    seedStubChangeRequest(`50018/app-${appSeq}`, {
      requestId: 'own-new',
      status: 'Submitted',
      createdAt: `${year}-04-01T09:00:00.000Z`,
      sites: [{ siteId: 1, status: 'Rejected' }]
    })
    seedRegistrationOnly(registrationKey('Glass'), {
      requestId: 'other-material'
    })
    seedRegistrationOnly(registrationKey('Plastic', year - 1), {
      requestId: 'last-year'
    })

    const view = await get()

    expect(view.requests.map((r) => r.requestId)).toEqual([
      'own-new',
      'registration-only',
      'own-old'
    ])
    expect(view.requests[1].sites).toMatchObject([
      { siteId: 2, orsId: '002', changeType: 'update-overseas-site' }
    ])
    expect(view.sites[1]).toMatchObject({
      orsId: '002',
      pendingRequestId: 'registration-only',
      pendingRequestStatus: 'Submitted'
    })
    expect(view.pendingOrsIds).toEqual(['002'])
  })

  // As the backend: a registration-only item is keyed by its ORS id's integer
  // value, not the accreditation's site key, so it is matched by ORS id.
  const orsKeyedItem = (status) => ({
    siteId: 99,
    orsId: '002',
    siteName: 'India site',
    changeType: 'update-overseas-site',
    status
  })

  test('matches a registration-only item keyed by its ORS number to its site by ORS id', async () => {
    seedRegistrationOnly(registrationKey(), {
      requestId: 'registration-only',
      createdAt: `${year}-03-01T09:00:00.000Z`,
      sites: [orsKeyedItem('Queried')]
    })

    const view = await get()

    expect(view.sites[1]).toMatchObject({
      orsId: '002',
      pendingRequestId: 'registration-only',
      pendingRequestStatus: 'Submitted'
    })
    expect(view.pendingOrsIds).toEqual(['002'])
    expect(view.requests[0].sites[0]).toMatchObject({
      siteId: 99,
      orsId: '002',
      effective: expect.objectContaining({ country: 'India' })
    })
  })

  test('a site a submitted registration-only request holds an active item for cannot be added', async () => {
    seedRegistrationOnly(registrationKey(), {
      requestId: 'registration-only',
      sites: [orsKeyedItem('Submitted')]
    })

    await expect(
      stubAccreditationChanges(
        'post',
        `${base}/requests/current/sites`,
        { siteId: 2 },
        d
      )
    ).rejects.toMatchObject({ status: 409 })
  })

  test('a site in a registration-only draft cannot be added', async () => {
    seedRegistrationOnly(registrationKey(), {
      requestId: 'registration-draft',
      status: 'InProgress',
      sites: [orsKeyedItem('InProgress')]
    })

    await expect(
      stubAccreditationChanges(
        'post',
        `${base}/requests/current/sites`,
        { siteId: 2 },
        d
      )
    ).rejects.toMatchObject({ status: 409 })
  })

  test('a site whose registration-only item is final can be added', async () => {
    seedRegistrationOnly(registrationKey(), {
      requestId: 'registration-only',
      sites: [orsKeyedItem('Rejected')]
    })

    const draft = await stubAccreditationChanges(
      'post',
      `${base}/requests/current/sites`,
      { siteId: 2 },
      d
    )

    expect(draft.sites[0]).toMatchObject({ siteId: 2, status: 'InProgress' })
  })

  test('a registration-only draft never becomes the active request', async () => {
    // A second registered ORS, as the draft holds the first.
    d = deps(
      application({
        registrationId,
        materialType: 'Plastic',
        year,
        overseasSites: {
          sites: [
            ...application().overseasSites.sites,
            { siteId: 3, orsId: '003', selected: false, country: 'France' }
          ]
        }
      })
    )
    seedRegistrationOnly(registrationKey(), {
      requestId: 'registration-draft',
      status: 'InProgress',
      createdAt: `${year}-03-01T09:00:00.000Z`,
      sites: [{ siteId: 2, status: 'InProgress' }]
    })

    expect((await get()).activeRequest).toBeNull()

    const draft = await stubAccreditationChanges(
      'post',
      `${base}/requests/current/sites`,
      { siteId: 3 },
      d
    )
    expect(draft.requestId).not.toBe('registration-draft')
    expect((await get()).activeRequest.requestId).toBe(draft.requestId)
  })
})
describe('persistentStubApiClient accreditation-changes routing (RA-492)', () => {
  test('serves the org 50019 stub from the stub without reaching the backend', async () => {
    const { persistentStubApiClient: client } =
      await import('./persistentStubApiClient.js')
    const base = `/api/v1/accreditation-changes/50019/a${currentYear()}0000000000000050019`
    const view = await client.get(base)
    expect(view.sites.map((s) => s.orsId)).toEqual([
      '001',
      '005',
      '009',
      '006',
      '007'
    ])
    expect(view.sites[1].lockedFields).toEqual([
      'country',
      'coordinates',
      'operationCodes',
      'baselCodes',
      'rejectedLoadsArrangements',
      'conditionsOfExport'
    ])
    // As the backend seed, Delhi has no Basel/OECD code or rejected
    // loads, and Plastic is never asked the conditions of export.
    await client.post(`${base}/requests/current/sites`, { siteId: 901911 })
    const delhi = await client.get(base)
    expect(delhi.activeRequest.sites[0].missingFields).toEqual([
      'coordinates',
      'operationCodes',
      'baselCodes',
      'rejectedLoadsArrangements',
      'besEvidence'
    ])
    await client.delete(`${base}/requests/current/sites/901911`)
    await client.post(`${base}/requests/current/sites`, { siteId: 901912 })
    await expect(
      client.patch(`${base}/requests/current/sites/901912`, {
        conditionsOfExport: true
      })
    ).rejects.toMatchObject({ status: 400 })
    const patched = await client.patch(
      `${base}/requests/current/sites/901912`,
      { operationCodes: ['R3'] }
    )
    expect(patched.sites[0].missingFields).toEqual([])
    const initiated = await client.post(
      `${base}/requests/current/bes-evidence/initiate`,
      {}
    )
    expect(initiated.statusUrl).toMatch(/\/files\/[^/]+\/status$/)
    expect(
      await client.delete(`${base}/requests/current/sites/901912`)
    ).toBeNull()
    await expect(
      client.get('/api/v1/accreditation-changes/50018/no-such-app')
    ).rejects.toMatchObject({ status: 404 })
  })
})

// RA-697: the stub starts with the backend dev seed's change requests
// (DevChangeRequestSeedService) on org 50018's accreditations, so the change
// request pages show every status and type in stub mode too.
describe('seeded stub change requests (RA-697)', () => {
  const year = currentYear()
  const yy = String(year).slice(-2)
  const changesFor = async (orgId, appId) => {
    const { persistentStubApiClient: client } =
      await import('./persistentStubApiClient.js')
    return client.get(`/api/v1/accreditation-changes/${orgId}/${appId}`)
  }
  const exporterApp = `a${year}0000000000000050018`
  const reprocessorApp = `b${year}0000000000000050018`
  const itemsOf = (requests) =>
    requests.flatMap((r) => [...r.sites, r.tonnageBandUpgrade].filter(Boolean))

  test("the exporter's requests cover every status and type, in more than a page", async () => {
    const view = await changesFor(50018, exporterApp)

    const items = itemsOf(view.requests)
    expect(items.length).toBeGreaterThan(10)
    expect(new Set(items.map((i) => i.status))).toEqual(
      new Set([
        'Queried',
        'InProgress',
        'Submitted',
        'Updated',
        'DulyMade',
        'Approved',
        'Rejected',
        'Withdrawn'
      ])
    )
    expect(new Set(items.map((i) => i.changeType))).toEqual(
      new Set([
        'add-overseas-site',
        'add-new-overseas-site',
        'update-overseas-site',
        'withdraw-overseas-site',
        'upgrade-tonnage-band'
      ])
    )
  })

  test("the exporter's ids, references and dates match the backend seed", async () => {
    const { requests } = await changesFor(50018, exporterApp)

    // And the stub-only request of new ORSs.
    expect(requests).toHaveLength(14)
    const first = requests.at(-1)
    expect(first).toMatchObject({
      requestId: `0000${year}-0000-0000-a000-050018000001`,
      status: 'Submitted',
      createdAt: `${year}-02-03T09:00:00.000Z`,
      submittedAt: `${year}-02-03T11:00:00.000Z`,
      submittedBy: { fullName: 'Sam Patel', jobTitle: 'Director' }
    })
    expect(
      first.sites.map((s) => [
        s.itemId,
        s.orsId,
        s.status,
        s.caseManagementReference
      ])
    ).toEqual([
      [
        `0000${year}-0000-0001-a000-050018000001`,
        '001',
        'Approved',
        `CR${yy}050018A001-1`
      ],
      [
        `0000${year}-0000-0002-a000-050018000001`,
        '002',
        'Approved',
        `CR${yy}050018A001-2`
      ]
    ])
    expect(first.sites[0].validFrom).toBe(`${year}-03-02T09:00:00.000Z`)
    const withdrawn = itemsOf(requests).find(
      (i) => i.status === 'Withdrawn' && i.orsId === '004'
    )
    // RA-697: Dragon's site is registered only, so this was never granted.
    expect(withdrawn).toMatchObject({
      changeType: 'add-overseas-site',
      validFrom: null,
      withdrawnAt: `${year}-06-15T09:00:00.000Z`
    })
    const tonnage = requests.find(
      (r) => r.tonnageBandUpgrade?.status === 'DulyMade'
    )
    expect(tonnage).toMatchObject({
      sites: [],
      tonnageBandUpgrade: { requestedBand: 'UpTo10000' }
    })
  })

  test("Dragon's new ORS accreditation is the one draft, and every ORS is pending", async () => {
    const view = await changesFor(50018, exporterApp)

    // With the stub-only new ORSs after it.
    expect(view.activeRequest.sites[0]).toMatchObject({
      orsId: '004',
      changeType: 'add-overseas-site',
      status: 'InProgress'
    })
    expect(view.activeRequest.sites[0].caseManagementReference).toBeNull()
    expect(view.requests.filter((r) => r.status === 'InProgress')).toHaveLength(
      1
    )
    expect(
      view.sites.map((s) => [
        s.orsId,
        s.accreditationStatus,
        s.pendingRequestStatus
      ])
    ).toEqual([
      ['001', 'Approved', 'Submitted'],
      ['002', 'Approved', 'Submitted'],
      ['003', 'Approved', 'Submitted'],
      ['004', 'Registered', 'InProgress']
    ])
    // And the stub-only submitted new ORSs, 005 and 006.
    expect([...view.pendingOrsIds].sort()).toEqual([
      '001',
      '002',
      '003',
      '004',
      '005',
      '006'
    ])
    const active = itemsOf(view.requests).filter((i) =>
      ['Queried', 'InProgress', 'Submitted', 'Updated', 'DulyMade'].includes(
        i.status
      )
    )
    // Only one change per ORS can be active, the registration-only ORS
    // update on Dragon (RA-697 task 014) included.
    expect(
      active
        .filter((i) => i.orsId)
        .map((i) => i.orsId)
        .sort()
    ).toEqual(['001', '002', '003', '004', '005', '006'])
  })

  // RA-697 task 014: as the backend's seed, numbered after the exporter's
  // requests, keyed by the ORS id's integer value as every registration-only
  // item is, and Refused, as Dragon's draft is its one active item.
  test("the exporter's registration-only ORS update on Dragon is merged in, with the refused withdrawal, 15 items", async () => {
    const view = await changesFor(50018, exporterApp)

    // And the four stub-only new ORSs.
    expect(itemsOf(view.requests)).toHaveLength(19)
    const registrationOnly = view.requests.find(
      (r) => r.requestId === `0000${year}-0000-0000-a000-050018000012`
    )
    expect(registrationOnly).toMatchObject({
      status: 'Submitted',
      createdAt: `${year}-09-15T09:00:00.000Z`,
      sites: [
        expect.objectContaining({
          caseManagementReference: `CR${yy}050018A012-1`
        })
      ]
    })
    expect(registrationOnly).toMatchObject({
      sites: [
        {
          itemId: `0000${year}-0000-0001-a000-050018000012`,
          siteId: 4,
          orsId: '004',
          siteName: 'Dragon Recyclers',
          changeType: 'update-overseas-site',
          status: 'Rejected',
          effective: expect.objectContaining({ country: 'Vietnam' })
        }
      ]
    })
    expect(view.requests.indexOf(registrationOnly)).toBe(1)
    expect(view.activeRequest.sites[0].changeType).toBe('add-overseas-site')
    expect(view.sites[3].pendingRequestId).toBe(view.activeRequest.requestId)
  })

  test('the reprocessor has tonnage band upgrades only', async () => {
    const view = await changesFor(50018, reprocessorApp)

    expect(view.sites).toEqual([])
    expect(view.requests).toHaveLength(3)
    expect(view.requests).toEqual(
      view.requests.map(() =>
        expect.objectContaining({
          sites: [],
          tonnageBandUpgrade: expect.objectContaining({
            changeType: 'upgrade-tonnage-band'
          })
        })
      )
    )
    expect(view.requests[0].tonnageBandUpgrade.caseManagementReference).toBe(
      `CR${yy}050018B003-1`
    )
  })

  test('the empty org has its sites and no requests', async () => {
    const view = await changesFor(50020, `a${year}0000000000000050020`)

    expect(view.sites.map((s) => [s.orsId, s.accreditationStatus])).toEqual([
      ['001', 'Approved'],
      ['002', 'Registered']
    ])
    expect(view.requests).toEqual([])
    expect(view.activeRequest).toBeNull()
  })
})

// Stub only, as the backend's dev seed has no new ORSs. Display
// only: the stub serves no new-ORS writes, queries or submit.
describe('seeded stub new ORSs (RA-667)', () => {
  const year = currentYear()
  const yy = String(year).slice(-2)
  const client = async () =>
    (await import('./persistentStubApiClient.js')).persistentStubApiClient
  const exporterView = async () =>
    (await client()).get(
      `/api/v1/accreditation-changes/50018/a${year}0000000000000050018`
    )
  const NEW_ORS = 'add-new-overseas-site'

  test('a submitted request has a New approved ORS and a New registered ORS, each with its ORS id', async () => {
    const view = await exporterView()

    const request = view.requests.find(
      (r) => r.requestId === `0000${year}-0000-0000-a000-050018000014`
    )
    expect(request).toMatchObject({
      status: 'Submitted',
      createdAt: `${year}-09-12T09:00:00.000Z`,
      submissionReference: `CR${yy}050018A014`,
      isComplete: true,
      charge: { chargeableSites: 1, totalPence: 32800 }
    })
    expect(request.sites).toMatchObject([
      {
        itemId: `0000${year}-0000-0001-a000-050018000014`,
        siteId: -1,
        orsId: '005',
        siteName: 'Klang Polymer Recovery Sdn Bhd',
        changeType: NEW_ORS,
        status: 'Submitted',
        selected: true,
        accreditationAnswered: true,
        caseManagementReference: `CR${yy}050018A014-1`,
        besEvidenceRequired: true,
        missingFields: [],
        isComplete: true,
        answers: {
          addressLine1: '22 Jalan Perusahaan',
          townOrCity: 'Port Klang',
          country: 'Malaysia',
          baselCodes: ['B3011'],
          rejectedLoadsArrangements:
            "Returned to the UK at the exporter's cost."
        },
        effective: {
          siteName: 'Klang Polymer Recovery Sdn Bhd',
          addressLine1: '22 Jalan Perusahaan',
          country: 'Malaysia',
          operationCodes: ['R3'],
          baselCodes: ['B3011']
        },
        besEvidence: {
          besEvidenceUploads: [{ filename: 'klang-bes-evidence.pdf' }]
        },
        interimSiteChanges: [
          {
            action: 'add',
            interimSiteId: null,
            proposed: {
              siteName: 'Singapore Transfer Terminal',
              country: 'Singapore'
            }
          }
        ]
      },
      {
        itemId: `0000${year}-0000-0002-a000-050018000014`,
        siteId: -2,
        orsId: '006',
        siteName: 'Bordeaux Plastiques SAS',
        changeType: NEW_ORS,
        status: 'Submitted',
        selected: false,
        accreditationAnswered: true,
        caseManagementReference: `CR${yy}050018A014-2`,
        besEvidenceRequired: false,
        missingFields: [],
        isComplete: true,
        answers: { country: 'France', baselCodes: null },
        besEvidence: { besEvidenceUploads: [] },
        interimSiteChanges: []
      }
    ])
  })

  test("the registration's one draft holds an In progress New approved ORS and New registered ORS, with no ORS ids yet", async () => {
    const view = await exporterView()

    expect(view.requests.filter((r) => r.status === 'InProgress')).toEqual([
      view.activeRequest
    ])
    // Dragon's own add is seeded without its answers, so the draft is not complete.
    expect(view.activeRequest.charge).toMatchObject({
      chargeableSites: 2,
      totalPence: 65600
    })
    expect(view.activeRequest.sites).toMatchObject([
      { orsId: '004', changeType: 'add-overseas-site' },
      {
        siteId: -1,
        orsId: null,
        siteName: 'Surabaya Plastic Recovery PT',
        changeType: NEW_ORS,
        status: 'InProgress',
        selected: true,
        accreditationAnswered: true,
        caseManagementReference: null,
        besEvidenceRequired: true,
        isComplete: true,
        effective: { country: 'Indonesia', baselCodes: ['B3011'] },
        besEvidence: {
          besEvidenceUploads: [{ filename: 'surabaya-bes-evidence.pdf' }]
        },
        interimSiteChanges: [
          { action: 'add', proposed: { siteName: 'Jakarta Port Storage' } }
        ]
      },
      {
        siteId: -2,
        orsId: null,
        siteName: 'Valencia Reciclaje SL',
        changeType: NEW_ORS,
        status: 'InProgress',
        selected: false,
        accreditationAnswered: true,
        besEvidenceRequired: false,
        isComplete: true,
        interimSiteChanges: []
      }
    ])
  })

  // Read only, so the change application and a new ORS's check
  // your answers page show the draft; its writes and submit are the backend's.
  test("the registration's requests/current is its one draft, the accreditation's, new ORSs included", async () => {
    const draft = await (
      await client()
    ).get(
      `/api/v1/accreditation-changes/50018/registrations/aaa000000000000000050018/plastic/requests/current`
    )

    expect(draft).toEqual((await exporterView()).activeRequest)
    expect(draft.sites.map((s) => [s.siteName, s.changeType])).toEqual([
      ['Dragon Recyclers', 'add-overseas-site'],
      ['Surabaya Plastic Recovery PT', NEW_ORS],
      ['Valencia Reciclaje SL', NEW_ORS]
    ])
  })

  test('a New approved ORS without its accreditation answers or BES evidence is missing them, and a New registered ORS is not', async () => {
    const view = await exporterView()
    const [approved, registered] = view.requests
      .flatMap((r) => r.sites)
      .filter((i) => i.changeType === NEW_ORS)
    seedStubChangeRequest('50018/new-ors-missing', {
      status: 'InProgress',
      sites: [
        {
          ...approved,
          answers: { ...approved.answers, baselCodes: null },
          besEvidenceUploads: [],
          isEu: false,
          isOecd: false
        },
        { ...registered, besEvidenceUploads: [] }
      ]
    })
    const missing = await stubAccreditationChanges(
      'get',
      `${BASE}/new-ors-missing`,
      undefined,
      deps(application({ materialType: 'Plastic' }))
    )

    expect(missing.activeRequest.sites.map((s) => s.missingFields)).toEqual([
      ['baselCodes', 'besEvidence'],
      []
    ])
  })
})

// RA-697 task 011: a registration-only operator's change requests, read by
// organisation, registration and material, with the registration's ORSs as
// Registered sites. Org 50021 starts with the backend dev seed's.
describe('registration-only stub change requests (RA-697)', () => {
  const year = currentYear()
  const yy = String(year).slice(-2)
  const registrationUrl = (
    orgId = 50021,
    registrationId = 'aaa000000000000000050021',
    material = 'plastic'
  ) =>
    `/api/v1/accreditation-changes/${orgId}/registrations/${registrationId}/${material}`
  const getView = async (url = registrationUrl()) => {
    const { persistentStubApiClient: client } =
      await import('./persistentStubApiClient.js')
    return client.get(url)
  }

  test('lists org 50021’s four ORSs as Registered sites, with their interim sites', async () => {
    const view = await getView()

    expect(view).toMatchObject({
      organisationId: '50021',
      applicationId: null,
      accreditationReference: null,
      registrationId: 'aaa000000000000000050021',
      materialType: 'Plastic',
      year
    })
    expect(
      view.sites.map((s) => [
        s.siteId,
        s.orsId,
        s.accreditationStatus,
        s.site.siteName,
        s.site.interimSites.length
      ])
    ).toEqual([
      [1, '001', 'Registered', 'Porto Plasticos Lda', 2],
      [2, '002', 'Registered', 'Milano Riciclo SpA', 1],
      [3, '003', 'Registered', 'Penang Polymers Sdn Bhd', 0],
      [4, '004', 'Registered', 'Jakarta Daur Ulang PT', 0]
    ])
    expect(view.sites[0].site).toMatchObject({
      siteAddress: 'Rua do Porto 21, Porto, Portugal',
      country: 'Portugal',
      selected: false
    })
  })

  test('has the backend seed’s five ORS updates, one item each, none In progress', async () => {
    const view = await getView()

    expect(view.requests).toHaveLength(5)
    expect(view.activeRequest).toBeNull()
    expect(
      view.requests.map((r) => [
        r.sites[0].changeType,
        r.status,
        r.sites.map((s) => [s.orsId, s.status])
      ])
    ).toEqual([
      ['update-overseas-site', 'Submitted', [['001', 'Submitted']]],
      ['update-overseas-site', 'Submitted', [['002', 'Queried']]],
      ['update-overseas-site', 'Submitted', [['003', 'DulyMade']]],
      ['update-overseas-site', 'Submitted', [['004', 'Approved']]],
      ['update-overseas-site', 'Submitted', [['001', 'Rejected']]]
    ])
    const first = view.requests.at(-1)
    expect(first).toMatchObject({
      requestId: `0000${year}-0000-0000-a000-050021000001`,
      createdAt: `${year}-02-10T09:00:00.000Z`,
      sites: [
        expect.objectContaining({
          caseManagementReference: `CR${yy}050021A001-1`
        })
      ]
    })
    expect(first.sites[0].itemId).toBe(
      `0000${year}-0000-0001-a000-050021000001`
    )
    expect(view.requests[3].sites[0].validFrom).toBe(
      `${year}-04-20T09:00:00.000Z`
    )
  })

  test('marks the sites with an active item pending', async () => {
    const view = await getView()

    expect(view.sites.map((s) => [s.orsId, s.pendingRequestStatus])).toEqual([
      ['001', 'Submitted'],
      ['002', 'Submitted'],
      ['003', 'Submitted'],
      ['004', null]
    ])
    expect([...view.pendingOrsIds].sort()).toEqual(['001', '002', '003'])
  })

  test('404 for an unknown registration or another material, 409 for one not Approved', async () => {
    await expect(
      getView(registrationUrl(50021, 'no-such-registration'))
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      getView(registrationUrl(50021, undefined, 'glass'))
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      getView(registrationUrl(50018, 'ccc000000000000000050018', 'wood'))
    ).rejects.toMatchObject({ status: 409 })
  })

  test('an accredited exporter’s registration has no registration-only requests or ORS records', async () => {
    const view = await getView(
      registrationUrl(50020, 'aaa000000000000000050020')
    )

    expect(view.sites).toEqual([])
    expect(view.requests).toEqual([])
  })

  test('writes are not served', async () => {
    const { persistentStubApiClient: client } =
      await import('./persistentStubApiClient.js')
    await expect(
      client.post(`${registrationUrl()}/requests/current/sites`, {
        siteId: 1
      })
    ).rejects.toMatchObject({ status: 404 })
    // Nor the draft's submit or new ORSs.
    await expect(
      client.post(
        `${registrationUrl(50018, 'aaa000000000000000050018')}/requests/current/submit`,
        {}
      )
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      client.post(
        `${registrationUrl(50018, 'aaa000000000000000050018')}/requests/current/new-sites`,
        { siteName: 'Lisbon Plastics' }
      )
    ).rejects.toMatchObject({ status: 404 })
  })

  test('requests/current 404s when the registration has no draft', async () => {
    await expect(
      getView(`${registrationUrl()}/requests/current`)
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      getView(
        `${registrationUrl(50020, 'aaa000000000000000050020')}/requests/current`
      )
    ).rejects.toMatchObject({ status: 404 })
  })

  // Last here: it gives org 50021's registration a draft.
  test("requests/current is a registration-only operator's draft, read against the registration's ORSs", async () => {
    seedStubChangeRequest(
      `50021/registrations/aaa000000000000000050021/Plastic/${year}`,
      {
        requestId: 'registration-draft',
        status: 'InProgress',
        sites: [
          {
            siteId: 3,
            orsId: '003',
            changeType: 'update-overseas-site',
            status: 'InProgress'
          }
        ]
      }
    )

    const draft = await getView(`${registrationUrl()}/requests/current`)

    expect(draft).toMatchObject({
      requestId: 'registration-draft',
      status: 'InProgress',
      sites: [
        {
          orsId: '003',
          effective: expect.objectContaining({ country: 'Malaysia' })
        }
      ]
    })
  })
})

describe('stubAccreditationChanges: responding to a query (RA-698)', () => {
  const ITEM = 'aaaaaaaa-0000-4000-8000-000000000001'
  let base
  let d

  beforeEach(() => {
    appSeq += 1
    base = `${BASE}/app-${appSeq}`
    d = deps(
      application({
        overseasSites: {
          sites: [
            {
              siteId: 1,
              orsId: '001',
              selected: true,
              country: 'Germany',
              siteName: 'Berlin',
              contactName: 'Jo',
              interimSites: [
                {
                  siteId: 11,
                  siteNumber: '1',
                  siteName: 'Hamburg',
                  country: 'Germany',
                  operationCodes: ['R13'],
                  removedAt: null
                }
              ]
            }
          ]
        }
      })
    )
    seedStubChangeRequest(`50018/app-${appSeq}`, {
      requestId: 'q1',
      status: 'Submitted',
      sites: [
        {
          itemId: ITEM,
          siteId: 1,
          orsId: '001',
          status: 'Queried',
          query: { queryNote: 'Check the contact.' }
        }
      ]
    })
  })

  const call = (method, rest, body) =>
    stubAccreditationChanges(method, `${base}${rest}`, body, d)

  const queriedItem = async () => {
    const view = await call('get', '')
    return view.requests[0].sites[0]
  }

  test('the view has an open query, with its note and what may change', async () => {
    const view = await call('get', '')
    const { query, effective } = view.requests[0].sites[0]

    expect(view.hasOpenQuery).toBe(true)
    expect(query.queryNote).toBe('Check the contact.')
    expect(query.editableFields).toContain('contactName')
    expect(query.lockedFields).toContain('country')
    expect(query.interimSites[0].values.siteName).toBe('Hamburg')
    expect(effective.siteName).toBe('Berlin')
  })

  test('a patch changes the effective value', async () => {
    await call('patch', `/items/${ITEM}/answers`, { contactName: ' Pat ' })

    expect((await queriedItem()).effective.contactName).toBe('Pat')
  })

  test('a locked field is a 422 and a blank required one a 400', async () => {
    await expect(
      call('patch', `/items/${ITEM}/answers`, { country: 'France' })
    ).rejects.toMatchObject({ status: 422 })
    await expect(
      call('patch', `/items/${ITEM}/answers`, { siteName: ' ' })
    ).rejects.toMatchObject({ status: 400 })
  })

  test('an interim site can be patched, but only one of the ORS', async () => {
    await call('patch', `/items/${ITEM}/interim-sites/11/answers`, {
      siteName: 'Hamburg Depot'
    })

    expect((await queriedItem()).query.interimSites[0].values.siteName).toBe(
      'Hamburg Depot'
    )
    await expect(
      call('patch', `/items/${ITEM}/interim-sites/99/answers`, {
        siteName: 'x'
      })
    ).rejects.toMatchObject({ status: 422 })
  })

  test('resubmit is a 422 until something changes, then the item is Updated', async () => {
    await expect(
      call('post', `/items/${ITEM}/resubmit`, {
        fullName: 'Sam',
        jobTitle: 'Director'
      })
    ).rejects.toMatchObject({ status: 422 })

    await call('patch', `/items/${ITEM}/answers`, { contactName: 'Pat' })
    await call('post', `/items/${ITEM}/resubmit`, {
      fullName: 'Sam',
      jobTitle: 'Director'
    })

    const item = await queriedItem()
    expect(item.status).toBe('Updated')
    expect(item.query.editableFields).toEqual([])
    expect((await call('get', '')).hasOpenQuery).toBe(false)
  })

  test('nothing can change once the item is no longer Queried', async () => {
    await call('patch', `/items/${ITEM}/answers`, { contactName: 'Pat' })
    await call('post', `/items/${ITEM}/resubmit`, {
      fullName: 'Sam',
      jobTitle: 'Director'
    })

    await expect(
      call('patch', `/items/${ITEM}/answers`, { contactName: 'Lee' })
    ).rejects.toMatchObject({ status: 409 })
  })

  test('a BES file can be added and removed', async () => {
    await call('post', `/items/${ITEM}/bes-evidence/files`, {
      fileUploadId: 'f1'
    })
    expect((await queriedItem()).besEvidence.besEvidenceUploads).toHaveLength(1)

    await call('delete', `/items/${ITEM}/bes-evidence/files/f1`)
    expect((await queriedItem()).besEvidence.besEvidenceUploads).toHaveLength(0)
  })
  test('an unknown item is a 404', async () => {
    await expect(
      call('patch', '/items/missing/answers', { contactName: 'Pat' })
    ).rejects.toMatchObject({ status: 404 })
  })

  test('the same interim site can be patched twice', async () => {
    const path = `/items/${ITEM}/interim-sites/11/answers`
    await call('patch', path, { siteName: 'Hamburg Depot' })
    await call('patch', path, { contactName: 'Pat' })

    const [interim] = (await queriedItem()).query.interimSites
    expect(interim.values.siteName).toBe('Hamburg Depot')
    expect(interim.values.contactName).toBe('Pat')
  })

  test('a BES upload can be initiated for a queried item', async () => {
    await expect(
      call('post', `/items/${ITEM}/bes-evidence/initiate`, {})
    ).resolves.toEqual({ fileUploadId: 'up-1' })
  })

  test('removing a file that is not there is a 404', async () => {
    await expect(
      call('delete', `/items/${ITEM}/bes-evidence/files/nope`)
    ).rejects.toMatchObject({ status: 404 })
  })

  test('a new BES file alone is enough to resubmit', async () => {
    await call('post', `/items/${ITEM}/bes-evidence/files`, {
      fileUploadId: 'f1'
    })
    await call('post', `/items/${ITEM}/resubmit`, {
      fullName: 'Sam',
      jobTitle: 'Director'
    })

    const item = await queriedItem()
    expect(item.status).toBe('Updated')
    expect(item.query.querySubmissions[0].newBesFileIds).toEqual(['f1'])
  })
})
