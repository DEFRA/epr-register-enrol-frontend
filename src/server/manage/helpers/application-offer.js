import { accreditationApiService } from '../../common/helpers/accreditationApiService.js'
import { currentYear } from '../../common/helpers/currentYear.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { parseUrlMaterial } from './url-material.js'

/**
 * RA-765: the one accreditation year the operator may apply for, if any, and
 * whether its application is started but not yet submitted, so the operator
 * continues it. Offered all year round, as there is no reapplication window.
 *
 * RA-928: the backend decides, by the rule its seed enforces, so the banner
 * never offers a year that can't be started. Null, having logged why, when the
 * offer can't be read: the banner is left out and the rest of the page stays
 * up.
 *
 * The backend's year (its own override) decides the banner, while the rest of
 * the page follows ours, so a mismatch between the two is logged.
 *
 * @param {object} request - the hapi request
 * @param {object} context - loadManagePage's context
 * @returns {Promise<{ year: number, hasDraft: boolean }|null>}
 */
export async function fetchApplicationOffer(request, context) {
  const { reExOrganisationId: organisationId, registrationId } = context
  // The backend takes our material names (Glass), not the Re/Ex read model's.
  const { materialType } = parseUrlMaterial(request.params.materialType)
  try {
    const { offer, thisYear } =
      await accreditationApiService.getReaccreditationOffer(
        organisationId,
        registrationId,
        materialType
      )
    warnOnYearMismatch(request.logger, thisYear, {
      organisationId,
      registrationId,
      materialType
    })
    return offer
      ? { year: offer.year, hasDraft: offer.action === 'Continue' }
      : null
  } catch (error) {
    logStructuredError(
      request.logger,
      error,
      { organisationId, registrationId, materialType },
      'Error fetching the re-accreditation offer'
    )
    return null
  }
}

function warnOnYearMismatch(logger, backendYear, context) {
  const frontendYear = currentYear()
  if (typeof backendYear !== 'number' || backendYear === frontendYear) {
    return
  }
  logger.warn(
    { ...context, backendYear, frontendYear },
    `Backend and frontend current year differ: backend=${backendYear} frontend=${frontendYear}; check FeatureFlags__CurrentYearOverride and CURRENT_YEAR_OVERRIDE`
  )
}

const SEPTEMBER = 8 // Date months count from 0
const LAST_DAY_OF_SEPTEMBER = 30
const DEADLINE_END_UTC_HOUR = 23 // midnight in the UK, which is on BST

/**
 * RA-765: the year of the 30 September to apply by for the accreditation to
 * start on 1 January, or null once that day has ended in the UK. An operator
 * can still apply then, but the accreditation may start after 1 January.
 *
 * @param {number} year - the accreditation year offered
 * @param {Date} now
 * @returns {number|null}
 */
export function applicationDeadlineYear(year, now) {
  const deadlineYear = year - 1
  const deadlineEnd = Date.UTC(
    deadlineYear,
    SEPTEMBER,
    LAST_DAY_OF_SEPTEMBER,
    DEADLINE_END_UTC_HOUR
  )
  return now.getTime() < deadlineEnd ? deadlineYear : null
}
