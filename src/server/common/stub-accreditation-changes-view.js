// RA-492/RA-697/RA-682: the stub accreditation-changes API's views, built as
// the backend's AccreditationChangesView is. See stub-accreditation-changes.js.

import {
  ACTIVE_ITEM_STATUSES,
  MISSING_CHANGES,
  ORS_UPDATE_DETAIL_FIELDS,
  SITE_ACCREDITATION_STATUSES,
  isChargeableItem,
  isNewOrs,
  isOrsUpdate,
  isOrsWithdrawal,
  orsUpdateDetailsOf
} from './constants/changeRequests.js'
import { isItemForSite } from './helpers/changeRequestSite.js'
import { hasValue } from './helpers/hasValue.js'
import { requiresConditionsOfExport } from './helpers/overseasSiteAnswerValidation.js'
import { ORS_FEE, PENCE_PER_POUND } from './helpers/paymentDetails.js'
import { isQueried, queriedEffective, queryView } from './stub-queried-items.js'
import {
  ADDABLE,
  LOCKABLE,
  addableFieldsOf,
  heldBaselCodes,
  heldValue,
  isAskedFor,
  lockedFieldsOf
} from './stub-ors-answers.js'
import { newOrsItemView } from './stub-new-ors.js'

const CHARGE_PER_SITE_PENCE = ORS_FEE * PENCE_PER_POUND

// Conditions of export only excuse a site for a material they apply to.
function besRequired(site, effective, materialType) {
  const conditionsMet =
    requiresConditionsOfExport(materialType) &&
    effective.conditionsOfExport === true
  return !site.isEu && !site.isOecd && !conditionsMet
}

export const isUpdate = isOrsUpdate

// Blank and missing are treated as the same answer. The backend stores a blank
// optional line as missing, so for what the forms send this matches it.
export function sameValue(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) {
    return [a ?? []].flat().join() === [b ?? []].flat().join()
  }
  return (a ?? '') === (b ?? '')
}

// RA-682: an update's details as well as RA-697's fields. As the backend, an
// update that changes nothing yet is missing its changes; a seeded one has no
// proposed details or interim changes. New BES evidence is a change too.
// RA-935: and so is an added answer the ORS lacked, each missing until added.
function updateFields(site, entry, materialType) {
  const previous = orsUpdateDetailsOf(site)
  const proposed = entry.proposed ?? previous
  const interimSiteChanges = entry.interimSiteChanges ?? []
  const added = (field) => hasValue(entry.answers[field])
  const changed =
    interimSiteChanges.length > 0 ||
    entry.besEvidenceUploads.length > 0 ||
    ADDABLE.some(added) ||
    ORS_UPDATE_DETAIL_FIELDS.some(
      (field) => !sameValue(proposed[field], previous[field])
    )
  const missingFields = [
    ...(changed ? [] : [MISSING_CHANGES]),
    ...addableFieldsOf(site, materialType).filter((field) => !added(field))
  ]
  return {
    siteName: proposed.siteName ?? entry.siteName ?? site.siteName,
    previous,
    proposed,
    interimSiteChanges,
    missingFields,
    isComplete: missingFields.length === 0
  }
}

// RA-676: a withdrawal needs no answers or evidence, as an update needs none.
function missingAnswers(site, entry, effective, materialType) {
  if (isOrsWithdrawal(entry)) {
    return { required: false, missingFields: [] }
  }
  const required = besRequired(site, effective, materialType)
  const missingFields = LOCKABLE.filter(
    (field) => isAskedFor(field, materialType) && !hasValue(effective[field])
  )
  if (required && entry.besEvidenceUploads.length === 0) {
    missingFields.push('besEvidence')
  }
  return { required, missingFields }
}

