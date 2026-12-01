import { overseasSitesUrl } from '../../manage/helpers/manage-urls.js'

// RA-492: in-year "add a registered ORS to a granted accreditation" journey.
// Every page is keyed by the APPROVED application's id. The journey starts
// from, and returns to, RA-425's Manage overseas reprocessing sites page.

function journeyUrl(applicationId) {
  return `/accreditation/manage-overseas-sites/${applicationId}`
}

/**
 * RA-425's Manage overseas reprocessing sites page for the accreditation in
 * the backend's change view. RA-739: the view's registrationReference is the
 * registration number the page's URL carries.
 */
export function manageSitesUrl(view, currentLocale) {
  return overseasSitesUrl(
    {
      organisationId: view.organisationId,
      registrationNumber: view.registrationReference,
      materialType: view.materialType
    },
    currentLocale
  )
}

export function addSiteToRequestUrl(applicationId, siteId) {
  return `${journeyUrl(applicationId)}/sites/${siteId}`
}

export function addToAccreditationUrl(applicationId, siteId) {
  return `${journeyUrl(applicationId)}/add/${siteId}`
}

export function stepUrl(applicationId, siteId, step) {
  return `${addToAccreditationUrl(applicationId, siteId)}/${step}`
}

export function besEvidenceFileDeleteUrl(applicationId, siteId, fileId) {
  return stepUrl(
    applicationId,
    siteId,
    `bes-evidence/${encodeURIComponent(fileId)}/delete`
  )
}

export function requestsUrl(applicationId) {
  return `${journeyUrl(applicationId)}/requests`
}

export function declarationUrl(applicationId) {
  return `${journeyUrl(applicationId)}/declaration`
}

function forRequest(url, requestId) {
  return requestId ? `${url}?request=${encodeURIComponent(requestId)}` : url
}

export function paymentUrl(applicationId, requestId) {
  return forRequest(`${journeyUrl(applicationId)}/payment`, requestId)
}

// RA-834: submitted, now choose how to pay (Figma: "Further action needed").
export function payUrl(applicationId, requestId) {
  return forRequest(`${journeyUrl(applicationId)}/pay`, requestId)
}

// RA-777: back to paying a submitted request later (Figma: "How would you
// like to pay?", with no submitted panel).
export function resumePayUrl(applicationId, requestId) {
  const url = payUrl(applicationId, requestId)
  return `${url}${url.includes('?') ? '&' : '?'}resume=1`
}

// RA-777: a submitted in year change application, its charges and whether
// they are paid (Figma: "In year change application").
export function applicationUrl(applicationId, requestId) {
  return forRequest(`${journeyUrl(applicationId)}/application`, requestId)
}

// RA-776: the detailed payment summary for a card payment.
export function paymentSummaryUrl(applicationId, requestId) {
  return forRequest(`${journeyUrl(applicationId)}/payment-summary`, requestId)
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

export function submittedUrl(applicationId, requestId) {
  return forRequest(`${journeyUrl(applicationId)}/submitted`, requestId)
}
