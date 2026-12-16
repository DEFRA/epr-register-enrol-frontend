import Boom from '@hapi/boom'

import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { ITEM_STATUSES } from '../../common/constants/changeRequests.js'
import {
  buildPaymentReference,
  resolveNation
} from '../../common/helpers/paymentDetails.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { uploadRejectionErrorFromQuery } from '../upload-bes-evidence/controller.js'
import {
  changeApplicationDeclarationUrl,
  changeApplicationSubmittedUrl,
  changeApplicationUrl,
  submittedApplicationBankTransferUrl,
  submittedApplicationPaymentReturnUrl,
  submittedApplicationPaymentSummaryUrl,
  submittedApplicationPayUrl,
  submittedApplicationUrl
} from '../../manage/helpers/manage-urls.js'
import {
  buildMissingFieldErrors,
  manageSitesText,
  buildSummaryRows,
  findRequestSite,
  findSite
} from './view-model.js'
import { buildInterimRows } from './update/view-model.js'
import {
  addInterimUrls,
  addToAccreditationUrl,
  CANCEL_ADD_FROM_CHANGE_APPLICATION,
  cancelAddToAccreditationUrl,
  changeApplicationUrlFor,
  manageParams,
  manageSitesUrl,
  manageUrlFor
} from './urls.js'
import { organisationIdFrom, organisationNumberFrom } from './session.js'
import { FLASH_ORS_PROBLEM } from '../../manage/overseas-sites/controller.js'

const VIEWS = {
  summary: 'accreditation/manage-overseas-sites/add-to-accreditation'
}

// 404 (no such application, site or draft) and 409 (not a granted exporter
// accreditation, a site that cannot be added, or a draft already sent or
// submitted) mean the same thing to these pages: there is nothing to show or
// do.
export const NOTHING_TO_DO = new Set([
  statusCodes.notFound,
  statusCodes.conflict
])

/**
 * The backend's view of the granted accreditation. 404 (no such
 * application) and 409 (not Approved) both mean this journey does not exist
 * for the application, as does a view with no sites: RA-697's view of a
 * granted reprocessor, which has no overseas sites to add.
 */
export async function loadView(request) {
  return {
    ...(await loadViewFor(
      organisationIdFrom(request),
      request.params.applicationId
    )),
    organisationNumber: organisationNumberFrom(request)
  }
}

/** loadView for the given ReEx organisation id and accreditation. */
export async function loadViewFor(organisationId, applicationId) {
  const view = await fetchViewFor(organisationId, applicationId)
  if (!view.sites?.length) {
    throw Boom.notFound()
  }
  return view
}

/**
 * RA-497: the backend's view of the granted accreditation, with or without
 * sites: a reprocessor's tonnage band upgrade is paid for on it.
 */
export async function fetchViewFor(organisationId, applicationId) {
  try {
    return await accreditationChangesService.getView(
      organisationId,
      applicationId
    )
  } catch (err) {
    if (NOTHING_TO_DO.has(err.status)) {
      throw Boom.notFound()
    }
    throw err
  }
}

/**
 * Back to RA-425's Manage overseas reprocessing sites page, for the
 * accreditation in `view` (loaded when the caller has not already).
 */
export async function redirectToManageSites(request, h, view) {
  const { currentLocale } = getLocaleAndTranslator(request)
  return h.redirect(
    manageSitesUrl(view ?? (await loadView(request)), currentLocale)
  )
}

/**
 * The registered site being added, with its draft entry. Null (the caller
 * redirects to Manage ORS) when the site is not in the in-progress request -
 * including when it is in a submitted one, which the operator may not
 * change again until the regulator decides (AC09).
 */
export function resolveDraftSite(view, siteId) {
  const entry = findSite(view, siteId)
  const requestSite = findRequestSite(view, siteId)
  if (
    !entry ||
    !requestSite ||
    entry.pendingRequestStatus === ITEM_STATUSES.submitted
  ) {
    return null
  }
  return { entry, requestSite }
}

// "Add to accreditation" (f03): a crumb-protected POST, because it creates
// or changes the draft request.
export const addSiteToRequestController = {
  async handler(request, h) {
    const { applicationId, siteId } = request.params
    try {
      await accreditationChangesService.addSite(
        organisationIdFrom(request),
        applicationId,
        siteId
      )
    } catch (err) {
      // 404 unknown site, 409 already accredited or in a submitted request
      // (AC09), or the draft's sites are fixed by an earlier send to the
      // regulator: nothing to add, so back to the list that offered it, with
      // the reason (RA-902) rather than silently.
      if (NOTHING_TO_DO.has(err.status)) {
        const { t } = getLocaleAndTranslator(request)
        request.logger.error(
          `Add to accreditation refused: status=${err.status} applicationId=${applicationId} siteId=${siteId}`
        )
        request.yar.flash(FLASH_ORS_PROBLEM, manageSitesText(t, 'addRefused'))
        return redirectToManageSites(request, h)
      }
      throw err
    }
    return h.redirect(addToAccreditationUrl(applicationId, siteId))
  }
}

