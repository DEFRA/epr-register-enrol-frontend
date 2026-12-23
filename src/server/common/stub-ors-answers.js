// The stub accreditation-changes API's rules for the answers
// an add supplies for a registered ORS, as the backend's ChangeRequestRules,
// ConditionsOfExportRule and UpdateOverseasSiteRules have them.

import { hasValue } from './helpers/hasValue.js'
import { requiresConditionsOfExport } from './helpers/overseasSiteAnswerValidation.js'

// Each locked once the ORS holds it, else required, in the backend's order.
// Basel/OECD codes and rejected loads too; conditions of export are
// asked of steel and aluminium only.
export const LOCKABLE = [
  'country',
  'coordinates',
  'operationCodes',
  'baselCodes',
  'rejectedLoadsArrangements',
  'conditionsOfExport'
]

/** Whether the material asks the answer: all but conditions of export always. */
export const isAskedFor = (field, materialType) =>
  field !== 'conditionsOfExport' || requiresConditionsOfExport(materialType)

export const heldBaselCodes = (site) =>
  [site.code1, site.code2, site.code3].filter(hasValue)

// RA-935: as the backend's UpdateOverseasSiteRules.AddableFields, the
// accreditation answers an approved ORS's update may add while it holds none.
// Each is required, so missing until the update adds it.
export const ADDABLE = ['operationCodes', 'baselCodes', 'conditionsOfExport']

export const addableFieldsOf = (site, materialType) =>
  site.siteId == null || site.selected === false
    ? []
    : ADDABLE.filter(
        (field) =>
          isAskedFor(field, materialType) && !hasValue(heldValue(site, field))
      )

/**
 * What the ORS holds for an answer. Its code1-3 are its Basel/OECD
 * codes (null when it has none), and its repatriatedLoads its rejected loads.
 */
export function heldValue(site, field) {
  if (field === 'baselCodes') {
    const codes = heldBaselCodes(site)
    return codes.length > 0 ? codes : null
  }
  if (field === 'rejectedLoadsArrangements') {
    return site.repatriatedLoads
  }
  return site[field]
}

// RA-676: no longer selected, with the date it was withdrawn.
export const isWithdrawn = (site) =>
  site.selected === false && hasValue(site.validTo)

/**
 * The answers the ORS locks. RA-676 Q9: an ORS withdrawn from the
 * accreditation locks nothing when it is added again: its old answers are
 * only defaults.
 */
export const lockedFieldsOf = (site) =>
  isWithdrawn(site)
    ? []
    : LOCKABLE.filter((field) => hasValue(heldValue(site, field)))

/** An answer as the backend stores it: trimmed, Basel codes upper case. */
export function storedAnswer(field, value) {
  if (field === 'baselCodes') {
    return value.map((code) => code.trim().toUpperCase())
  }
  return typeof value === 'string' ? value.trim() : value
}

const sameText = (sent, held) => (sent ?? '').trim() === (held ?? '').trim()

const sameCodes = (sent, held) => {
  const a = new Set(sent ?? [])
  const b = new Set(held ?? [])
  return a.size === b.size && [...a].every((code) => b.has(code))
}

const upper = (codes) => (codes ?? []).map((c) => c.trim().toUpperCase())

const UNCHANGED = {
  country: (sent, site) => sameText(sent, site.country),
  coordinates: (sent, site) => sameText(sent, site.coordinates),
  operationCodes: (sent, site) => sameCodes(sent, site.operationCodes),
  conditionsOfExport: (sent, site) => sent === site.conditionsOfExport,
  baselCodes: (sent, site) =>
    sameCodes(upper(sent), upper(heldBaselCodes(site))),
  rejectedLoadsArrangements: (sent, site) =>
    sameText(sent, site.repatriatedLoads)
}

/**
 * The locked fields an update's PATCH would change on the
 * approved ORS, as validation errors. The form echoes them back read-only, so
 * one sent as the ORS holds it is accepted. Basel codes and rejected
 * loads are locked too. RA-935: an `addable` field isn't locked.
 */
export function changedLockedOrsFields(site, body, addable = []) {
  return Object.fromEntries(
    LOCKABLE.filter(
      (field) =>
        !addable.includes(field) &&
        body?.[field] != null &&
        !UNCHANGED[field](body[field], site)
    ).map((field) => [
      field,
      [`${field} can't be changed for an approved overseas site.`]
    ])
  )
}
