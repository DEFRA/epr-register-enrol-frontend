import {
  besEvidenceComplete,
  besEvidenceRequired,
  evidenceStatus,
  formatDate,
  isRejectedUpload
} from '../../../common/helpers/besEvidence.js'
import { FROM_SITE_CYA } from '../../../common/helpers/besReturnToSiteCya.js'
import { uploadBesEvidenceUrl } from '../../../common/helpers/accreditationUrls.js'
import { answersFromSite } from '../../../common/helpers/overseasSiteCompleteness.js'
import {
  accessSectionStatus,
  resolveQueriedSectionAccess
} from '../../../common/helpers/queriedSectionAccess.js'

// Saving a site with a new country or conditions of export makes the backend
// clear its BES uploads, so evidence can't be changed until the site is saved.
export function hasPendingSiteChange(site, session) {
  const saved = answersFromSite(site)
  return ['country', 'conditionsOfExport'].some(
    (answer) => (session[answer] ?? null) !== (saved[answer] ?? null)
  )
}

// A site whose only files were rejected still needs evidence, so it isn't shown
// as uploaded.
function siteStatus(t, site, uploads) {
  if (
    uploads.length > 0 &&
    besEvidenceRequired(site) &&
    !besEvidenceComplete(site)
  ) {
    return {
      text: t('pages.uploadEvidenceList.evidenceNotUploaded'),
      tagClass: 'govuk-tag--grey'
    }
  }
  return evidenceStatus(site, t)
}

/**
 * The BES evidence shown on a saved site's check-your-answers page. Null when
 * the section isn't shown.
 */
export function buildSiteBesEvidence(
  t,
  application,
  site,
  applicationId,
  session
) {
  if (!site) {
    return null
  }
  const { blocked, readOnly } = resolveQueriedSectionAccess(
    application,
    accessSectionStatus(application, 'besEvidence')
  )
  if (blocked) {
    return null
  }
  const pendingSiteChange = hasPendingSiteChange(site, session)
  const uploads = site.besEvidence?.besEvidenceUploads ?? []
  const uploadUrl = uploadBesEvidenceUrl(applicationId, site.siteId)
  const from = `?from=${FROM_SITE_CYA}`
  return {
    heading: t('pages.addOverseasSite.cya.bes.heading'),
    status: siteStatus(t, site, uploads),
    files: uploads.map((u) => ({
      fileId: u.fileId,
      filename: u.filename ?? '',
      startDate: formatDate(u.besEvidenceValidFromDate),
      endDate: formatDate(u.besEvidenceExpiryDate),
      rejected: isRejectedUpload(u),
      amendUrl: `${uploadUrl}/amend/${u.fileId}${from}`
    })),
    uploadUrl: `${uploadUrl}${from}`,
    canChange: !readOnly && !pendingSiteChange,
    replaceFirstHint:
      uploads.length === 1
        ? t('pages.addOverseasSite.cya.bes.replaceFirstHint')
        : null,
    notice: pendingSiteChange
      ? t('pages.addOverseasSite.cya.bes.saveSiteFirst')
      : null,
    labels: {
      startDate: t('pages.cyaEvidenceForSite.startDate'),
      endDate: t('pages.cyaEvidenceForSite.endDate'),
      noFiles: t('pages.cyaEvidenceForSite.noFiles'),
      amend: t('pages.cyaEvidenceForSite.amend'),
      remove: t('pages.addOverseasSite.cya.bes.removeButton'),
      upload: t('pages.addOverseasSite.cya.bes.uploadLink'),
      rejected: t('pages.addOverseasSite.cya.bes.rejectedTag')
    }
  }
}
