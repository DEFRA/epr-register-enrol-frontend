import { ACCREDITATION_SESSION_KEYS } from '../constants/accreditationSessionKeys.js'

/**
 * Seeds the organisation number into every request's session, as RA-425's
 * Manage overseas reprocessing sites page does before the in-year pages are
 * reached, so those pages' tests link back to /manage the way a deployed
 * journey does rather than through the fallback to the view's ReEx id.
 * onPreHandler runs before route prerequisites, so redirectWhenQueryOpen sees
 * it too.
 *
 * @param {import('@hapi/hapi').Server} server
 * @param {string} organisationNumber
 * @returns {{ disable: () => void, enable: () => void }} to test a session
 *   started before the number was stored
 */
export function seedOrganisationNumber(server, organisationNumber) {
  let enabled = true
  server.ext('onPreHandler', (request, h) => {
    if (enabled && request.yar) {
      request.yar.set(
        ACCREDITATION_SESSION_KEYS.organisationNumber,
        organisationNumber
      )
    }
    return h.continue
  })
  return {
    disable: () => {
      enabled = false
    },
    enable: () => {
      enabled = true
    }
  }
}
