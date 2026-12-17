import { accreditationApiService } from '../../../common/helpers/accreditationApiService.js'
import { formatSiteAddress } from '../../../common/helpers/formatSiteAddress.js'
import { activeInterimSites } from '../../../common/helpers/interimSites.js'
import { buildSiteBesEvidence } from './bes-evidence.js'

function summariseInterimSite(site) {
  return {
    siteName: site.siteName,
    location: formatSiteAddress(site),
    contactName: site.contactName,
    contactEmail: site.contactEmail,
    contactPhone: site.contactPhone,
    recyclingOperation: (site.operationCodes ?? []).join(', ')
  }
}

// The saved record behind the site being included or changed: its interim sites
// (read-only here; they are changed from the site list) and BES evidence come
// from it. A failure to load it must not stop the operator reviewing and saving
// the site itself.
export async function loadSavedSite(
  request,
  organisationId,
  applicationId,
  session
) {
  const siteId = session.editingSiteId ?? session.promotingSiteId
  if (siteId == null) {
    return {}
  }
  try {
    const application = await accreditationApiService.getApplication(
      organisationId,
      applicationId
    )
    const site = application?.overseasSites?.sites?.find(
      (candidate) => candidate.siteId === siteId
    )
    return { application, site }
  } catch (err) {
    request.server.logger.warn(
      { err },
      `Could not load the saved site for the check-your-answers summary, application ${applicationId}`
    )
    return {}
  }
}

export async function loadSavedSiteViewData(
  request,
  t,
  organisationId,
  applicationId,
  session
) {
  const { application, site } = await loadSavedSite(
    request,
    organisationId,
    applicationId,
    session
  )
  return {
    interimSites: activeInterimSites(site).map(summariseInterimSite),
    // Only when changing a site already in the application: evidence uploaded
    // for a registered site that is only being added would stay on it if the
    // operator cancelled.
    besEvidence:
      session.editingSiteId == null
        ? null
        : buildSiteBesEvidence(t, application, site, applicationId, session)
  }
}
