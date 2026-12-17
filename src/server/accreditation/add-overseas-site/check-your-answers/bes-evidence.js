import {
  evidenceStatus,
  formatDate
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

/**
 * The BES evidence shown on a saved site's check-your-answers page, only while
 * the application is queried. Null when the section isn't shown.
 */
export function buildSiteBesEvidence(
  t,
  application,
  site,
  applicationId,
  session
) {
  if (application?.applicationStatus !== 'Queried' || !site) {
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
  const uploadUrl = uploadBesEvidenceUrl(applicationId, site.siteId)
  const from = `?from=${FROM_SITE_CYA}`
  return {
    heading: t('pages.addOverseasSite.cya.bes.heading'),
    status: evidenceStatus(site, t),
    files: (site.besEvidence?.besEvidenceUploads ?? []).map((u) => ({
      fileId: u.fileId,
      filename: u.filename ?? '',
      startDate: formatDate(u.besEvidenceValidFromDate),
      endDate: formatDate(u.besEvidenceExpiryDate),
      amendUrl: `${uploadUrl}/amend/${u.fileId}${from}`
    })),
    uploadUrl: `${uploadUrl}${from}`,
    canChange: !readOnly && !pendingSiteChange,
    notice: pendingSiteChange
      ? t('pages.addOverseasSite.cya.bes.saveSiteFirst')
      : null,
    labels: {
      startDate: t('pages.cyaEvidenceForSite.startDate'),
      endDate: t('pages.cyaEvidenceForSite.endDate'),
      noFiles: t('pages.cyaEvidenceForSite.noFiles'),
      amend: t('pages.cyaEvidenceForSite.amend'),
      remove: t('pages.addOverseasSite.cya.bes.removeButton'),
      upload: t('pages.addOverseasSite.cya.bes.uploadLink')
    }
  }
}
