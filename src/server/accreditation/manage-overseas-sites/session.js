import { ACCREDITATION_SESSION_KEYS } from '../../common/constants/accreditationSessionKeys.js'

// RA-492: the in-year pages read the organisation from the session RA-425's
// Manage overseas reprocessing sites page set up, as their URLs carry only the
// application. The id is ReEx's, for the backend; the number is what /manage
// URLs carry (RA-739).

export function organisationIdFrom(request) {
  return request.yar.get(ACCREDITATION_SESSION_KEYS.organisationId)
}

export function organisationNumberFrom(request) {
  return request.yar.get(ACCREDITATION_SESSION_KEYS.organisationNumber)
}
