import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  besEvidenceComplete,
  besEvidenceRequired,
  evidenceListUrl,
  evidenceStatus,
  isRejectedUpload,
  removeBesEvidenceFile
} from './besEvidence.js'
import { accreditationApiService } from './accreditationApiService.js'

const t = (key) => key.split('.').pop()

describe('#besEvidenceRequired', () => {
  test('returns true for non-EU non-OECD site', () => {
    expect(besEvidenceRequired({ isEu: false, isOecd: false })).toBe(true)
  })

  test('returns false for EU site', () => {
    expect(besEvidenceRequired({ isEu: true, isOecd: false })).toBe(false)
  })

  test('returns false for OECD site', () => {
    expect(besEvidenceRequired({ isEu: false, isOecd: true })).toBe(false)
  })

  test('returns false for EU+OECD site', () => {
    expect(besEvidenceRequired({ isEu: true, isOecd: true })).toBe(false)
  })

  test('returns false for non-EU non-OECD site with conditionsOfExport true', () => {
    expect(
      besEvidenceRequired({
        isEu: false,
        isOecd: false,
        conditionsOfExport: true
      })
    ).toBe(false)
  })

  test('returns true for non-EU non-OECD site with conditionsOfExport false', () => {
    expect(
      besEvidenceRequired({
        isEu: false,
        isOecd: false,
        conditionsOfExport: false
      })
    ).toBe(true)
  })

  test('returns false for EU site regardless of conditionsOfExport', () => {
    expect(
      besEvidenceRequired({
        isEu: true,
        isOecd: false,
        conditionsOfExport: true
      })
    ).toBe(false)
    expect(
      besEvidenceRequired({
        isEu: true,
        isOecd: false,
        conditionsOfExport: false
      })
    ).toBe(false)
  })

  test('returns false for OECD site regardless of conditionsOfExport', () => {
    expect(
      besEvidenceRequired({
        isEu: false,
        isOecd: true,
        conditionsOfExport: true
      })
    ).toBe(false)
    expect(
      besEvidenceRequired({
        isEu: false,
        isOecd: true,
        conditionsOfExport: false
      })
    ).toBe(false)
  })
})

describe('#evidenceStatus', () => {
  test('returns Not required for EU when isEu', () => {
    const result = evidenceStatus({ isEu: true, isOecd: true }, t)
    expect(result.text).toBe('notRequiredEu')
    expect(result.tagClass).toBe('govuk-tag--blue')
  })

  test('returns Not required for OECD when isOecd but not isEu', () => {
    const result = evidenceStatus({ isEu: false, isOecd: true }, t)
    expect(result.text).toBe('notRequiredOecd')
    expect(result.tagClass).toBe('govuk-tag--blue')
  })

  test('returns Uploaded when non-EU non-OECD with evidence', () => {
    const result = evidenceStatus(
      {
        isEu: false,
        isOecd: false,
        besEvidence: { besEvidenceUploads: [{ fileId: 'f1' }] }
      },
      t
    )
    expect(result.text).toBe('evidenceUploaded')
    expect(result.tagClass).toBe('govuk-tag--green')
  })

  test('returns Not uploaded when non-EU non-OECD without evidence', () => {
    const result = evidenceStatus(
      { isEu: false, isOecd: false, besEvidence: { besEvidenceUploads: [] } },
      t
    )
    expect(result.text).toBe('evidenceNotUploaded')
    expect(result.tagClass).toBe('govuk-tag--grey')
  })
})

describe('#removeBesEvidenceFile', () => {
  const uploads = [{ fileId: 'a' }, { fileId: 'b' }]
  const args = (overrides = {}) => ({
    logger: { error: vi.fn() },
    organisationId: 'org-1',
    applicationId: 'app-1',
    siteId: 900001,
    uploads,
    fileId: 'a',
    ...overrides
  })
  let deleteFile

  beforeEach(() => {
    deleteFile = vi
      .spyOn(accreditationApiService, 'deleteBesEvidenceFile')
      .mockResolvedValue({})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('deletes a file when the site has another', async () => {
    expect(await removeBesEvidenceFile(args())).toBe('deleted')
    expect(deleteFile).toHaveBeenCalledWith('org-1', 'app-1', 900001, 'a')
  })

  test.each([
    ['the only file', [{ fileId: 'a' }], 'a'],
    ['a file that is not on the site', uploads, 'nope'],
    ['any file of a site with none', [], 'a']
  ])('refuses %s without calling the API', async (_, list, fileId) => {
    expect(await removeBesEvidenceFile(args({ uploads: list, fileId }))).toBe(
      'refused'
    )
    expect(deleteFile).not.toHaveBeenCalled()
  })

  test('reports a locked application as a conflict', async () => {
    deleteFile.mockRejectedValue(
      Object.assign(new Error('locked'), { status: 409 })
    )

    expect(await removeBesEvidenceFile(args())).toBe('conflict')
  })

  test('reports any other failure and logs it', async () => {
    deleteFile.mockRejectedValue(new Error('boom'))
    const input = args()

    expect(await removeBesEvidenceFile(input)).toBe('failed')
    expect(input.logger.error).toHaveBeenCalled()
  })
})

describe('#besEvidenceComplete', () => {
  const required = { isEu: false, isOecd: false }

  test('is true when no evidence is required', () => {
    expect(besEvidenceComplete({ isEu: true })).toBe(true)
  })

  test('is false when evidence is required and there are no files', () => {
    expect(besEvidenceComplete(required)).toBe(false)
  })

  test('is true when every file is Clean', () => {
    const site = {
      ...required,
      besEvidence: {
        besEvidenceUploads: [{ scanStatus: 'Clean' }, { scanStatus: 'Clean' }]
      }
    }
    expect(besEvidenceComplete(site)).toBe(true)
  })

  test('is false when the only file is Infected', () => {
    const site = {
      ...required,
      besEvidence: { besEvidenceUploads: [{ scanStatus: 'Infected' }] }
    }
    expect(besEvidenceComplete(site)).toBe(false)
  })

  test('is false when any file is not Clean', () => {
    const site = {
      ...required,
      besEvidence: {
        besEvidenceUploads: [
          { scanStatus: 'Clean' },
          { scanStatus: 'Infected' }
        ]
      }
    }
    expect(besEvidenceComplete(site)).toBe(false)
  })
})

describe('#isRejectedUpload', () => {
  test('is true only for Infected files', () => {
    expect(isRejectedUpload({ scanStatus: 'Infected' })).toBe(true)
    expect(isRejectedUpload({ scanStatus: 'Clean' })).toBe(false)
  })
})

describe('#evidenceListUrl', () => {
  test('is the evidence list while queried', () => {
    expect(evidenceListUrl('app-1', true)).toBe(
      '/accreditation/upload-evidence-for-overseas-site/app-1'
    )
  })

  test('is the site list otherwise', () => {
    expect(evidenceListUrl('app-1', false)).toBe(
      '/accreditation/select-overseas-sites/app-1'
    )
  })
})
