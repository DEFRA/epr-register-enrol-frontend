import Boom from '@hapi/boom'

import { getUser } from './auth/get-user.js'
import { operatorCanAccessOrganisation } from './reex-organisation-service.js'

/**
 * Throws a 403 unless the signed-in operator is related to the URL's
 * organisation. operatorCanAccessOrganisation's 404 and 503 pass through.
 */
export async function assertCanAccessOrganisation(request, organisationId) {
  const canAccess = await operatorCanAccessOrganisation(
    getUser(request),
    organisationId,
    { logger: request.logger }
  )
  if (!canAccess) {
    throw Boom.forbidden('You do not have access to this organisation')
  }
}
