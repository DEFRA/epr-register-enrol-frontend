import { getUser } from '../../common/helpers/auth/get-user.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import {
  CHANGE_TYPES,
  ITEM_STATUSES,
  isNewOrs,
  isOrsUpdate
} from '../../common/constants/changeRequests.js'
import { reExBackLinkUrl } from '../../common/helpers/accreditationUrls.js'
import { materialDisplayName } from '../../common/helpers/materialDisplayName.js'
import {
  PENCE_PER_POUND,
  buildInYearOrsPaymentDetails,
  buildPaymentReference,
  resolveNation,
  resolveRegulatorContact
} from '../../common/helpers/paymentDetails.js'
import { orsAddressLine } from '../../common/helpers/orsAddress.js'
import {
  accreditationChangesService,
  validationErrors
} from '../../common/helpers/accreditationChangesService.js'
import {
  buildViewData as buildDeclarationViewData,
  validateDeclaration
} from '../../accreditation/submit-declaration/controller.js'
import { manageSitesText } from '../../accreditation/manage-overseas-sites/view-model.js'
import { NOTHING_TO_DO } from '../../accreditation/manage-overseas-sites/controller.js'
import {
  addToAccreditationUrl,
  cancelUpdateUrl,
  updateUrl
} from '../../accreditation/manage-overseas-sites/urls.js'
import { loadManagePage } from '../helpers/manage-page.js'
import { changeTypeLabel } from '../change-requests/change-request-items.js'
import {
  changeApplicationDeclarationUrl,
  changeApplicationPaymentUrl,
  changeApplicationSubmittedUrl,
  changeApplicationUrl,
  changeRequestsUrl,
  NEW_SITE_STEPS,
  manageUrl,
  newSiteStepUrl,
  overseasSitesUrl
} from '../helpers/manage-urls.js'

// RA-659: the in-year change application (the registration's draft), its
// declaration, and the payment and submitted pages after it, on the manage
// path for every request type. The accreditation item step pages (RA-492's
// add to accreditation, RA-682's update) stay keyed by the accreditation and
// return here.

const VIEWS = {
  requests: 'accreditation/manage-overseas-sites/requests',
  declaration: 'accreditation/submit-declaration/index',
  payment: 'accreditation/view-payment-details/index',
  submitted: 'accreditation/manage-overseas-sites/update/submitted'
}

const registrationKey = (context) => [
  context.reExOrganisationId,
  context.registrationId,
  context.materialType
]

async function readDraft(context) {
  try {
    return await accreditationChangesService.getRegistrationDraft(
      ...registrationKey(context)
    )
  } catch (err) {
    if (err.status === statusCodes.notFound) {
      return null
    }
    throw err
  }
}

/**
 * The manage context, URL params and the registration's change requests view;
 * with `draft`, its draft too (null when there is none). Returns { response }
 * instead when the page must not render: the manage page's own refusals, and
 * RA-698's open query, while which the operator applies for nothing else.
 */
export async function loadChangeApplication(
  request,
  h,
  { draft: withDraft = false } = {}
) {
  const page = await loadManagePage(request, h, {
    exportersOnly: true,
    allowRegistrationOnly: true
  })
  if (page.response) {
    return page
  }
  const { context, currentLocale } = page
  const [view, draft] = await Promise.all([
    accreditationChangesService.getRegistrationView(
      ...registrationKey(context)
    ),
    withDraft ? readDraft(context) : null
  ])
  if (view?.hasOpenQuery) {
    return { response: h.redirect(manageUrl(request.params, currentLocale)) }
  }
  return { ...page, view, draft }
}

const sitesUrl = (request, currentLocale) =>
  overseasSitesUrl(request.params, currentLocale)

// An item's accreditation, or the operator's current one for an item stored
// before items carried their own.
const accreditationOf = (site, context) =>
  site.accreditationApplicationId ?? context.application?.applicationId ?? null

function itemUrl(site, context, request, currentLocale) {
  if (isNewOrs(site)) {
    return newSiteStepUrl(
      request.params,
      site.itemId,
      NEW_SITE_STEPS.checkYourAnswers,
      currentLocale
    )
  }
  const applicationId = accreditationOf(site, context)
  if (!applicationId) {
    return null
  }
  return isOrsUpdate(site)
    ? updateUrl(applicationId, site.siteId)
    : addToAccreditationUrl(applicationId, site.siteId)
}

