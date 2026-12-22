import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { statusCodes } from '../../common/constants/status-codes.js'

/**
 * RA-938: a registration-only operator's registration that ReEx approved but
 * that is not yet imported into our DB has a registration view the backend
 * 404s. Until the import lands there is nothing to manage for it, so the
 * pages treat it as empty rather than as a service problem. An accredited
 * operator's view is read by application, so a 404 on it is a real failure.
 *
 * @param {object} context - loadManagePage's context
 * @param {unknown} error - what reading the registration view threw
 */
export function isRegistrationNotImported(context, error) {
  return (
    context.isRegistrationOnly === true &&
    error?.status === statusCodes.notFound
  )
}

/**
 * RA-697: change requests are read only for the current-year accreditation
 * that loadManagePage resolves, so a previous year's unapplied requests, kept
 * against that year's accreditation, drop off the pages at year end. For a
 * registration-only context they are the registration's own, which the
 * backend reads for the current year.
 *
 * The view is null, having logged why, when it cannot be read; each page
 * decides what that means for it. RA-938: notImported is set when that is
 * because the registration is not imported (see isRegistrationNotImported).
 *
 * @param {object} context - loadManagePage's context
 * @returns {Promise<{ view: object|null, notImported: boolean }>}
 */
export async function readChangeRequestsView(request, context) {
  const { registrationId, reExOrganisationId: organisationId } = context
  try {
    // The registration's own material, not the URL's: the backend takes our
    // material names (Glass), not the Re/Ex read model's (glass_re_melt).
    const view = context.isRegistrationOnly
      ? await accreditationChangesService.getRegistrationView(
          organisationId,
          registrationId,
          context.materialType
        )
      : await accreditationChangesService.getView(
          organisationId,
          context.application.applicationId
        )
    return { view, notImported: false }
  } catch (error) {
    if (isRegistrationNotImported(context, error)) {
      request.logger.warn(
        { organisationId, registrationId },
        'Registration not imported: its change requests view was not found'
      )
      return { view: null, notImported: true }
    }
    logStructuredError(
      request.logger,
      error,
      {
        organisationId,
        registrationId,
        applicationId: context.application?.applicationId ?? null
      },
      'Error fetching the accreditation change requests'
    )
    return { view: null, notImported: false }
  }
}

/**
 * readChangeRequestsView's view alone, null when it cannot be read for
 * whatever reason.
 *
 * @param {object} context - loadManagePage's context
 */
export async function fetchChangeRequestsView(request, context) {
  return (await readChangeRequestsView(request, context)).view
}
