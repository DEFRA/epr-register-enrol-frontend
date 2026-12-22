import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { statusCodes } from '../../common/constants/status-codes.js'

/**
 * The registration's change requests view, as { view, notImported }.
 *
 * RA-938: a registration-only operator's registration that ReEx approved but
 * that is not yet imported into our DB has a registration view the backend
 * 404s. Until the import lands there is nothing to manage for it, so that is
 * notImported (a null view) rather than a failure. Only registrations without
 * an accreditation go unimported, so for an accredited operator a 404 is a
 * real failure. Every other failure throws.
 *
 * @param {object} context - loadManagePage's context
 * @returns {Promise<{ view: object|null, notImported: boolean }>}
 */
export async function readRegistrationView(request, context) {
  const { registrationId, reExOrganisationId: organisationId } = context
  try {
    // The registration's own material, not the URL's: the backend takes our
    // material names (Glass), not the Re/Ex read model's (glass_re_melt).
    const view = await accreditationChangesService.getRegistrationView(
      organisationId,
      registrationId,
      context.materialType
    )
    return { view, notImported: false }
  } catch (error) {
    if (
      context.isRegistrationOnly !== true ||
      error?.status !== statusCodes.notFound
    ) {
      throw error
    }
    request.logger.warn(
      { organisationId, registrationId },
      'Registration not imported: its change requests view was not found'
    )
    return { view: null, notImported: true }
  }
}