function removeUrl(site, context, request, currentLocale) {
  if (isNewOrs(site)) {
    return newSiteStepUrl(
      request.params,
      site.itemId,
      NEW_SITE_STEPS.remove,
      currentLocale
    )
  }
  const applicationId = accreditationOf(site, context)
  return isOrsUpdate(site) && applicationId
    ? cancelUpdateUrl(applicationId, site.siteId)
    : null
}

// RA-682 AC05: only adding an ORS to the accreditation is charged.
function isChargeableItem(site) {
  return site.changeType === CHANGE_TYPES.addOverseasSite
}

function isCharged(changeRequest) {
  return (changeRequest?.charge?.chargeableSites ?? 0) > 0
}

function chargeFor(charge) {
  return {
    count: charge.chargeableSites,
    perSite: charge.chargePerSitePence / PENCE_PER_POUND,
    total: charge.totalPence / PENCE_PER_POUND
  }
}

function renderRequests(h, request, loaded, errors) {
  const { t, currentLocale, context, draft } = loaded
  const sites = draft?.sites ?? []
  const manageSites = sitesUrl(request, currentLocale)
  return h.view(VIEWS.requests, {
    pageTitle: manageSitesText(t, 'requests.title'),
    heading: manageSitesText(t, 'requests.title'),
    backLink: manageSites,
    cancelUrl: manageSites,
    // AC10, RA-814: "Add another request" goes to the combined ORS table.
    addAnotherUrl: manageSites,
    requests: sites.map((site) => ({
      siteId: site.siteId,
      orsId: site.orsId,
      // RA-659: a new ORS has no ORS id until it is submitted.
      rowId: site.orsId ?? site.itemId,
      siteName: site.siteName,
      address: orsAddressLine(site.effective ?? {}),
      typeLabel: changeTypeLabel(site.changeType, t, site.selected),
      // Figma: an item with no charge shows "-".
      charge: isChargeableItem(site)
        ? draft.charge.chargePerSitePence / PENCE_PER_POUND
        : null,
      viewUrl: itemUrl(site, context, request, currentLocale),
      removeUrl: removeUrl(site, context, request, currentLocale)
    })),
    // RA-682 AC05: only adding an ORS to the accreditation is charged.
    charge: isCharged(draft) ? chargeFor(draft.charge) : null,
    errors: errors ?? []
  })
}

// 3bb.49: the backend's submit refusals for a site's BES files, by its
// ValidationProblem key suffix, as the requests page's query parameter (also
// the summary page's reason). The message is the BES upload page's own, as in
// the accreditation application journey (user, 2026-11-18).
const BES_SUBMIT_REFUSALS = [
  {
    key: 'besEvidenceMaxFiles',
    reason: 'maxFiles',
    text: 'pages.uploadBesEvidence.validation.maxFiles'
  },
  {
    key: 'besEvidenceDuplicateFilename',
    reason: 'duplicateFilename',
    text: 'pages.uploadBesEvidence.validation.duplicateFilename'
  }
]

const SITE_ERROR_KEY = /^sites\[(\d+)\]\.(\w+)$/

function besRefusalQuery(err) {
  const siteIds = Object.keys(validationErrors(err))
    .map((key) => SITE_ERROR_KEY.exec(key))
    .filter(Boolean)
  const params = new URLSearchParams()
  for (const refusal of BES_SUBMIT_REFUSALS) {
    const ids = siteIds
      .filter(([, , suffix]) => suffix === refusal.key)
      .map(([, id]) => id)
    if (ids.length > 0) {
      params.set(refusal.reason, ids.join(','))
    }
  }
  return params.toString()
}

function besRefusalErrors(t, context, draft, query) {
  const sites = draft?.sites ?? []
  return BES_SUBMIT_REFUSALS.flatMap((refusal) => {
    const ids = new Set(String(query?.[refusal.reason] ?? '').split(','))
    return sites
      .filter((site) => ids.has(String(site.siteId)))
      .map((site) => ({
        href: `${itemUrl(site, context)}?reason=${refusal.reason}`,
        // A site refused for both reasons has two entries, so the reason keeps each id unique.
        testId: `error-request-${site.orsId}-${refusal.reason}`,
        text: t(refusal.text)
      }))
  })
}

