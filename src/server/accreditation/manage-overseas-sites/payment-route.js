import Boom from '@hapi/boom'

import { loadManagePage } from '../../manage/helpers/manage-page.js'
import {
  manageUrl,
  overseasSitesUrl
} from '../../manage/helpers/manage-urls.js'
import { isTonnageRequest } from '../../common/constants/changeRequests.js'
import { fetchViewFor } from './controller.js'

/**
 * RA-659: RA-600's payment pages live on the manage path, under the
 * change request they are for. The manage page's checks come first (the
 * operator's access to the organisation, its registration); the accreditation
 * is the operator's current one, the one the change application charges
 * against. A registration-only operator has nothing to pay, so a 404, as the
 * old accreditation-keyed pages were for an accreditation that wasn't granted.
 *
 * RA-497: a tonnage band upgrade is either operator's, so whether the page is
 * a reprocessor's 404 waits for the change request (loadPaymentView).
 *
 * The controller is called with the keys every payment page reads: ReEx's
 * organisation id and the accreditation for the backend, the change request,
 * whether the operator is an exporter, and the manage URL params and locale
 * for links.
 */
export function onSubmittedApplication(controller) {
  return {
    async handler(request, h) {
      const page = await loadManagePage(request, h, {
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
        isExporter: page.context.isExporter === true,
        params: { organisationId, registrationNumber, materialType },
        currentLocale: page.currentLocale
      })
    }
  }
}

/**
 * The accreditation's change view for a payment page about `requestId`. ORS
 * changes are an exporter's alone, on an accreditation with overseas sites,
 * so anything but a tonnage band upgrade is otherwise a 404, as before RA-497.
 * Returns the view and the change request it names, if any.
 */
export async function loadPaymentView(keys, requestId = keys.requestId) {
  const view = await fetchViewFor(keys.organisationId, keys.applicationId)
  const changeRequest =
    view.requests?.find((entry) => entry.requestId === requestId) ?? null
  if (
    !isTonnageRequest(changeRequest) &&
    (!keys.isExporter || !view.sites?.length)
  ) {
    throw Boom.notFound()
  }
  return { view, changeRequest }
}

/**
 * Back to RA-425's Manage overseas reprocessing sites page; RA-497: for a
 * tonnage band upgrade, or a reprocessor, which has no such page, back to
 * Manage your registration and accreditation.
 */
export function redirectToSites(h, keys, changeRequest = null) {
  return h.redirect(homeUrlFor(keys, changeRequest))
}

export function homeUrlFor(keys, changeRequest = null) {
  return keys.isExporter && !isTonnageRequest(changeRequest)
    ? overseasSitesUrl(keys.params, keys.currentLocale)
    : manageUrl(keys.params, keys.currentLocale)
}
