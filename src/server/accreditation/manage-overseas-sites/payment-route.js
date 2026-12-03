import Boom from '@hapi/boom'

import { loadManagePage } from '../../manage/helpers/manage-page.js'
import { overseasSitesUrl } from '../../manage/helpers/manage-urls.js'

/**
 * RA-659 / 95r: RA-600's payment pages live on the manage path, under the
 * change request they are for. The manage page's checks come first (the
 * operator's access to the organisation, its registration); the accreditation
 * is the operator's current one, the one the change application charges
 * against. A registration-only operator has nothing to pay, so a 404, as the
 * old accreditation-keyed pages were for an accreditation that wasn't granted.
 *
 * The controller is called with the keys every payment page reads: ReEx's
 * organisation id and the accreditation for the backend, the change request,
 * and the manage URL params and locale for links.
 */
export function onSubmittedApplication(controller) {
  return {
    async handler(request, h) {
      const page = await loadManagePage(request, h, {
        exportersOnly: true,
        allowRegistrationOnly: true
      })
      if (page.response) {
        return page.response
      }
      const applicationId = page.context.application?.applicationId
      if (!applicationId) {
        throw Boom.notFound()
      }
      const { organisationId, registrationNumber, materialType, requestId } =
        request.params
      return controller(request, h, {
        organisationId: page.context.reExOrganisationId,
        applicationId,
        requestId,
        params: { organisationId, registrationNumber, materialType },
        currentLocale: page.currentLocale
      })
    }
  }
}

/** Back to RA-425's Manage overseas reprocessing sites page. */
export function redirectToSites(h, keys) {
  return h.redirect(overseasSitesUrl(keys.params, keys.currentLocale))
}