export const changeApplicationGetController = {
  async handler(request, h) {
    const loaded = await loadChangeApplication(request, h, { draft: true })
    if (loaded.response) {
      return loaded.response
    }
    return renderRequests(
      h,
      request,
      loaded,
      besRefusalErrors(loaded.t, loaded.context, loaded.draft, request.query)
    )
  }
}

export const changeApplicationPostController = {
  async handler(request, h) {
    const loaded = await loadChangeApplication(request, h, { draft: true })
    if (loaded.response) {
      return loaded.response
    }
    const { t, currentLocale, context, draft } = loaded
    const sites = draft?.sites ?? []
    if (sites.length === 0) {
      return h.redirect(sitesUrl(request, currentLocale))
    }
    const incomplete = sites.filter((site) => site.isComplete === false)
    if (incomplete.length > 0) {
      const errors = incomplete.map((site) => ({
        href: itemUrl(site, context, request, currentLocale),
        testId: `error-request-${site.orsId ?? site.itemId}`,
        // RA-659: a new ORS has no ORS id yet.
        text: site.orsId
          ? manageSitesText(t, 'requests.incomplete', {
              site: site.siteName,
              orsId: site.orsId
            })
          : manageSitesText(t, 'requests.incompleteNewSite', {
              site: site.siteName
            })
      }))
      return renderRequests(h, request, loaded, errors).code(
        statusCodes.badRequest
      )
    }
    return h.redirect(
      changeApplicationDeclarationUrl(request.params, currentLocale)
    )
  }
}

function declarationViewData(request, loaded, fullName, jobTitle) {
  const { t, currentLocale } = loaded
  return {
    ...buildDeclarationViewData(t, null, fullName, jobTitle),
    backLink: changeApplicationUrl(request.params, currentLocale)
  }
}

export const declarationGetController = {
  async handler(request, h) {
    const loaded = await loadChangeApplication(request, h, { draft: true })
    if (loaded.response) {
      return loaded.response
    }
    if (!loaded.draft?.isComplete) {
      return h.redirect(
        changeApplicationUrl(request.params, loaded.currentLocale)
      )
    }
    return h.view(
      VIEWS.declaration,
      declarationViewData(request, loaded, '', '')
    )
  }
}

// RA-503: the bank payment reference the payment page shows. Sent with the
// submission, so the regulator sees the reference the operator was told to
// quote. Only an accreditation's changes are charged, so a registration-only
// operator has none.
function paymentReferenceFor(application) {
  return application
    ? buildPaymentReference(
        resolveNation(application),
        application.organisationNumber,
        application.isExporter
      )
    : null
}

/**
 * The submitted request a page after the declaration shows: the one just
 * submitted when the redirect names it, otherwise the most recently created
 * one that `matches` (the page opened directly, or with Back). Null when there
 * is none.
 */
function submittedRequest(view, requestId, matches) {
  return (
    view?.requests?.find(
      (changeRequest) =>
        changeRequest.status === ITEM_STATUSES.submitted &&
        (!requestId || changeRequest.requestId === requestId) &&
        matches(changeRequest)
    ) ?? null
  )
}

function submitFailed(request, h, loaded, err, { fullName, jobTitle }) {
  const { t, currentLocale } = loaded
  // 404: no draft to submit. 409: a concurrent submit (another tab) won,
  // so this one has nothing left to submit either.
  if (NOTHING_TO_DO.has(err.status)) {
    return h.redirect(sitesUrl(request, currentLocale))
  }
  if (err.status === statusCodes.unprocessableEntity) {
    const query = besRefusalQuery(err)
    const url = changeApplicationUrl(request.params, currentLocale)
    return h.redirect(query ? `${url}?${query}` : url)
  }
  logStructuredError(
    request.logger,
    err,
    { registrationId: loaded.context.registrationId },
    'Error submitting in-year change request'
  )
  return h
    .view(VIEWS.declaration, {
      ...declarationViewData(request, loaded, fullName, jobTitle),
      error: t('pages.submitDeclaration.validation.submitError')
    })
    .code(statusCodes.internalServerError)
}

