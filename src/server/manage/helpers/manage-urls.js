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

export function changeRequestsByReferenceUrl(
  params,
  submissionReference,
  currentLocale
) {
  return `${changeRequestsUrl(params, currentLocale)}?reference=${encodeURIComponent(submissionReference)}`
}

export function changeRequestItemUrl(params, itemId, currentLocale) {
  return `${changeRequestsUrl(params, currentLocale)}/${encodeURIComponent(itemId)}`
}

// RA-497: the Upgrade tonnage link, which goes on to the page for where the
// upgrade stands, then the journey's pages.
export const UPGRADE_TONNAGE_STEPS = Object.freeze({
  band: 'band',
  topBand: 'top-band',
  review: 'review',
  cancel: 'cancel',
  declaration: 'declaration'
})

export function upgradeTonnageUrl(params, currentLocale) {
  return `${manageUrl(params, currentLocale)}/upgrade-tonnage`
}

export function upgradeTonnageStepUrl(params, step, currentLocale) {
  return `${upgradeTonnageUrl(params, currentLocale)}/${step}`
}

export function changeRequestsOfTypeUrl(params, type, currentLocale) {
  return `${changeRequestsUrl(params, currentLocale)}?type=${encodeURIComponent(type)}`
}

export function changeApplicationUrl(params, currentLocale) {
  return `${manageUrl(params, currentLocale)}/change-application`
}

// RA-497: a tonnage band upgrade draft sits beside the ORS draft, and is
// resumed on its own review page.
export function draftResumeUrl(params, { isTonnage }, currentLocale) {
  return isTonnage
    ? upgradeTonnageStepUrl(params, UPGRADE_TONNAGE_STEPS.review, currentLocale)
    : changeApplicationUrl(params, currentLocale)
}

function forRequest(url, requestId) {
  return requestId ? `${url}?request=${encodeURIComponent(requestId)}` : url
}

export function changeApplicationDeclarationUrl(params, currentLocale) {
  return `${changeApplicationUrl(params, currentLocale)}/declaration`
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

// RA-659: a submitted in-year change application (RA-777's page) and
// RA-600's payment pages for it, keyed by the change request. The draft is
// still the one /change-application.
export function submittedApplicationUrl(params, requestId, currentLocale) {
  return `${manageUrl(params, currentLocale)}/change-applications/${encodeURIComponent(requestId)}`
}

// RA-875: the pages that link to the submitted in-year change application,
// so its Cancel and Back return there. Only these names are read back, never
// a URL; anything else is the manage page.
export const APPLICATION_ORIGINS = Object.freeze({
  manage: 'manage',
  changeRequests: 'change-requests',
  // RA-876: Manage overseas reprocessing sites (Q29).
  overseasSites: 'overseas-sites'
})

const ORIGIN_URLS = new Map([
  [APPLICATION_ORIGINS.manage, manageUrl],
  [APPLICATION_ORIGINS.changeRequests, changeRequestsUrl],
  [APPLICATION_ORIGINS.overseasSites, overseasSitesUrl]
])

export function submittedApplicationUrlFrom(
  params,
  requestId,
  from,
  currentLocale
) {
  const url = submittedApplicationUrl(params, requestId, currentLocale)
  return ORIGIN_URLS.has(from) ? `${url}?from=${from}` : url
}

export function applicationOriginUrl(params, from, currentLocale) {
  return (ORIGIN_URLS.get(from) ?? manageUrl)(params, currentLocale)
}

// GOV.UK Pay's return to us carries only our own opaque token (RA-719).
export const PAYMENT_RETURN_TOKEN = /^[A-Za-z0-9_-]{20,100}$/

// A payment page reached from more than one place is told which, so its Back
// link goes there: the first "How would you like to pay?" straight after the
// declaration (`pay`), or the page GOV.UK Pay returned to (its token). Only
// these are read back, never a URL.
const CAME_FROM = ['pay']

function withCameFrom(url, cameFrom) {
  if (cameFrom?.returnToken) {
    return `${url}?from=return&token=${encodeURIComponent(cameFrom.returnToken)}`
  }
  const from = CAME_FROM.find((origin) => cameFrom?.[origin])
  return from ? `${url}?from=${from}` : url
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

// RA-718: submitted, now choose how to pay (Figma: "Further action needed").
export function submittedApplicationPayUrl(params, requestId, currentLocale) {
  return `${submittedApplicationUrl(params, requestId, currentLocale)}/pay`
}

// RA-777: back to paying a submitted request later (Figma: "How would you
// like to pay?", with no submitted panel).
export function submittedApplicationResumePayUrl(
  params,
  requestId,
  currentLocale
) {
  return `${submittedApplicationPayUrl(params, requestId, currentLocale)}?resume=1`
}

// RA-722: Pay by bank transfer.
export function submittedApplicationBankTransferUrl(
  params,
  requestId,
  currentLocale,
  cameFrom
) {
  return withCameFrom(
    `${submittedApplicationUrl(params, requestId, currentLocale)}/bank-transfer`,
    cameFrom
  )
}

export function submittedApplicationPaymentReturnUrl(
  params,
  requestId,
  token,
  currentLocale
) {
  return `${submittedApplicationUrl(params, requestId, currentLocale)}/payment/return/${encodeURIComponent(token)}`
}

// RA-776: the detailed payment summary for a card payment.
export function submittedApplicationPaymentSummaryUrl(
  params,
  requestId,
  currentLocale,
  cameFrom
) {
  return withCameFrom(
    `${submittedApplicationUrl(params, requestId, currentLocale)}/payment-summary`,
    cameFrom
  )
}

// RA-659: adding a new ORS to the registration. The journey starts with the
// site name, before the ORS exists; each later step is keyed by its item.
export const NEW_SITE_STEPS = Object.freeze({
  siteName: 'site-name',
  location: 'location',
  contactDetails: 'contact-details',
  recyclingOperations: 'recycling-operations',
  // Whether to add it to the accreditation, then the accreditation
  // answers when it is.
  addToAccreditation: 'add-to-accreditation',
  baselCodes: 'basel-codes',
  rejectedLoads: 'rejected-loads',
  conditionsOfExport: 'conditions-of-export',
  besEvidence: 'bes-evidence',
  checkYourAnswers: 'check-your-answers',
  remove: 'remove'
})

export function newSiteUrl(params, currentLocale) {
  return `${manageUrl(params, currentLocale)}/new-overseas-site`
}

export function newSiteStepUrl(params, itemId, step, currentLocale) {
  return `${newSiteUrl(params, currentLocale)}/${encodeURIComponent(itemId)}/${step}`
}

// RA-683: changing a registered ORS's details, keyed by the ORS id.
// The details page is the journey's start; each question page and check your
// answers follow it.
export const UPDATE_ORS_STEPS = Object.freeze({
  siteName: 'site-name',
  location: 'location',
  contactDetails: 'contact-details',
  recyclingOperations: 'recycling-operations',
  checkYourAnswers: 'check-your-answers',
  remove: 'remove'
})

export function updateRegisteredOrsUrl(params, orsId, currentLocale) {
  return `${manageUrl(params, currentLocale)}/update-registered-ors/${encodeURIComponent(orsId)}`
}

export function updateRegisteredOrsStepUrl(params, orsId, step, currentLocale) {
  return `${updateRegisteredOrsUrl(params, orsId, currentLocale)}/${step}`
}
