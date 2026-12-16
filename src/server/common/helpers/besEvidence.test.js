import { describe, test, expect } from 'vitest'
import { besEvidenceRequired, evidenceStatus } from './besEvidence.js'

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
