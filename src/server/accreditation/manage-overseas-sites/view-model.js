import {
  ITEM_STATUSES,
  isRegisteredOrsUpdate,
  isOrsWithdrawal
} from '../../common/constants/changeRequests.js'
import { isItemForSite } from '../../common/helpers/changeRequestSite.js'
import { hasValue } from '../../common/helpers/hasValue.js'
import { orsAddressLine } from '../../common/helpers/orsAddress.js'
import { requiresConditionsOfExport } from '../../common/helpers/overseasSiteAnswerValidation.js'
import {
  addSiteToRequestUrl,
  addToAccreditationUrl,
  besEvidenceFileDeleteUrl,
  stepUrl,
  updateUrl,
  withdrawUrl
} from './urls.js'

// RA-492: view models for the in-year add-ORS pages, built from the
// backend's AccreditationChangesView (see accreditationChangesService.js).

// Backend field (lockedFields / missingFields / PATCH body) -> summary row
// and the step that edits it. Country and coordinates share the location
// step; the other rows have no step because the backend cannot change them.
export const EDITABLE_FIELDS = {
  country: { row: 'location', step: 'location' },
  coordinates: { row: 'coordinates', step: 'location' },
  operationCodes: { row: 'recycling-operation', step: 'recycling-operation' },
  // As re-accreditation asks, through the application's own pages.
  baselCodes: { row: 'basel-codes', step: 'basel-codes' },
  rejectedLoadsArrangements: {
    row: 'repatriated-loads',
    step: 'rejected-loads'
  },
  conditionsOfExport: {
    row: 'conditions-of-export',
    step: 'conditions-of-export'
  },
  besEvidence: { row: 'bes-evidence', step: 'bes-evidence' }
}

/**
 * Whether a backend answer field is asked of this material. Conditions
 * of export apply to steel and aluminium only, in every in-year flow, as the
 * backend's ConditionsOfExportRule.
 */
export function isFieldAskedFor(field, materialType) {
  return (
    field !== 'conditionsOfExport' || requiresConditionsOfExport(materialType)
  )
}

/** A translation from this journey's `pages.manageOverseasSites` keys. */
export function manageSitesText(t, key, params) {
  return t(`pages.manageOverseasSites.${key}`, params)
}

export function findSite(view, siteId) {
  return view.sites?.find((entry) => String(entry.siteId) === String(siteId))
}

export function findRequestSite(view, siteId) {
  const site = findSite(view, siteId) ?? { siteId }
  return view.activeRequest?.sites?.find((item) => isItemForSite(item, site))
}

/**
 * RA-492's part of RA-425's Manage overseas reprocessing sites page
 * (f02/f03/f12/f13): where each ORS stands in the operator's in-year change
 * requests, and how many sites the in-progress request holds (AC10 banner).
 */
export function changeRequestsSummary(view) {
  const statusBySiteId = new Map(
    (view.sites ?? []).map((entry) => [
      String(entry.siteId),
      entry.pendingRequestStatus ?? null
    ])
  )
  return {
    pendingRequestStatus: (siteId) =>
      statusBySiteId.get(String(siteId)) ?? null,
    isInDraftRequest: (siteId) => Boolean(findRequestSite(view, siteId)),
    // RA-676: the draft's item for the ORS withdraws it.
    isWithdrawalInDraft: (siteId) =>
      isOrsWithdrawal(findRequestSite(view, siteId)),
    // RA-683: the draft's item for the ORS changes a registered ORS's details.
    isRegisteredUpdateInDraft: (siteId) => {
      const item = findRequestSite(view, siteId)
      return isRegisteredOrsUpdate(item)
    },
    readyForSubmissionCount: view.activeRequest?.sites?.length ?? 0
  }
}

// RA-492 and RA-682: the change tags a row's in-year request status gives it.
function changeTags(status) {
  return {
    pending: status === ITEM_STATUSES.submitted,
    inProgress: status === ITEM_STATUSES.inProgress
  }
}

