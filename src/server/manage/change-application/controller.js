import { getUser } from '../../common/helpers/auth/get-user.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import {
  isChargeableItem,
  isNewOrs,
  isOrsUpdate,
  isRegisteredOrsUpdate,
  isOrsWithdrawal,
  onlyMissingChanges
} from '../../common/constants/changeRequests.js'
import { materialDisplayName } from '../../common/helpers/materialDisplayName.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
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
import {
  NOTHING_TO_DO,
  isCharged,
  paymentReferenceFor,
  submittedRequest
} from '../../accreditation/manage-overseas-sites/controller.js'
import {
  addToAccreditationUrl,
  CANCEL_ADD_FROM_CHANGE_APPLICATION,
  cancelAddToAccreditationUrl,
  cancelUpdateUrl,
  updateUrl,
  withdrawUrl
} from '../../accreditation/manage-overseas-sites/urls.js'
import { loadManagePage } from '../helpers/manage-page.js'
import { readRegistrationView } from '../helpers/registration-view.js'
import { changeTypeLabel } from '../change-requests/change-request-items.js'
import {
  changeApplicationDeclarationUrl,
  changeApplicationSubmittedUrl,
  changeApplicationUrl,
  changeRequestsUrl,
  manageUrl,
  NEW_SITE_STEPS,
  newSiteStepUrl,
  overseasSitesUrl,
  UPDATE_ORS_STEPS,
  updateRegisteredOrsStepUrl,
  updateRegisteredOrsUrl,
  submittedApplicationBankTransferUrl,
  submittedApplicationPayUrl
} from '../helpers/manage-urls.js'

// RA-659: the in-year change application (the registration's draft), its
// declaration, and the payment and submitted pages after it, on the manage
// path for every request type. The accreditation item step pages (RA-492's
// add to accreditation, RA-682's update) stay keyed by the accreditation and
// return here.

const VIEWS = {
  requests: 'accreditation/manage-overseas-sites/requests',
  declaration: 'accreditation/submit-declaration/index',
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
 * The manage context, URL params and the registration's change requests view
 * (null with `view: false`); with `draft`, its draft too (null when there is
 * none). Returns { response }
 * instead when the page must not render: the manage page's own refusals, or,
 * for a registration not imported (RA-938), the Manage ORS list. A
 * registration-only operator's view is read even with `view: false`, as only
 * it tells that; a page that did not ask for it carries on without it when it
 * fails for any other reason, as before RA-938. Not imported wins over a
 * failed draft read, as there is no draft to show.
 * RA-698's open query holds only the queried ORS (the one-active-change rule),
 * so it does not stop the change application.
 */
export async function loadChangeApplication(
  request,
  h,
  { draft: withDraft = false, view: withView = true } = {}
) {
  const page = await loadManagePage(request, h, {
    exportersOnly: true,
    allowRegistrationOnly: true
  })
  if (page.response) {
    return page
  }
  const { context } = page
  const [viewRead, draftRead] = await Promise.allSettled([
    withView || context.isRegistrationOnly
      ? readRegistrationView(request, context)
      : { view: null, notImported: false },
    withDraft ? readDraft(context) : null
  ])
  if (viewRead.value?.notImported) {
    return {
      response: h.redirect(overseasSitesUrl(request.params, page.currentLocale))
    }
  }
  if (viewRead.status === 'rejected') {
    if (withView) {
      throw viewRead.reason
    }
    logStructuredError(
      request.logger,
      viewRead.reason,
      { registrationId: context.registrationId },
      'Error reading the registration change requests view'
    )
  }
  if (draftRead.status === 'rejected') {
    throw draftRead.reason
  }
  return {
    ...page,
    view: withView ? viewRead.value.view : null,
    draft: draftRead.value
  }
}

const sitesUrl = (request, currentLocale) =>
  overseasSitesUrl(request.params, currentLocale)

// An item's accreditation, or the operator's current one for an item stored
// before items carried their own.
const accreditationOf = (site, context) =>
  site.accreditationApplicationId ?? context.application?.applicationId ?? null

// RA-683: an update of a registered ORS has its own pages on the manage path.
function itemUrl(site, context, request, currentLocale) {
  if (isRegisteredOrsUpdate(site) && site.orsId) {
    return updateRegisteredOrsStepUrl(
      request.params,
      site.orsId,
      UPDATE_ORS_STEPS.checkYourAnswers,
      currentLocale
    )
  }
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
  if (isOrsWithdrawal(site)) {
    return withdrawUrl(applicationId, site.siteId)
  }
  return isOrsUpdate(site)
    ? updateUrl(applicationId, site.siteId)
    : addToAccreditationUrl(applicationId, site.siteId)
}

function removeUrl(site, context, request, currentLocale) {
  if (isRegisteredOrsUpdate(site) && site.orsId) {
    return updateRegisteredOrsStepUrl(
      request.params,
      site.orsId,
      UPDATE_ORS_STEPS.remove,
      currentLocale
    )
  }
  if (isNewOrs(site)) {
    return newSiteStepUrl(
      request.params,
      site.itemId,
      NEW_SITE_STEPS.remove,
      currentLocale
    )
  }
  const applicationId = accreditationOf(site, context)
  if (!applicationId) {
    return null
  }
  return isOrsUpdate(site) || isOrsWithdrawal(site)
    ? cancelUpdateUrl(applicationId, site.siteId)
    : cancelAddToAccreditationUrl(
        applicationId,
        site.siteId,
        CANCEL_ADD_FROM_CHANGE_APPLICATION
      )
}

function chargeFor(charge) {
  return {
    count: charge.chargeableSites,
    perSite: charge.chargePerSitePence / PENCE_PER_POUND,
    total: charge.totalPence / PENCE_PER_POUND
  }
}

// RA-717 (Figma "Request"): the accreditation each new ORS is charged against.
function accreditationFor(application, t) {
  return application
    ? {
        year: application.year,
        material: materialDisplayName(application, t).toLowerCase(),
        number: application.accreditationNumber
      }
    : null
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
    accreditation: accreditationFor(context.application, t),
    errors: errors ?? []
  })
}

