import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { readRegistrationView } from './registration-view.js'

/**
 * RA-697: change requests are read only for the current-year accreditation
 * that loadManagePage resolves, so a previous year's unapplied requests, kept
 * against that year's accreditation, drop off the pages at year end. For a
 * registration-only context they are the registration's own, which the
 * backend reads for the current year.
 *
 * The view is null, having logged why, when it cannot be read; each page
 * decides what that means for it. RA-938: notImported is set when that is
 * because the registration is not imported (see readRegistrationView).
 *
 * @param {object} context - loadManagePage's context
 * @returns {Promise<{ view: object|null, notImported: boolean }>}
 */
export async function readChangeRequestsView(request, context) {
  const { registrationId, reExOrganisationId: organisationId } = context
  try {
    if (context.isRegistrationOnly) {
      return await readRegistrationView(request, context)
    }
    const view = await accreditationChangesService.getView(
      organisationId,
      context.application.applicationId
    )
    return { view, notImported: false }
  } catch (error) {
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
