import {
  besEvidenceComplete,
  besEvidenceRequired,
  formatDate,
  isRejectedUpload
} from '../../common/helpers/besEvidence.js'

const SECTION_KEYS = ['accredited', 'newSites', 'registeredSitesAdded']

function besFiles(site) {
  return (site.besEvidence?.besEvidenceUploads ?? []).map((upload) => ({
    filename: upload.filename ?? '',
    startDate: formatDate(upload.besEvidenceValidFromDate),
    endDate: formatDate(upload.besEvidenceExpiryDate),
    rejected: isRejectedUpload(upload)
  }))
}

// Outside a query each site shows whether its evidence is still needed, and,
// once the application is locked and no site can be changed, the evidence
// itself. While queried the evidence is handled on its own list.
export function flagBesEvidence(sections, application) {
  if (application?.applicationStatus === 'Queried') {
    return sections
  }
  const flag = (sites) =>
    sites.map((site) => ({
      ...site,
      besNeeded: !besEvidenceComplete(site),
      besRequired: besEvidenceRequired(site),
      besFiles: besFiles(site)
    }))
  return {
    ...sections,
    ...Object.fromEntries(SECTION_KEYS.map((k) => [k, flag(sections[k])]))
  }
}

// One error summary entry per site missing evidence, linking to its Change
// page, where the evidence is uploaded.
export function besEvidenceErrors(t, applicationId, sections, editUrl) {
  return SECTION_KEYS.flatMap((key) => sections[key])
    .filter((site) => site.besNeeded)
    .map((site) => ({
      message: t(
        'pages.selectOverseasSites.validation.missingEvidence'
      ).replace('{siteName}', () => site.siteName),
      href: editUrl(applicationId, site.siteId)
    }))
}