export function renderSummary(
  h,
  { t, currentLocale },
  { view, applicationId, entry, requestSite, errors }
) {
  const siteName = entry.site.siteName
  const rows = buildSummaryRows({
    t,
    applicationId,
    entry,
    requestSite,
    materialType: view.materialType
  })
  const errorByRow = Object.fromEntries(
    (errors ?? []).map((error) => [error.row, error.text])
  )
  const urls = addInterimUrls(applicationId, entry.siteId)
  const heading = `${manageSitesText(t, 'summary.headingPrefix')} ${siteName} (${entry.orsId})`
  return h.view(VIEWS.summary, {
    pageTitle: heading,
    heading,
    backLink: manageSitesUrl(view, currentLocale),
    cancelUrl: cancelAddToAccreditationUrl(applicationId, entry.siteId),
    rows: rows.map((row) => ({ ...row, error: errorByRow[row.id] ?? null })),
    errors: errors ?? [],
    interimSites: buildInterimRows({
      t,
      update: { entry, item: requestSite, pending: false },
      urls
    }),
    addInterimSiteUrl: urls.new,
    showNoInterimSites: true
  })
}

// 3bb.49: the requests page links a site the backend refused at submit for
// its BES files here with the refusal as the reason, shown on the BES row
// with the upload page's message.
export const addToAccreditationGetController = {
  async handler(request, h) {
    const locale = getLocaleAndTranslator(request)
    const { applicationId, siteId } = request.params
    const view = await loadView(request)
    const draft = resolveDraftSite(view, siteId)
    if (!draft) {
      return redirectToManageSites(request, h, view)
    }
    const besError = uploadRejectionErrorFromQuery(request, locale.t)
    return renderSummary(h, locale, {
      view,
      applicationId,
      ...draft,
      errors: besError ? [{ row: 'bes-evidence', text: besError }] : []
    })
  }
}

// Continue (AC02): the backend says which fields are still missing; any
// left keeps the operator on the summary with each one identified.
export const addToAccreditationPostController = {
  async handler(request, h) {
    const locale = getLocaleAndTranslator(request)
    const { applicationId, siteId } = request.params
    const view = await loadView(request)
    const draft = resolveDraftSite(view, siteId)
    if (!draft) {
      return redirectToManageSites(request, h, view)
    }
    const errors = buildMissingFieldErrors(locale.t, draft.requestSite)
    if (errors.length > 0) {
      return renderSummary(h, locale, {
        view,
        applicationId,
        ...draft,
        errors
      }).code(statusCodes.badRequest)
    }
    return h.redirect(changeApplicationUrlFor(view, locale.currentLocale))
  }
}

// Removes one uploaded BES evidence file from the draft site, as the
// reaccreditation journey's evidence page does. A file that has already
// gone needs nothing more; any other failure stays on the summary with the
// same error that page shows.
export const removeBesEvidenceFileController = {
  async handler(request, h) {
    const locale = getLocaleAndTranslator(request)
    const { applicationId, siteId, fileId } = request.params
    const view = await loadView(request)
    const draft = resolveDraftSite(view, siteId)
    if (!draft) {
      return redirectToManageSites(request, h, view)
    }
    try {
      await accreditationChangesService.deleteBesEvidenceFile(
        organisationIdFrom(request),
        applicationId,
        draft.entry.siteId,
        fileId
      )
    } catch (err) {
      if (err.status !== statusCodes.notFound) {
        logStructuredError(
          request.logger,
          err,
          { applicationId, siteId, fileId },
          'Error deleting in-year BES evidence file'
        )
        const errors = [
          {
            row: 'bes-evidence',
            text: locale.t('pages.cyaEvidenceForSite.validation.deleteError')
          }
        ]
        return renderSummary(h, locale, {
          view,
          applicationId,
          ...draft,
          errors
        }).code(statusCodes.internalServerError)
      }
    }
    return h.redirect(addToAccreditationUrl(applicationId, siteId))
  }
}

// Cancel on the summary: the operator no longer wants this site added, so
// it leaves the draft (the backend deletes the draft with its last site).
export const cancelAddToAccreditationController = {
  async handler(request, h) {
    const { applicationId, siteId } = request.params
    try {
      await accreditationChangesService.removeSite(
        organisationIdFrom(request),
        applicationId,
        siteId
      )
    } catch (err) {
      // 404 already gone. 409: the request was sent to the regulator once,
      // so its sites are fixed until a resubmit succeeds.
      if (!NOTHING_TO_DO.has(err.status)) {
        throw err
      }
    }
    if (request.query?.from === CANCEL_ADD_FROM_CHANGE_APPLICATION) {
      const { currentLocale } = getLocaleAndTranslator(request)
      return h.redirect(
        changeApplicationUrlFor(await loadView(request), currentLocale)
      )
    }
    return redirectToManageSites(request, h)
  }
}

