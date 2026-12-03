import { ACCREDITATION_SESSION_KEYS } from '../constants/accreditationSessionKeys.js'

// RA-492: the in-year change pages under /accreditation/ read the
// accreditation from the session, as they do after the operator-accreditation
// landing page, which the /manage pages' journeys do not pass through. The
// accreditation's own material, not the URL's: the journey looks it up by our
// material names (Steel), in that case.
export function enterAccreditationSession(request, context) {
  const { application, registrationId, materialType, reExOrganisationId } =
    context
  request.yar.set(
    ACCREDITATION_SESSION_KEYS.accreditationId,
    application.applicationId
  )
  request.yar.set(ACCREDITATION_SESSION_KEYS.organisationId, reExOrganisationId)
  request.yar.set(
    ACCREDITATION_SESSION_KEYS.organisationNumber,
    request.params.organisationId
  )
  request.yar.set(ACCREDITATION_SESSION_KEYS.registrationId, registrationId)
  request.yar.set(ACCREDITATION_SESSION_KEYS.materialType, materialType)
  request.yar.set(ACCREDITATION_SESSION_KEYS.year, application.year)
}