/**
 * RA-682's actions for an approved ORS: "Submitted" and no action while a
 * submitted request holds it (AC03), "Ready to submit" and View while its change
 * is in the draft, otherwise Change. All lead to its details page.
 *
 * RA-814: each link is its own value, set only when it shows, as for a
 * registered ORS, so the combined table renders them without an either/or.
 * RA-676: an approved ORS with no active item can also be withdrawn, so
 * withdrawUrl shows with Change, and goes with it while the ORS is held. The
 * View link of an ORS whose draft item is its withdrawal opens the withdrawal's
 * own page (`withdrawing`), not the update's details.
 */
export function approvedSiteActions(
  applicationId,
  siteId,
  status,
  isInDraftRequest,
  withdrawing = false
) {
  const detailsUrl = withdrawing
    ? withdrawUrl(applicationId, siteId)
    : updateUrl(applicationId, siteId)
  const { pending, inProgress } = changeTags(status)
  const free = !pending && !inProgress
  return {
    pending,
    inProgress,
    viewUrl: inProgress && isInDraftRequest ? detailsUrl : null,
    changeUrl: free ? detailsUrl : null,
    withdrawUrl: free ? withdrawUrl(applicationId, siteId) : null
  }
}

/**
 * RA-492's actions for a registered ORS on RA-425's Manage overseas
 * reprocessing sites page: "Submitted" and no action while it is in a submitted
 * request (AC09), "Ready to submit" and a View link while it is in the draft
 * request, otherwise "Add to accreditation".
 *
 * RA-697: with no accreditation (a null applicationId, for registration only)
 * there is nothing to add the ORS to, and RA-492's View link has no
 * registration-only page yet, so neither link; the tag still follows the data.
 * View is also left out for an ORS tagged Ready to submit in a draft other than the
 * accreditation's own (a registration-only one), which this journey can't
 * open.
 *
 * RA-814: each link is its own value, set only when it shows, so later flows
 * (RA-683, RA-676) can add theirs to a row alongside these.
 */
export function registeredSiteActions(
  applicationId,
  siteId,
  status,
  isInDraftRequest
) {
  const hasAccreditation = Boolean(applicationId)
  const { pending, inProgress } = changeTags(status)
  return {
    pending,
    inProgress,
    addUrl:
      hasAccreditation && !pending && !inProgress
        ? addSiteToRequestUrl(applicationId, siteId)
        : null,
    viewUrl:
      hasAccreditation && inProgress && isInDraftRequest
        ? addToAccreditationUrl(applicationId, siteId)
        : null
  }
}

function displayValue(t, field, value) {
  if (!hasValue(value)) {
    return ''
  }
  if (field === 'conditionsOfExport') {
    return t(value ? 'common.yes' : 'common.no')
  }
  return Array.isArray(value) ? value.join(', ') : String(value)
}

function fixedRow(id, label, value) {
  return { id, label, value, missing: !hasValue(value), action: null }
}

function editableRow({ t, applicationId, siteId, field, label, value }) {
  return {
    id: EDITABLE_FIELDS[field].row,
    label,
    value,
    missing: !hasValue(value),
    action: {
      href: stepUrl(applicationId, siteId, EDITABLE_FIELDS[field].step),
      text: manageSitesText(t, hasValue(value) ? 'change' : 'addInformation')
    }
  }
}

// The site's rows, each with the backend field that edits it (if any) and
// that field's own answer, which decides whether the row is missing: the
// location row shows the whole address but is missing only without a country.
export function siteDetailRows(t, site, effective) {
  const label = (key) => manageSitesText(t, `rows.${key}`)
  const answer = (field, key) => {
    const value = displayValue(t, field, effective[field])
    return {
      id: EDITABLE_FIELDS[field].row,
      field,
      label: label(key),
      value,
      answer: value
    }
  }
  const fixed = (id, key, value) => ({
    id,
    field: null,
    label: label(key),
    value,
    answer: value
  })
  return [
    fixed('site-name', 'siteName', site.siteName),
    {
      ...answer('country', 'location'),
      // RA-697: an operator-entered ORS's siteAddress already ends with its
      // country, so use the /manage one-line address, with the request's
      // country, rather than appending a second one.
      value: orsAddressLine({ ...site, country: effective.country })
    },
    answer('coordinates', 'coordinates'),
    fixed('contact-name', 'contactName', site.contactName),
    fixed('contact-email', 'contactEmail', site.contactEmail),
    fixed('contact-phone', 'contactPhone', site.contactPhone),
    answer('operationCodes', 'recyclingOperation'),
    answer('baselCodes', 'baselCodes'),
    answer('rejectedLoadsArrangements', 'repatriatedLoads'),
    answer('conditionsOfExport', 'conditionsOfExport')
  ]
}

