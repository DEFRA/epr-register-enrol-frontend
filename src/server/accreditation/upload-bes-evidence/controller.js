import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { accreditationApiService } from '../../common/helpers/accreditationApiService.js'
import { config } from '../../../config/config.js'
import { initUpload } from '../../common/helpers/upload/init-upload.js'
import { proxyUploadToCdp } from '../../common/helpers/upload/proxy-upload-to-cdp.js'
import { ACCREDITATION_SESSION_KEYS } from '../../common/constants/accreditationSessionKeys.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import {
  clearReturnToSiteCya,
  setReturnToSiteCya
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
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { fetchApplicationOrRenderError } from '../../common/helpers/fetchApplicationOrRenderError.js'
import { evidenceListUrl } from '../../common/helpers/besEvidence.js'
import { isDuplicateFilename } from '../../common/helpers/duplicateFilename.js'
import {
  UPLOAD_REJECTION_REASONS,
  uploadRejectionReason
} from '../../common/helpers/uploadRejection.js'

export const BES_EVIDENCE_UPLOAD_SESSION_KEY = 'besEvidenceUpload'

export const ALLOWED_EXTENSIONS = [
  'pdf',
  'doc',
  'docx',
  'xls',
  'csv',
  'png',
  'tif',
  'jpg',
  'msg'
]

export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'text/csv',
  'image/png',
  'image/tiff',
  'image/jpeg',
  'application/vnd.ms-outlook'
]

export const MAX_FILE_BYTES = 20 * 1024 * 1024

// RA-605: per overseas site; infected files don't count, matching the
// backend's AddBesEvidenceFile check.
export const MAX_FILES = 10
// RA-492: shared with the in-year add-ORS journey's BES step, which applies
// the same cap to a change request's site.
export function hasMaxBesEvidenceFiles(uploads) {
  return (
    (uploads ?? []).filter((f) => f.scanStatus !== 'Infected').length >=
    MAX_FILES
  )
}

const REJECTION_MESSAGE_KEYS = {
  [UPLOAD_REJECTION_REASONS.maxFiles]:
    'pages.uploadBesEvidence.validation.maxFiles',
  [UPLOAD_REJECTION_REASONS.duplicateFilename]:
    'pages.uploadBesEvidence.validation.duplicateFilename'
}

// Shared with the in-year add-ORS journey's BES status step (3bb.48).
export function uploadRejectionQuery(err) {
  const reason = uploadRejectionReason(err)
  return reason ? `reason=${reason}` : null
}

export function uploadRejectionErrorFromQuery(request, t) {
  const key = Object.hasOwn(REJECTION_MESSAGE_KEYS, request.query?.reason)
    ? REJECTION_MESSAGE_KEYS[request.query.reason]
    : undefined
  return key ? t(key) : undefined
}

export const FETCH_ERROR_KEY = 'pages.uploadBesEvidence.validation.fetchError'

export function validateFileExtension(filename) {
  if (!filename) {
    return false
  }
  const ext = filename.split('.').pop()?.toLowerCase()
  return ALLOWED_EXTENSIONS.includes(ext ?? '')
}

export function parseDate(day, month, year) {
  const d = Number.parseInt(day, 10)
  const m = Number.parseInt(month, 10)
  const y = Number.parseInt(year, 10)
  if (Number.isNaN(d) || Number.isNaN(m) || Number.isNaN(y)) {
    return null
  }
  const date = new Date(y, m - 1, d)
  if (date.getMonth() !== m - 1 || date.getDate() !== d) {
    return null
  }
  return date
}

export function isDateBlank(day, month, year) {
  return (
    !(day ?? '').toString().trim() &&
    !(month ?? '').toString().trim() &&
    !(year ?? '').toString().trim()
  )
}

// Extracted from uploadBesEvidencePostController (SonarCloud cognitive
// complexity): the optional "valid to" date was parsed and validated in a
// block nested inside an `if (!validToBlank)`, which is exactly the kind of
// nesting cognitive complexity penalises hardest. Flattened into its own
// function so the handler gets back a plain { validTo, error } result.
export function resolveBesEvidenceValidTo(payload, validFrom, t) {
  const validToBlank = isDateBlank(
    payload.validToDay,
    payload.validToMonth,
    payload.validToYear
  )
  if (validToBlank) {
    return { validTo: null, error: null }
  }

  const validTo = parseDate(
    payload.validToDay,
    payload.validToMonth,
    payload.validToYear
  )
  if (!validTo) {
    return {
      validTo: null,
      error: t('pages.uploadBesEvidence.validation.invalidDate')
    }
  }
  if (validTo <= validFrom) {
    return {
      validTo: null,
      error: t('pages.uploadBesEvidence.validation.validToBeforeFrom')
    }
  }

  return { validTo, error: null }
}

