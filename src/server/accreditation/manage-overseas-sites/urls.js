import {
  changeApplicationUrl,
  manageUrl,
  overseasSitesUrl
} from '../../manage/helpers/manage-urls.js'

export { PAYMENT_RETURN_TOKEN } from '../../manage/helpers/manage-urls.js'

// RA-492: in-year "add a registered ORS to a granted accreditation" journey.
// Every page is keyed by the APPROVED application's id. The journey starts
// from, and returns to, RA-425's Manage overseas reprocessing sites page.

function journeyUrl(applicationId) {
  return `/accreditation/manage-overseas-sites/${applicationId}`
}

/**
 * The /manage URL params for the accreditation in the backend's change view.
 * RA-739: the URL carries the organisation's number and the registration
 * number (the view's registrationReference). The view's organisationId is
 * ReEx's id, which /manage 404s, so the number comes from the session the
 * Manage overseas reprocessing sites page set up. A session started before
 * that page stored the number falls back to ReEx's id and so still gets a
 * 404 link, until the operator comes back in through the manage page.
 */
export function manageParams(view, organisationNumber) {
  return {
    organisationId: organisationNumber ?? view.organisationId,
    registrationNumber: view.registrationReference,
    materialType: view.materialType
  }
}

/** RA-425's Manage overseas reprocessing sites page for `view`. */
export function manageSitesUrl(view, currentLocale) {
  return overseasSitesUrl(
    manageParams(view, view.organisationNumber),
    currentLocale
  )
}

/**
 * Manage your registration and accreditation for `view`: where a payment page
 * with nothing to pay sends every operator (RA-497).
 */
export function manageUrlFor(view, currentLocale) {
  return manageUrl(manageParams(view, view.organisationNumber), currentLocale)
}

export function addSiteToRequestUrl(applicationId, siteId) {
  return `${journeyUrl(applicationId)}/sites/${siteId}`
}

export function addToAccreditationUrl(applicationId, siteId) {
  return `${journeyUrl(applicationId)}/add/${siteId}`
}

// RA-875: Cancel on the summary returns to Manage overseas reprocessing
// sites; Remove on the change application returns there instead.
export const CANCEL_ADD_FROM_CHANGE_APPLICATION = 'change-application'

export function cancelAddToAccreditationUrl(applicationId, siteId, from) {
  const url = `${addToAccreditationUrl(applicationId, siteId)}/cancel`
  return from ? `${url}?from=${from}` : url
}

export function stepUrl(applicationId, siteId, step) {
  return `${addToAccreditationUrl(applicationId, siteId)}/${step}`
}

// The ORS's interim sites, from the add-to-accreditation summary.
export const addInterimUrls = (applicationId, siteId) => ({
  new: `${addToAccreditationUrl(applicationId, siteId)}/interim-sites/new`,
  existing: (interimSiteId) =>
    `${addToAccreditationUrl(applicationId, siteId)}/interim-sites/${interimSiteId}`,
  addition: (changeId) =>
    `${addToAccreditationUrl(applicationId, siteId)}/interim-site-changes/${encodeURIComponent(changeId)}`
})

export function besEvidenceFileDeleteUrl(applicationId, siteId, fileId) {
  return stepUrl(
    applicationId,
    siteId,
    `bes-evidence/${encodeURIComponent(fileId)}/delete`
  )
}

export function changeApplicationUrlFor(view, currentLocale) {
  return changeApplicationUrl(
    manageParams(view, view.organisationNumber),
    currentLocale
  )
}

// RA-682: changing an accredited ORS's details (and its interim sites), keyed
// by the approved application's id and the ORS's site id, as RA-492's pages.
export function updateUrl(applicationId, siteId) {
  return `${journeyUrl(applicationId)}/update/${siteId}`
}

export function updatedUrl(applicationId, siteId, updated) {
  return `${updateUrl(applicationId, siteId)}?updated=${updated}`
}

export function updateStepUrl(applicationId, siteId, step) {
  return `${updateUrl(applicationId, siteId)}/details/${step}`
}

export function updateBesEvidenceUrl(applicationId, siteId) {
  return `${updateUrl(applicationId, siteId)}/bes-evidence`
}

export function updateBesEvidenceFileDeleteUrl(applicationId, siteId, fileId) {
  return `${updateBesEvidenceUrl(applicationId, siteId)}/${encodeURIComponent(fileId)}/delete`
}

export function continueUpdateUrl(applicationId, siteId) {
  return `${updateUrl(applicationId, siteId)}/continue`
}

export function cancelUpdateUrl(applicationId, siteId) {
  return `${updateUrl(applicationId, siteId)}/cancel`
}

export function newInterimSiteUrl(applicationId, siteId) {
  return `${updateUrl(applicationId, siteId)}/interim-sites/new`
}

export function interimSiteUrl(applicationId, siteId, interimSiteId) {
  return `${updateUrl(applicationId, siteId)}/interim-sites/${interimSiteId}`
}

export function interimSiteAdditionUrl(applicationId, siteId, changeId) {
  return `${updateUrl(applicationId, siteId)}/interim-site-changes/${encodeURIComponent(changeId)}`
}

export const updateInterimUrls = (applicationId, siteId) => ({
  new: newInterimSiteUrl(applicationId, siteId),
  existing: (interimSiteId) =>
    interimSiteUrl(applicationId, siteId, interimSiteId),
  addition: (changeId) =>
    interimSiteAdditionUrl(applicationId, siteId, changeId)
})

// RA-676: withdrawing an accredited ORS from the accreditation. One page, which
// confirms the withdrawal and, posted, adds it to the draft request.
export function withdrawUrl(applicationId, siteId) {
  return `${journeyUrl(applicationId)}/withdraw/${siteId}`
}