// RA-495: the backend's submit refusals for a site's BES files, by its
// ValidationProblem key suffix, as the requests page's query parameter (also
// the summary page's reason). The message is the BES upload page's own, as in
// the accreditation application journey.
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

function besRefusalErrors(t, request, loaded) {
  const { context, currentLocale, draft } = loaded
  const sites = draft?.sites ?? []
  return BES_SUBMIT_REFUSALS.flatMap((refusal) => {
    const ids = new Set(
      String(request.query?.[refusal.reason] ?? '').split(',')
    )
    return sites
      .filter((site) => ids.has(String(site.siteId)))
      .map((site) => ({
        href: `${itemUrl(site, context, request, currentLocale)}?reason=${refusal.reason}`,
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
      besRefusalErrors(loaded.t, request, loaded)
    )
  }
}

// RA-935: an update that changes nothing is not missing information, so it
// says so, linking to the ORS's page where it is changed rather than to its
// check your answers.
function noChangesError(t, site, context, request, currentLocale) {
  return {
    href: isRegisteredOrsUpdate(site)
      ? updateRegisteredOrsUrl(request.params, site.orsId, currentLocale)
      : itemUrl(site, context, request, currentLocale),
    testId: `error-request-${site.orsId}`,
    text: manageSitesText(t, 'requests.noChanges', {
      site: site.siteName,
      orsId: site.orsId
    })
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
      const errors = incomplete.map((site) =>
        onlyMissingChanges(site)
          ? noChangesError(t, site, context, request, currentLocale)
          : {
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
            }
      )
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
    return h.redirect(
      await afterSubmitUrl(request, context, submitted, currentLocale)
    )
  }
}

// Where the operator goes once the request is submitted.
async function afterSubmitUrl(request, context, submitted, currentLocale) {
  // RA-682 AC05: a request with nothing charged has nothing to pay.
  if (submitted && !isCharged(submitted)) {
    return changeApplicationSubmittedUrl(
      request.params,
      currentLocale,
      submitted.requestId
    )
  }
  return paymentPageFor(
    request,
    context,
    submitted?.requestId ??
      (await newestChargedRequestId(context, request.logger)),
    currentLocale
  )
}

// With no request in the submit's reply, the newest charged one, if any,
// rather than the operator missing it.
async function newestChargedRequestId(context, logger) {
  try {
    const view = await accreditationChangesService.getRegistrationView(
      ...registrationKey(context)
    )
    return submittedRequest(view, null, isCharged)?.requestId ?? null
  } catch (err) {
    logStructuredError(
      logger,
      err,
      { registrationId: context.registrationId },
      'Error reading the submitted change application'
    )
    return null
  }
}

// RA-718: the submitted page, to choose how to pay. RA-900: also when the
// regulator takes no card payments, so the operator still sees the submitted
// panel; that page then offers bank transfer only. RA-659: on the manage path,
// under the submitted change request.
function paymentPageFor(request, context, requestId, currentLocale) {
  if (!context.application?.applicationId || !requestId) {
    return sitesUrl(request, currentLocale)
  }
  return submittedApplicationPayUrl(request.params, requestId, currentLocale)
}

// RA-600: this old manage path address goes to Pay by bank transfer, under
// the request named, otherwise the newest charged one (RA-659). Nothing charged:
// the manage page (RA-497).
export const paymentGetController = {
  async handler(request, h) {
    const loaded = await loadChangeApplication(request, h)
    if (loaded.response) {
      return loaded.response
    }
    const { currentLocale, context, view } = loaded
    const submitted = submittedRequest(view, request.query?.request, isCharged)
    if (!context.application?.applicationId || !submitted) {
      return h.redirect(manageUrl(request.params, currentLocale))
    }
    return h.redirect(
      submittedApplicationBankTransferUrl(
        request.params,
        submitted.requestId,
        currentLocale
      )
    )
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
    const { t, currentLocale, view } = loaded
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
      homeUrl: manageUrl(request.params, currentLocale)
    })
  }
}