// RA-659: the change application, its declaration and the pages after it
// moved to the manage path. Links and bookmarks to the old pages still land
// there, with their query (BES refusals, the submitted request), and a form
// left open on an old page still posts there (307 keeps the method and body).
function redirectToManagePath(target) {
  return {
    async handler(request, h) {
      const { currentLocale } = getLocaleAndTranslator(request)
      const view = await loadView(request)
      const url = target(
        manageParams(view, view.organisationNumber),
        currentLocale
      )
      const query = new URLSearchParams(request.query).toString()
      const response = h.redirect(query ? `${url}?${query}` : url)
      return request.method === 'post'
        ? response.code(statusCodes.temporaryRedirect)
        : response
    }
  }
}

export const requestsRedirectController =
  redirectToManagePath(changeApplicationUrl)
export const declarationRedirectController = redirectToManagePath(
  changeApplicationDeclarationUrl
)
export const submittedRedirectController = redirectToManagePath(
  changeApplicationSubmittedUrl
)

// RA-659: RA-600's payment pages moved to the manage path too, keyed by
// the change request instead of ?request=: the one named, otherwise the
// newest charged one, as the old pages found it. The rest of the query (where
// the page was reached from, resuming) goes with it, and a form left open on
// the old pay page still posts there.
function redirectToRequestPath(target) {
  return {
    async handler(request, h) {
      const { currentLocale } = getLocaleAndTranslator(request)
      const view = await loadView(request)
      const submitted = submittedRequest(
        view,
        request.query?.request,
        isCharged
      )
      if (!submitted) {
        return h.redirect(manageUrlFor(view, currentLocale))
      }
      const url = target(
        manageParams(view, view.organisationNumber),
        submitted.requestId,
        currentLocale
      )
      const query = new URLSearchParams(request.query)
      query.delete('request')
      const response = h.redirect(query.size ? `${url}?${query}` : url)
      return request.method === 'post'
        ? response.code(statusCodes.temporaryRedirect)
        : response
    }
  }
}

export const payRedirectController = redirectToRequestPath(
  submittedApplicationPayUrl
)
export const bankTransferRedirectController = redirectToRequestPath(
  submittedApplicationBankTransferUrl
)
export const applicationRedirectController = redirectToRequestPath(
  submittedApplicationUrl
)
export const paymentSummaryRedirectController = redirectToRequestPath(
  submittedApplicationPaymentSummaryUrl
)

// GOV.UK Pay returns a card payment started before the move to the URL it was
// created with. The payment names its request, so the operator goes on to the
// manage path's return page, which asks the backend for the outcome.
export const paymentReturnRedirectController = {
  async handler(request, h) {
    const { currentLocale } = getLocaleAndTranslator(request)
    const { applicationId, token } = request.params
    let payment
    try {
      payment = await accreditationChangesService.getPayment(
        organisationIdFrom(request),
        applicationId,
        token
      )
    } catch (err) {
      if (err.status === statusCodes.notFound) {
        return h.redirect(manageUrlFor(await loadView(request), currentLocale))
      }
      throw err
    }
    const view = await loadView(request)
    return h.redirect(
      submittedApplicationPaymentReturnUrl(
        manageParams(view, view.organisationNumber),
        payment.requestId,
        token,
        currentLocale
      )
    )
  }
}

// RA-503: the bank payment reference the payment page shows. Sent with the
// submission, as the application declaration sends it, so the regulator sees
// the reference the operator was told to quote. Only an accreditation's
// changes are charged, so a registration-only operator has none.
export function paymentReferenceFor(application) {
  return application
    ? buildPaymentReference(
        resolveNation(application),
        application.organisationNumber,
        application.isExporter
      )
    : null
}

// RA-497: or by its total, as a tonnage band upgrade charges no sites.
export function isCharged(changeRequest) {
  const charge = changeRequest?.charge
  return (charge?.chargeableSites ?? 0) > 0 || (charge?.totalPence ?? 0) > 0
}

/**
 * The submitted request a page after the declaration shows: the one just
 * submitted when the redirect names it, otherwise the most recently created
 * one that `matches` (the page opened directly, or with Back). Null when there
 * is none.
 */
export function submittedRequest(view, requestId, matches) {
  return (
    view?.requests?.find(
      (changeRequest) =>
        changeRequest.status === ITEM_STATUSES.submitted &&
        (!requestId || changeRequest.requestId === requestId) &&
        matches(changeRequest)
    ) ?? null
  )
}
