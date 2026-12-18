import { accreditationApiService } from './accreditationApiService.js'
import { logStructuredError } from './logging/log-structured-error.js'
import { statusCodes } from '../constants/status-codes.js'

export function besEvidenceRequired(site) {
  return !site.isEu && !site.isOecd && !site.conditionsOfExport
}

// Mirrors the backend's rule for completing the BES evidence section: every
// site that needs evidence has at least one file and all its files are Clean.
export function besEvidenceComplete(site) {
  if (!besEvidenceRequired(site)) {
    return true
  }
  const uploads = site.besEvidence?.besEvidenceUploads ?? []
  return uploads.length > 0 && uploads.every((u) => u.scanStatus === 'Clean')
}

export function isRejectedUpload(upload) {
  return upload.scanStatus === 'Infected'
}

// Outside a query the evidence is managed from each site's check-your-answers,
// so the evidence list is only used while a query is open.
export function evidenceListUrl(applicationId, queried) {
  return queried
    ? `/accreditation/upload-evidence-for-overseas-site/${applicationId}`
    : `/accreditation/select-overseas-sites/${applicationId}`
}

export function evidenceStatus(site, t) {
  if (site.isEu) {
    return {
      text: t('pages.uploadEvidenceList.notRequiredEu'),
      tagClass: 'govuk-tag--blue'
    }
  }
  if (site.isOecd) {
    return {
      text: t('pages.uploadEvidenceList.notRequiredOecd'),
      tagClass: 'govuk-tag--blue'
    }
  }
  if ((site.besEvidence?.besEvidenceUploads?.length ?? 0) > 0) {
    return {
      text: t('pages.uploadEvidenceList.evidenceUploaded'),
      tagClass: 'govuk-tag--green'
    }
  }
  return {
    text: t('pages.uploadEvidenceList.evidenceNotUploaded'),
    tagClass: 'govuk-tag--grey'
  }
}

export function formatDate(isoString) {
  if (!isoString) {
    return ''
  }
  return new Date(isoString).toLocaleDateString('en-GB')
}

/**
 * Removes one BES evidence file from a site. A site is never left without a
 * file (RA-570), so the only file, or one that isn't on the site, is refused.
 * @returns {Promise<'deleted'|'refused'|'conflict'|'failed'>} conflict means the
 *   application locked between loading it and this write
 */
export async function removeBesEvidenceFile({
  logger,
  organisationId,
  applicationId,
  siteId,
  uploads,
  fileId
}) {
  if (!uploads.some((u) => u.fileId === fileId) || uploads.length <= 1) {
    return 'refused'
  }
  try {
    await accreditationApiService.deleteBesEvidenceFile(
      organisationId,
      applicationId,
      siteId,
      fileId
    )
  } catch (err) {
    logStructuredError(
      logger,
      err,
      { fileId, applicationId },
      `Error deleting BES evidence file ${fileId} for application ${applicationId}`
    )
    return err.status === statusCodes.conflict ? 'conflict' : 'failed'
  }
  return 'deleted'
}
