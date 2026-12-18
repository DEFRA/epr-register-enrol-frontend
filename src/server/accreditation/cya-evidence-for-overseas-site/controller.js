import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { ACCREDITATION_SESSION_KEYS } from '../../common/constants/accreditationSessionKeys.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import {
  evidenceListUrl,
  formatDate,
  removeBesEvidenceFile
} from '../../common/helpers/besEvidence.js'
import {
  returnsToSiteCya,
  siteCyaUrl
} from '../../common/helpers/besReturnToSiteCya.js'
import {
  queryTaskListUrl,
  uploadBesEvidenceUrl
} from '../../common/helpers/accreditationUrls.js'
import {
  resolveQueriedSectionAccess,
  guardSectionWrite,
  accessSectionStatus
} from '../../common/helpers/queriedSectionAccess.js'
import { fetchApplicationOrRenderError } from '../../common/helpers/fetchApplicationOrRenderError.js'

function renderPage(h, viewData) {
  return h.view('accreditation/cya-evidence-for-overseas-site/index', viewData)
}

// RA-570: amendLink points at upload-bes-evidence's amend route, which
// reuses that controller's existing date validation for editing a single
// file's dates.
function amendUrl(applicationId, siteId, fileId) {
  return `${uploadBesEvidenceUrl(applicationId, siteId)}/amend/${fileId}`
}

function mapUploads(uploads, applicationId, siteId) {
  return (uploads ?? []).map((u) => ({
    fileId: u.fileId ?? '',
    filename: u.filename ?? '',
    startDate: formatDate(u.besEvidenceValidFromDate),
    endDate: formatDate(u.besEvidenceExpiryDate),
    amendLink: amendUrl(applicationId, siteId, u.fileId ?? '')
  }))
}

function buildViewData(
  t,
  applicationId,
  siteId,
  siteName,
  uploads,
  error,
  { readOnly = false, isQueriedApplication = false } = {}
) {
  return {
    pageTitle: t('pages.cyaEvidenceForSite.title'),
    heading: `${t('pages.cyaEvidenceForSite.heading')} ${siteName}`,
    // RA-588: this screen is reached by "Amend evidence" from the evidence
    // list (and from upload-more-evidence answering "no"), so back belongs
    // on that list - the same page the POST below redirects to. In a query
    // that is the evidence list; otherwise it is the site list. It used to
    // point at upload-more-evidence, a screen an amending operator never
    // saw, whose own back link then dropped them on the raw upload form.
    backLink: evidenceListUrl(applicationId, isQueriedApplication),
    uploads,
    siteName,
    error,
    readOnly,
    isQueriedApplication,
    // RA-570: lets the operator add a further file from the review screen
    // itself, rather than only being able to amend/delete what's already
    // there - the raw upload form already supports uploading onto a site
    // that has existing evidence.
    addFileUrl: uploadBesEvidenceUrl(applicationId, siteId)
  }
}

export const cyaEvidenceForSiteGetController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const organisationId = request.yar.get(
      ACCREDITATION_SESSION_KEYS.organisationId
    )
    const { applicationId, siteId } = request.params
    const siteIdInt = parseInt(siteId, 10)

    const { application, errorResponse } = await fetchApplicationOrRenderError({
      request,
      organisationId,
      applicationId,
      renderErrorResponse: () =>
        renderPage(
          h,
          buildViewData(
            t,
            applicationId,
            siteId,
            '',
            [],
            t('pages.cyaEvidenceForSite.loadError')
          )
        ).code(500)
    })
    if (errorResponse) {
      return errorResponse
    }

    const { blocked, readOnly } = resolveQueriedSectionAccess(
      application,
      accessSectionStatus(application, 'besEvidence')
    )
    if (blocked) {
      return h.redirect(queryTaskListUrl(applicationId))
    }

    const site = application.overseasSites?.sites?.find(
      (s) => s.siteId === siteIdInt
    )
    const siteName = site?.siteName ?? ''
    const uploads = mapUploads(
      site?.besEvidence?.besEvidenceUploads,
      applicationId,
      siteId
    )

    return renderPage(
      h,
      buildViewData(t, applicationId, siteId, siteName, uploads, null, {
        readOnly,
        isQueriedApplication: application.applicationStatus === 'Queried'
      })
    )
  }
}

// RA-570: deleting a BES evidence file is only safe while at least one other
// file remains for the site — a site can never be left with zero evidence
// files. Mirrors the "must have at least one file" style of validation used
// elsewhere (e.g. sampling-plan-upload's noCleanFile check), just applied
// before the delete happens rather than before "complete".
async function deleteEvidenceFile({
  h,
  request,
  t,
  organisationId,
  applicationId,
  siteId,
  siteName,
  uploads,
  fileId
}) {
  const outcome = await removeBesEvidenceFile({
    logger: request.server.logger,
    organisationId,
    applicationId,
    siteId,
    uploads,
    fileId
  })
  if (outcome !== 'deleted') {
    const refused = outcome === 'refused'
    return renderPage(
      h,
      buildViewData(
        t,
        applicationId,
        siteId,
        siteName,
        uploads,
        t(
          refused
            ? 'pages.cyaEvidenceForSite.validation.cannotDeleteLastFile'
            : 'pages.cyaEvidenceForSite.validation.deleteError'
        )
      )
    ).code(refused ? statusCodes.badRequest : statusCodes.internalServerError)
  }

  return h.redirect(request.path)
}

export const cyaEvidenceForSitePostController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const organisationId = request.yar.get(
      ACCREDITATION_SESSION_KEYS.organisationId
    )
    const { applicationId, siteId } = request.params
    const siteIdInt = Number.parseInt(siteId, 10)
    const { action = 'confirm', fileId } = request.payload ?? {}

    const { application, errorResponse } = await fetchApplicationOrRenderError({
      request,
      organisationId,
      applicationId,
      renderErrorResponse: () =>
        renderPage(
          h,
          buildViewData(
            t,
            applicationId,
            siteId,
            '',
            [],
            t('pages.cyaEvidenceForSite.loadError')
          )
        ).code(statusCodes.internalServerError)
    })
    if (errorResponse) {
      return errorResponse
    }

    const guardRedirect = guardSectionWrite({
      h,
      application,
      sectionStatus: accessSectionStatus(application, 'besEvidence'),
      applicationId,
      ownPageUrl: request.path
    })
    if (guardRedirect) {
      return guardRedirect
    }

    const site = application.overseasSites?.sites?.find(
      (s) => s.siteId === siteIdInt
    )
    const siteName = site?.siteName ?? ''
    const uploads = mapUploads(
      site?.besEvidence?.besEvidenceUploads,
      applicationId,
      siteId
    )

    if (action === 'deleteFile') {
      return deleteEvidenceFile({
        h,
        request,
        t,
        organisationId,
        applicationId,
        siteId,
        siteName,
        uploads,
        fileId
      })
    }

    return h.redirect(
      returnsToSiteCya(request, applicationId, siteId)
        ? siteCyaUrl(applicationId)
        : evidenceListUrl(
            applicationId,
            application.applicationStatus === 'Queried'
          )
    )
  }
}