// site is empty for an item whose site the view doesn't list.
function requestSiteView(site, entry, materialType) {
  if (isNewOrs(entry)) {
    return newOrsItemView(entry, materialType)
  }
  const effective = Object.fromEntries(
    LOCKABLE.map((field) => [
      field,
      entry.answers[field] ?? heldValue(site, field) ?? null
    ])
  )
  const { required, missingFields } = missingAnswers(
    site,
    entry,
    effective,
    materialType
  )
  const view = {
    siteId: entry.siteId,
    orsId: entry.orsId ?? site.orsId ?? null,
    siteName: entry.siteName ?? site.siteName,
    answers: entry.answers,
    effective: { ...effective, ...queriedEffective(site, entry) },
    besEvidenceRequired: required,
    // RA-902: as the backend's, offered on an add to the accreditation (not an
    // update or a withdrawal) whether or not the rule requires it.
    besEvidenceOffered: !isUpdate(entry) && !isOrsWithdrawal(entry),
    besEvidence: { besEvidenceUploads: entry.besEvidenceUploads },
    missingFields,
    isComplete: missingFields.length === 0,
    itemId: entry.itemId,
    changeType: entry.changeType,
    selected: entry.selected === true,
    // As the backend's, which answers Yes for any selected item.
    accreditationAnswered:
      entry.accreditationAnswered === true || entry.selected === true,
    status: entry.status,
    validFrom: entry.validFrom,
    validTo: entry.validTo,
    withdrawnAt: entry.withdrawnAt,
    caseManagementReference: entry.caseManagementReference ?? null,
    query: queryView(site, entry)
  }
  return isUpdate(entry)
    ? { ...view, ...updateFields(site, entry, materialType) }
    : view
}

const siteFor = (sites, item) => sites.find((site) => isItemForSite(item, site))

function requestView(request, siteList, materialType) {
  const sites = request.sites.map((entry) => ({
    ...requestSiteView(siteFor(siteList, entry) ?? {}, entry, materialType),
    chargePence: isChargeableItem(entry) ? CHARGE_PER_SITE_PENCE : 0
  }))
  const chargeableSites = request.sites.filter(isChargeableItem).length
  return {
    requestId: request.requestId,
    status: request.status,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    submittedAt: request.submittedAt ?? null,
    submittedBy: request.submittedBy ?? null,
    sites,
    isComplete: sites.length > 0 && sites.every((site) => site.isComplete),
    charge: {
      chargeableSites,
      chargePerSitePence: CHARGE_PER_SITE_PENCE,
      totalPence: chargeableSites * CHARGE_PER_SITE_PENCE
    },
    tonnageBandUpgrade: request.tonnageBandUpgrade ?? null,
    submissionReference: request.submissionReference ?? null
  }
}

export const isActive = (item) => ACTIVE_ITEM_STATUSES.has(item.status)

export function buildView(
  orgId,
  appId,
  application,
  store,
  registrationOnly = null
) {
  const sites = application.isExporter
    ? (application.overseasSites?.sites ?? [])
    : []
  const requests = [
    store.draft,
    ...store.submitted,
    registrationOnly?.draft,
    ...(registrationOnly?.submitted ?? [])
  ]
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const activeSiteItems = requests.flatMap((request) =>
    request.sites.filter(isActive).map((item) => ({ request, item }))
  )
  const siteView = (site) => {
    const pending = activeSiteItems.find(({ item }) =>
      isItemForSite(item, site)
    )?.request
    return {
      siteId: site.siteId,
      orsId: site.orsId,
      accreditationStatus:
        site.selected === false
          ? SITE_ACCREDITATION_STATUSES.registered
          : SITE_ACCREDITATION_STATUSES.approved,
      pendingRequestId: pending?.requestId ?? null,
      pendingRequestStatus: pending?.status ?? null,
      lockedFields: lockedFieldsOf(site),
      addableFields: addableFieldsOf(site, application.materialType),
      heldBaselCodes: heldBaselCodes(site),
      site
    }
  }
  return {
    organisationId: orgId,
    applicationId: appId,
    organisationName: application.organisationName ?? null,
    registrationId: application.registrationId,
    materialType: application.materialType,
    year: application.year,
    accreditationReference: application.accreditationReference ?? null,
    registrationReference: application.registrationReference ?? null,
    sites: sites.map(siteView),
    activeRequest: store.draft
      ? requestView(store.draft, sites, application.materialType)
      : null,
    requests: requests.map((r) =>
      requestView(r, sites, application.materialType)
    ),
    hasOpenQuery: requests.some((request) => request.sites.some(isQueried)),
    pendingOrsIds: [
      ...new Set(
        activeSiteItems
          .map(({ item }) => item.orsId ?? siteFor(sites, item)?.orsId)
          .filter(Boolean)
      )
    ]
  }
}
