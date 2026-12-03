import { localePrefix } from '../../common/helpers/localePrefix.js'

// The manage registration and accreditation page, which Re/Ex links to (see
// MANAGE_PATH in manage/index.js).
export function manageUrl(
  { organisationId, registrationNumber, materialType },
  currentLocale
) {
  return `${localePrefix(currentLocale)}/manage/${organisationId}/${encodeURIComponent(registrationNumber)}/${materialType}`
}

export function overseasSitesUrl(params, currentLocale) {
  return `${manageUrl(params, currentLocale)}/overseas-sites`
}

export function changeRequestsUrl(params, currentLocale) {
  return `${manageUrl(params, currentLocale)}/change-requests`
}

export function changeRequestItemUrl(params, itemId, currentLocale) {
  return `${changeRequestsUrl(params, currentLocale)}/${encodeURIComponent(itemId)}`
}

export function changeApplicationUrl(params, currentLocale) {
  return `${manageUrl(params, currentLocale)}/change-application`
}

function forRequest(url, requestId) {
  return requestId ? `${url}?request=${encodeURIComponent(requestId)}` : url
}

export function changeApplicationDeclarationUrl(params, currentLocale) {
  return `${changeApplicationUrl(params, currentLocale)}/declaration`
}

export function changeApplicationPaymentUrl(params, currentLocale, requestId) {
  return forRequest(
    `${changeApplicationUrl(params, currentLocale)}/payment`,
    requestId
  )
}

export function changeApplicationSubmittedUrl(
  params,
  currentLocale,
  requestId
) {
  return forRequest(
    `${changeApplicationUrl(params, currentLocale)}/submitted`,
    requestId
  )
}

// RA-659: adding a new ORS to the registration. The journey starts with the
// site name, before the ORS exists; each later step is keyed by its item.
export const NEW_SITE_STEPS = Object.freeze({
  siteName: 'site-name',
  location: 'location',
  contactDetails: 'contact-details',
  recyclingOperations: 'recycling-operations',
  baselCodes: 'basel-convention-and-oecd-code',
  repatriatedLoads: 'repatriated-loads',
  conditionsOfExport: 'conditions-of-export',
  checkYourAnswers: 'check-your-answers',
  remove: 'remove'
})

export function newSiteUrl(params, currentLocale) {
  return `${manageUrl(params, currentLocale)}/new-overseas-site`
}

export function newSiteStepUrl(params, itemId, step, currentLocale) {
  return `${newSiteUrl(params, currentLocale)}/${encodeURIComponent(itemId)}/${step}`
}

// RA-659 (user, 2026-12-03): a new ORS's interim sites, added from its check
// your answers page and each changed or removed from there.
export function newSiteInterimSiteUrl(params, itemId, changeId, currentLocale) {
  return newSiteStepUrl(
    params,
    itemId,
    `interim-sites/${encodeURIComponent(changeId ?? 'new')}`,
    currentLocale
  )
}
