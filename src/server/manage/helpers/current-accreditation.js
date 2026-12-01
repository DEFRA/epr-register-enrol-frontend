import { config } from '../../../config/config.js'
import { accreditationApiService } from '../../common/helpers/accreditationApiService.js'
import { latestByCreatedAt } from '../../common/helpers/accreditationSelection.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { APPROVED_STATUS } from '../../common/constants/applicationStatuses.js'
import { currentYear } from '../../common/helpers/currentYear.js'
import { matchesUrlMaterial } from './url-material.js'

// TEMPORARY, with inYearChanges2027FallbackEnabled: delete with the flag in January 2027.
const FALLBACK_FROM_YEAR = 2026
const FALLBACK_TO_YEAR = 2027

function selectFallbackAccreditation(applications, { year, ...criteria }) {
  if (
    year !== FALLBACK_FROM_YEAR ||
    !config.get('featureFlags.inYearChanges2027FallbackEnabled')
  ) {
    return null
  }
  return selectCurrentAccreditation(applications, {
    ...criteria,
    year: FALLBACK_TO_YEAR
  })
}

function selectCurrentAccreditation(
  applications,
  { registrationId, urlMaterial, year }
) {
  return latestByCreatedAt(
    applications.filter(
      (application) =>
        application.registrationId === registrationId &&
        matchesUrlMaterial(application, urlMaterial) &&
        application.year === year &&
        application.applicationStatus === APPROVED_STATUS
    )
  )
}

/**
 * Shared by every RA-425 page so they always agree on which accreditation they
 * show.
 *
 * RA-697: "none found" and "call failed" differ. Returns { application } when
 * the lookup succeeds, with application null when nothing matches (a
 * registration-only operator), and { failed: true } when any API call fails;
 * the caller then shows the service-problem page rather than partial
 * information, so an outage never passes for "no accreditation".
 *
 * @param {object} params
 * @param {{ materialType: string, glassRecyclingProcess: string|null }} params.urlMaterial
 *   the URL's material, from parseUrlMaterial
 * @returns {Promise<{ application: object | null } | { failed: true }>}
 */
export async function fetchCurrentAccreditation({
  organisationId,
  registrationId,
  urlMaterial,
  logger
}) {
  try {
    const applications =
      await accreditationApiService.listApplications(organisationId)
    // RA-425: the compliance period is always the current calendar year,
    // never a URL parameter.
    const criteria = { registrationId, urlMaterial, year: currentYear() }
    const chosen =
      selectCurrentAccreditation(applications, criteria) ??
      selectFallbackAccreditation(applications, criteria)
    if (!chosen) {
      logger.info(
        { organisationId, registrationId, ...urlMaterial },
        'No Approved current-year accreditation application found'
      )
      return { application: null }
    }
    return {
      application: await accreditationApiService.getApplication(
        organisationId,
        chosen.applicationId
      )
    }
  } catch (error) {
    logStructuredError(
      logger,
      error,
      { organisationId, registrationId, ...urlMaterial },
      'Error fetching the current accreditation application'
    )
    return { failed: true }
  }
}
