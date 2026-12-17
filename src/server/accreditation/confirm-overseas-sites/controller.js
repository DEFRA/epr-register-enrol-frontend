import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { accreditationApiService } from '../../common/helpers/accreditationApiService.js'
import { ACCREDITATION_SESSION_KEYS } from '../../common/constants/accreditationSessionKeys.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { queryTaskListUrl } from '../../common/helpers/accreditationUrls.js'
import { isCombinedOrsBesQuery } from '../../common/helpers/regulatorQuery.js'
import {
  resolveQueriedSectionAccess,
  guardSectionWrite,
  accessSectionStatus
} from '../../common/helpers/queriedSectionAccess.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { fetchApplicationOrRenderError } from '../../common/helpers/fetchApplicationOrRenderError.js'
import { activeInterimSites } from '../../common/helpers/interimSites.js'
import {
  redirectIfBesEvidenceMissing,
  redirectIfSitesIncomplete
} from '../../common/helpers/incompleteSitesGate.js'

function taskListUrl(applicationId) {
  return `/accreditation/task-list/${applicationId}`
}

function selectOverseasSitesUrl(applicationId) {
  return `/accreditation/select-overseas-sites/${applicationId}`
}

// RA-630: list every active interim site, as select-overseas-sites does, rather
// than reading the singular `interimSite` mirror, which holds just one.
function decorateSite(site) {
  return { ...site, interimSites: activeInterimSites(site) }
}

function selectedSites(application) {
  return (application.overseasSites?.sites ?? [])
    .filter((s) => s.selected !== false)
    .map(decorateSite)
}

function renderPage(h, viewData) {
  return h.view('accreditation/confirm-overseas-sites/index', viewData)
}

function buildViewData(
  t,
  applicationId,
  sites,
  error,
  readOnly = false,
  isQueriedApplication = false
) {
  return {
    pageTitle: t('pages.confirmOverseasSites.title'),
    heading: t('pages.confirmOverseasSites.heading'),
    sites,
    backLink: selectOverseasSitesUrl(applicationId),
    error,
    readOnly,
    isQueriedApplication
  }
}

// Shared by both controllers below (SonarCloud duplication): the fetch-failure page is
// identical whether the request was a GET or a POST.
function renderFetchErrorPage(h, t, applicationId) {
  return renderPage(
    h,
    buildViewData(
      t,
      applicationId,
      [],
      t('pages.confirmOverseasSites.loadError')
    )
  ).code(500)
}

export const confirmOverseasSitesGetController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const organisationId = request.yar.get(
      ACCREDITATION_SESSION_KEYS.organisationId
    )
    const { applicationId } = request.params

    const { application, errorResponse } = await fetchApplicationOrRenderError({
      request,
      organisationId,
      applicationId,
      renderErrorResponse: () => renderFetchErrorPage(h, t, applicationId)
    })
    if (errorResponse) {
      return errorResponse
    }

    const { blocked, readOnly } = resolveQueriedSectionAccess(
      application,
      accessSectionStatus(application, 'overseasSites')
    )
    if (blocked) {
      return h.redirect(queryTaskListUrl(applicationId))
    }

    const sites = selectedSites(application)

    return renderPage(
      h,
      buildViewData(
        t,
        applicationId,
        sites,
        null,
        readOnly,
        application.applicationStatus === 'Queried'
      )
    )
  }
}

// The sites section is always completed; the BES evidence section only when
// it is part of the same task (outside a query).
async function completeSections(organisationId, applicationId, completesBes) {
  await accreditationApiService.patchOverseasSites(
    organisationId,
    applicationId,
    { sectionStatus: 'Completed' }
  )
  if (completesBes) {
    await accreditationApiService.patchBesEvidenceSection(
      organisationId,
      applicationId,
      { sectionStatus: 'Completed' }
    )
  }
}

function saveFailedResponse({ request, h, t, err, applicationId, sites }) {
  logStructuredError(
    request.server.logger,
    err,
    { applicationId },
    `Error confirming overseas sites ${applicationId}`
  )
  // RA-481: a 409 means the application locked between the guard check
  // and this write landing — send the operator back to this page so it
  // re-fetches and renders read-only.
  if (err.status === statusCodes.conflict) {
    return h.redirect(request.path)
  }
  return renderPage(
    h,
    buildViewData(
      t,
      applicationId,
      sites,
      t('pages.confirmOverseasSites.saveError')
    )
  ).code(500)
}

export const confirmOverseasSitesPostController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const organisationId = request.yar.get(
      ACCREDITATION_SESSION_KEYS.organisationId
    )
    const { applicationId } = request.params

    const { application, errorResponse } = await fetchApplicationOrRenderError({
      request,
      organisationId,
      applicationId,
      renderErrorResponse: () => renderFetchErrorPage(h, t, applicationId)
    })
    if (errorResponse) {
      return errorResponse
    }

    const guardRedirect = guardSectionWrite({
      h,
      application,
      sectionStatus: accessSectionStatus(application, 'overseasSites'),
      applicationId,
      ownPageUrl: request.path
    })
    if (guardRedirect) {
      return guardRedirect
    }

    const incompleteRedirect = redirectIfSitesIncomplete({
      request,
      h,
      t,
      application,
      applicationId,
      check: 'confirm-sites'
    })
    if (incompleteRedirect) {
      return incompleteRedirect
    }

    const sites = selectedSites(application)

    // Outside a query the BES evidence is part of this task and is completed
    // with it; in a query it has its own step afterwards.
    const completesBes = application.applicationStatus !== 'Queried'
    if (completesBes) {
      const missingRedirect = redirectIfBesEvidenceMissing({
        request,
        h,
        application,
        applicationId,
        sites
      })
      if (missingRedirect) {
        return missingRedirect
      }
    }

    try {
      await completeSections(organisationId, applicationId, completesBes)
    } catch (err) {
      return saveFailedResponse({ request, h, t, err, applicationId, sites })
    }

    // RA-698: queried with the BES evidence, the sites are one task with it,
    // so the BES upload is the next step.
    if (isCombinedOrsBesQuery(application)) {
      return h.redirect(
        `/accreditation/upload-evidence-for-overseas-site/${applicationId}`
      )
    }
    return h.redirect(taskListUrl(applicationId))
  }
}
