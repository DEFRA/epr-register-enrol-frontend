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

// RA-659: the in-year change application (the draft's requests), its
// declaration and what follows it, for every request type, keyed by the
// registration as the other manage pages.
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