export const declarationPostController = {
  async handler(request, h) {
    const loaded = await loadChangeApplication(request, h)
    if (loaded.response) {
      return loaded.response
    }
    const { t, currentLocale, context } = loaded
    const payload = request.payload ?? {}
    if (payload.submitAction === 'saveAndComeLater') {
      return h.redirect(sitesUrl(request, currentLocale))
    }
    const fullName = (payload.fullName ?? '').trim()
    const jobTitle = (payload.jobTitle ?? '').trim()
    const errors = validateDeclaration(fullName, jobTitle, t)
    if (Object.keys(errors).length > 0) {
      return h
        .view(VIEWS.declaration, {
          ...declarationViewData(request, loaded, fullName, jobTitle),
          errors
        })
        .code(statusCodes.badRequest)
    }
    let submitted
    try {
      submitted = await accreditationChangesService.submitForRegistration(
        ...registrationKey(context),
        {
          fullName,
          jobTitle,
          email: getUser(request)?.email ?? null,
          paymentReference: paymentReferenceFor(context.application)
        }
      )
    } catch (err) {
      return submitFailed(request, h, loaded, err, { fullName, jobTitle })
    }
    // RA-682 AC05: a request with nothing charged has nothing to pay. With no
    // request in the reply, the payment page finds the charged one, if any,
    // rather than the operator missing it.
    const next =
      !submitted || isCharged(submitted)
        ? changeApplicationPaymentUrl
        : changeApplicationSubmittedUrl
    return h.redirect(next(request.params, currentLocale, submitted?.requestId))
  }
}

// f07: the existing bank-transfer payment page, charged per ORS only
// (AC03/AC04) for the request just submitted.
export const paymentGetController = {
  async handler(request, h) {
    const loaded = await loadChangeApplication(request, h)
    if (loaded.response) {
      return loaded.response
    }
    const { t, currentLocale, context, view } = loaded
    const application = context.application
    const submitted = submittedRequest(view, request.query?.request, isCharged)
    if (!submitted || !application) {
      return h.redirect(sitesUrl(request, currentLocale))
    }
    const nation = resolveNation(application)
    const paymentDetails = buildInYearOrsPaymentDetails(
      application,
      t,
      nation,
      submitted.charge
    )
    return h.view(VIEWS.payment, {
      pageTitle: t('pages.viewPaymentDetails.title'),
      backLink: sitesUrl(request, currentLocale),
      backLinkText: manageSitesText(t, 'payment.backLink'),
      materialDisplay: materialDisplayName(application, t),
      submitterName: submitted.submittedBy.fullName,
      submitterEmail: submitted.submittedBy.email ?? '',
      paymentReference: paymentReferenceFor(application),
      regulatorName: paymentDetails.companyName ?? paymentDetails.accountName,
      regulatorContact: resolveRegulatorContact(nation),
      paymentDetails
    })
  }
}

function isFreeChange(changeRequest) {
  return changeRequest.sites?.length > 0 && !isCharged(changeRequest)
}

export const submittedGetController = {
  async handler(request, h) {
    const loaded = await loadChangeApplication(request, h)
    if (loaded.response) {
      return loaded.response
    }
    const { t, currentLocale, view, context } = loaded
    const submitted = submittedRequest(
      view,
      request.query?.request,
      isFreeChange
    )
    if (!submitted) {
      return h.redirect(sitesUrl(request, currentLocale))
    }
    return h.view(VIEWS.submitted, {
      pageTitle: t('pages.updateOverseasSite.submitted.title'),
      // RA-739/767: one reference for the submission, shared by its sites.
      reference: submitted.submissionReference ?? null,
      statusUrl: changeRequestsUrl(request.params, currentLocale),
      manageSitesUrl: sitesUrl(request, currentLocale),
      // RA-425: "home" is the Re/Ex material page.
      homeUrl: reExBackLinkUrl(
        context.reExOrganisationId,
        context.registrationId
      )
    })
  }
}
