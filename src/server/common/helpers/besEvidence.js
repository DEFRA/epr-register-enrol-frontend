import { accreditationApiService } from './accreditationApiService.js'
import { logStructuredError } from './logging/log-structured-error.js'
import { statusCodes } from '../constants/status-codes.js'

export function besEvidenceRequired(site) {
  return !site.isEu && !site.isOecd && !site.conditionsOfExport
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
