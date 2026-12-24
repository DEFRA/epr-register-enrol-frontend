import {
  besEvidenceComplete,
  besEvidenceRequired,
  formatDate,
  isRejectedUpload
} from '../../common/helpers/besEvidence.js'
import { isCombinedOrsBesQuery } from '../../common/helpers/regulatorQuery.js'

const SECTION_KEYS = ['accredited', 'newSites', 'registeredSitesAdded']

function besFiles(site) {
  return (site.besEvidence?.besEvidenceUploads ?? []).map((upload) => ({
    filename: upload.filename ?? '',
    startDate: formatDate(upload.besEvidenceValidFromDate),
    endDate: formatDate(upload.besEvidenceExpiryDate),
    rejected: isRejectedUpload(upload)
  }))
}

// Each site lists its evidence, which the page shows read-only wherever the
// sites can't be changed (locked, or another section queried). It also shows
// whether evidence is still needed, wherever the operator can add it: outside a
// query, and when the sites or the evidence are the queried section. Another
// section's query leaves the evidence read-only, so nothing is asked for.
export function flagBesEvidence(sections, application) {
  const queried =
    application?.applicationStatus === 'Queried' &&
    !isCombinedOrsBesQuery(application)
  const flag = (sites) =>
    sites.map((site) => ({
      ...site,
      besNeeded: !queried && !besEvidenceComplete(site),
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