export function taskListUrl(applicationId) {
  return `/accreditation/task-list/${applicationId}`
}

function uploadMoreUrl(applicationId, siteId) {
  return `/accreditation/upload-more-evidence/${applicationId}/${siteId}`
}

export function cyaEvidenceUrl(applicationId, siteId) {
  return `/accreditation/cya-evidence-for-overseas-site/${applicationId}/${siteId}`
}

function renderPage(h, viewData) {
  return h.view('accreditation/upload-bes-evidence/index', viewData)
}

// RA-571: sequential early returns rather than three separate inline
// if-blocks each rendering the page — the duplicate-filename rule
// (AC01-AC04) is a fourth check on the same file, and one function keeps
// the handler itself a plain sequence of guards.
export function validateBesEvidenceFile(
  t,
  { filename, fileSize, files, isDuplicate }
) {
  if (hasMaxBesEvidenceFiles(files)) {
    return t('pages.uploadBesEvidence.validation.maxFiles')
  }
  if (!filename) {
    return t('pages.uploadBesEvidence.validation.noFile')
  }
  if (!validateFileExtension(filename)) {
    return t('pages.uploadBesEvidence.validation.invalidType')
  }
  if (fileSize > MAX_FILE_BYTES) {
    return t('pages.uploadBesEvidence.validation.fileTooLarge')
  }
  if (isDuplicate(filename)) {
    return t('pages.uploadBesEvidence.validation.duplicateFilename')
  }
  return null
}

export function buildViewData(
  t,
  applicationId,
  siteName,
  payload,
  errors,
  { readOnly = false, isQueriedApplication = false } = {}
) {
  return {
    pageTitle: t('pages.uploadBesEvidence.title'),
    heading: `${t('pages.uploadBesEvidence.heading')} ${siteName}`,
    backLink: evidenceListUrl(applicationId, isQueriedApplication),
    taskListLink: taskListUrl(applicationId),
    siteName,
    validFromDay: payload?.validFromDay ?? '',
    validFromMonth: payload?.validFromMonth ?? '',
    validFromYear: payload?.validFromYear ?? '',
    validToDay: payload?.validToDay ?? '',
    validToMonth: payload?.validToMonth ?? '',
    validToYear: payload?.validToYear ?? '',
    readOnly,
    isQueriedApplication,
    ...errors
  }
}

export const uploadBesEvidenceGetController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const organisationId = request.yar.get(
      ACCREDITATION_SESSION_KEYS.organisationId
    )
    const { applicationId, siteId } = request.params
    const siteIdInt = Number.parseInt(siteId, 10)
    setReturnToSiteCya(request, applicationId, siteId)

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
            '',
            {},
            {
              error: t(FETCH_ERROR_KEY)
            }
          )
        ).code(statusCodes.internalServerError)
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
    const fileError = uploadRejectionErrorFromQuery(request, t)

    return renderPage(
      h,
      buildViewData(
        t,
        applicationId,
        siteName,
        {},
        { fileError },
        {
          readOnly,
          isQueriedApplication: application.applicationStatus === 'Queried'
        }
      )
    )
  }
}

