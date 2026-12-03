import {
  changeApplicationUrl,
  changeRequestItemUrl,
  manageUrl,
  overseasSitesUrl
} from '../../manage/helpers/manage-urls.js'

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

/** The Manage your registration and accreditation dashboard for `view`. */
export function manageDashboardUrl(view, currentLocale) {
  return manageUrl(manageParams(view, view.organisationNumber), currentLocale)
}

/** One change request item's page under /manage, for `view`'s accreditation. */
export function changeRequestItemUrlFor(view, itemId, currentLocale) {
  return changeRequestItemUrl(
    manageParams(view, view.organisationNumber),
    itemId,
    currentLocale
  )
}

/** RA-425's Manage overseas reprocessing sites page for `view`. */
export function manageSitesUrl(view, currentLocale) {
  return overseasSitesUrl(
    manageParams(view, view.organisationNumber),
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

export function changeApplicationUrlFor(view, currentLocale) {
  return changeApplicationUrl(
    manageParams(view, view.organisationNumber),
    currentLocale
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

// GOV.UK Pay's return to us carries only our own opaque token (RA-719).
export const PAYMENT_RETURN_TOKEN = /^[A-Za-z0-9_-]{20,100}$/

export function paymentReturnUrl(applicationId, token) {
  return `${journeyUrl(applicationId)}/payment/return/${encodeURIComponent(token)}`
}

// A payment page reached from more than one place is told which, so its Back
// link goes there: the first "How would you like to pay?" straight after the
// declaration (`pay`), the page GOV.UK Pay returned to (its token), or the
// declaration itself when card isn't offered (`submitted`). Only these are
// read back, never a URL.
const CAME_FROM = ['pay', 'submitted']

function withCameFrom(url, cameFrom) {
  const separator = url.includes('?') ? '&' : '?'
  if (cameFrom?.returnToken) {
    return `${url}${separator}from=return&token=${encodeURIComponent(cameFrom.returnToken)}`
  }
  const from = CAME_FROM.find((origin) => cameFrom?.[origin])
  return from ? `${url}${separator}from=${from}` : url
}

export function cameFromQuery(query = {}) {
  if (
    query.from === 'return' &&
    typeof query.token === 'string' &&
    PAYMENT_RETURN_TOKEN.test(query.token)
  ) {
    return { returnToken: query.token }
  }
  return CAME_FROM.includes(query.from) ? { [query.from]: true } : {}
}

export function paymentUrl(applicationId, requestId, cameFrom) {
  return withCameFrom(
    forRequest(`${journeyUrl(applicationId)}/payment`, requestId),
    cameFrom
  )
}

// RA-718: submitted, now choose how to pay (Figma: "Further action needed").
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
export function paymentSummaryUrl(applicationId, requestId, cameFrom) {
  return withCameFrom(
    forRequest(`${journeyUrl(applicationId)}/payment-summary`, requestId),
    cameFrom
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

// RA-676: withdrawing an accredited ORS from the accreditation. One page, which
// confirms the withdrawal and, posted, adds it to the draft request.
export function withdrawUrl(applicationId, siteId) {
  return `${journeyUrl(applicationId)}/withdraw/${siteId}`
}

export function submittedUrl(applicationId, requestId) {
  return forRequest(`${journeyUrl(applicationId)}/submitted`, requestId)
}