const readOnlyRow = ({ id, label, value, answer }) => ({
  ...fixedRow(id, label, answer),
  value
})

/**
 * RA-697: the add-to-accreditation summary's site rows, with the request
 * site's effective answers, but never an action, for a read-only page. BES
 * evidence is left to the caller.
 */
export function buildSiteDetailRows({ t, entry, requestSite, materialType }) {
  return siteDetailRows(t, entry.site, requestSite.effective)
    .filter((row) => isFieldAskedFor(row.field, materialType))
    .map(readOnlyRow)
}

/**
 * Add to accreditation summary rows (f04/f09). "Add information" for a
 * field that has never been filled, "Change" for one the operator filled in
 * this request, and no action at all for a field already recorded on the
 * ORS (locked) or one the backend cannot change.
 */
export function buildSummaryRows({
  t,
  applicationId,
  entry,
  requestSite,
  materialType
}) {
  const locked = new Set(entry.lockedFields)
  const rows = siteDetailRows(t, entry.site, requestSite.effective)
    .filter((row) => isFieldAskedFor(row.field, materialType))
    .map((row) =>
      row.field && !locked.has(row.field)
        ? {
            ...editableRow({
              t,
              applicationId,
              siteId: entry.siteId,
              field: row.field,
              label: row.label,
              value: row.answer
            }),
            value: row.value
          }
        : readOnlyRow(row)
    )
  const label = (key) => manageSitesText(t, `rows.${key}`)

  const { held, added } = grantedBesUploads(entry.site, requestSite)
  if (requestSite.besEvidenceRequired || held.length + added.length > 0) {
    rows.push({
      ...editableRow({
        t,
        applicationId,
        siteId: entry.siteId,
        field: 'besEvidence',
        label: label('besEvidence'),
        value: added.map((file) => file.filename).join(', ')
      }),
      missing: requestSite.besEvidenceRequired && added.length === 0,
      // The site's own files count towards the cap and unique names but are
      // the accreditation's, not the request's, so only the request's can be
      // removed, as on the reaccreditation journey's evidence page.
      files: [
        ...held.map((file) => ({
          fileId: file.fileId,
          filename: file.filename,
          deleteUrl: null
        })),
        ...added.map((file) => ({
          fileId: file.fileId,
          filename: file.filename,
          deleteUrl: besEvidenceFileDeleteUrl(
            applicationId,
            entry.siteId,
            file.fileId
          )
        }))
      ]
    })
  }
  return rows
}

export function besUploadsOf(holder) {
  return holder?.besEvidence?.besEvidenceUploads ?? []
}

/**
 * As the backend's ChangeRequestRules.GrantedBesEvidence: the BES files the
 * site already holds on the accreditation, and the request's files a grant
 * would add to them (one the site already holds is not added again).
 */
export function grantedBesUploads(site, requestSite) {
  const held = besUploadsOf(site)
  const heldIds = new Set(held.map((file) => file.fileId))
  return {
    held,
    added: besUploadsOf(requestSite).filter((file) => !heldIds.has(file.fileId))
  }
}

/**
 * AC02: the backend's missingFields for one request site, as error-summary
 * items pointing at the summary rows.
 */
export function buildMissingFieldErrors(t, requestSite) {
  return requestSite.missingFields
    .filter((field) => EDITABLE_FIELDS[field])
    .map((field) => ({
      row: EDITABLE_FIELDS[field].row,
      text: manageSitesText(t, `missing.${field}`)
    }))
}