export const uploadBesEvidencePostController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const organisationId = request.yar.get(
      ACCREDITATION_SESSION_KEYS.organisationId
    )
    const { applicationId, siteId } = request.params
    const siteIdInt = Number.parseInt(siteId, 10)
    const payload = request.payload ?? {}

    const { application, errorResponse } = await fetchApplicationOrRenderError({
      request,
      organisationId,
      applicationId,
      renderErrorResponse: () =>
        renderPage(
          h,
          buildViewData(t, applicationId, '', payload, {
            error: t(FETCH_ERROR_KEY)
          })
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
    const viewOpts = {
      isQueriedApplication: application.applicationStatus === 'Queried'
    }

    if (payload.action === 'saveAndComeLater') {
      clearReturnToSiteCya(request)
      return h.redirect(taskListUrl(applicationId))
    }

    // uploadFile action
    const uploadedFile = payload.file
    const filename = uploadedFile?.filename ?? ''
    const contentType =
      uploadedFile?.headers?.['content-type'] ?? 'application/octet-stream'
    const fileSize = uploadedFile?.payload?.length ?? 0

    const fileError = validateBesEvidenceFile(t, {
      filename,
      fileSize,
      files: site?.besEvidence?.besEvidenceUploads,
      isDuplicate: (name) => isDuplicateFilename(name, application)
    })
    if (fileError) {
      return renderPage(
        h,
        buildViewData(
          t,
          applicationId,
          siteName,
          payload,
          { fileError },
          viewOpts
        )
      ).code(400)
    }

    const validFrom = parseDate(
      payload.validFromDay,
      payload.validFromMonth,
      payload.validFromYear
    )
    if (!validFrom) {
      return renderPage(
        h,
        buildViewData(
          t,
          applicationId,
          siteName,
          payload,
          {
            validFromError: t(
              'pages.uploadBesEvidence.validation.validFromRequired'
            )
          },
          viewOpts
        )
      ).code(400)
    }

    const { validTo, error: validToError } = resolveBesEvidenceValidTo(
      payload,
      validFrom,
      t
    )
    if (validToError) {
      return renderPage(
        h,
        buildViewData(
          t,
          applicationId,
          siteName,
          payload,
          {
            validToError
          },
          viewOpts
        )
      ).code(400)
    }

    const besEvidenceValidFromDate = validFrom.toISOString()
    const besEvidenceExpiryDate = validTo ? validTo.toISOString() : null

    let uploadDetail
    try {
      uploadDetail = await initUpload({
        initiateUrl: `/api/v1/accreditation-applications/${organisationId}/${applicationId}/files/bes-evidence/initiate`,
        redirectUrl: `${config.get('auth.callbackBaseUrl')}${uploadBesEvidenceUrl(applicationId, siteId)}/status`,
        s3Path: `accreditation/bes-evidence/${applicationId}/${siteId}`,
        s3Bucket: config.get('fileUpload.s3Bucket'),
        metadata: { besEvidenceValidFromDate, besEvidenceExpiryDate },
        mimeTypes: ALLOWED_MIME_TYPES,
        maxFileSize: MAX_FILE_BYTES
      })
    } catch (err) {
      logStructuredError(
        request.server.logger,
        err,
        { siteId, applicationId },
        `Error initiating BES evidence upload for site ${siteId}, application ${applicationId}`
      )
      return renderPage(
        h,
        buildViewData(
          t,
          applicationId,
          siteName,
          payload,
          {
            fileError: t('pages.uploadBesEvidence.validation.uploadError')
          },
          viewOpts
        )
      ).code(500)
    }

    try {
      await proxyUploadToCdp({
        uploadUrl: uploadDetail.uploadUrl,
        payload: uploadedFile.payload,
        filename,
        contentType
      })
    } catch (err) {
      logStructuredError(
        request.server.logger,
        err,
        { siteId, applicationId },
        `Error proxying BES evidence file for site ${siteId}, application ${applicationId}`
      )
      return renderPage(
        h,
        buildViewData(
          t,
          applicationId,
          siteName,
          payload,
          {
            fileError: t('pages.uploadBesEvidence.validation.uploadError')
          },
          viewOpts
        )
      ).code(500)
    }

    request.yar.set(BES_EVIDENCE_UPLOAD_SESSION_KEY, {
      statusUrl: uploadDetail.statusUrl,
      fileUploadId: uploadDetail.fileUploadId,
      applicationId,
      siteId: siteIdInt,
      organisationId,
      besEvidenceValidFromDate,
      besEvidenceExpiryDate
    })

    return h.redirect(`${uploadBesEvidenceUrl(applicationId, siteId)}/status`)
  }
}

export const besEvidenceCdpStatusController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const { applicationId, siteId } = request.params
    const uploadStatus = request.pre.uploadStatus

    if (uploadStatus?.uploadStatus !== 'ready') {
      return h.view('accreditation/upload-bes-evidence/status', {
        pageTitle: t('pages.uploadBesEvidence.status.title'),
        heading: t('pages.uploadBesEvidence.status.heading'),
        processingStatus: uploadStatus?.processingStatus ?? 'preprocessing'
      })
    }

    const fileInput = uploadStatus.form?.file
    const session = request.yar.get(BES_EVIDENCE_UPLOAD_SESSION_KEY)
    request.yar.clear(BES_EVIDENCE_UPLOAD_SESSION_KEY)

    if (fileInput?.hasError) {
      return h.redirect(uploadBesEvidenceUrl(applicationId, siteId))
    }

    try {
      await accreditationApiService.addBesEvidenceFile(
        session?.organisationId,
        session?.applicationId ?? applicationId,
        session?.siteId ?? Number.parseInt(siteId, 10),
        {
          fileUploadId: session?.fileUploadId,
          besEvidenceValidFromDate: session?.besEvidenceValidFromDate,
          besEvidenceExpiryDate: session?.besEvidenceExpiryDate
        }
      )
    } catch (err) {
      logStructuredError(
        request.server.logger,
        err,
        { siteId, applicationId },
        `Error saving BES evidence file for site ${siteId}, application ${applicationId}`
      )
      const rejection = uploadRejectionQuery(err)
      if (rejection) {
        return h.redirect(
          `${uploadBesEvidenceUrl(applicationId, siteId)}?${rejection}`
        )
      }
    }

    return h.redirect(uploadMoreUrl(applicationId, siteId))
  }
}
