// RA-697: a registration-only operator's view is read by organisation,
// registration and material (GET only), with the registration's ORSs as
// Registered sites; org 50021 starts with the backend dev seed's requests.
// RA-697 task 014: an accreditation's GET also lists its registration's
// registration-only requests for its material and year (pending counts them),
// but its active request is only ever its own draft.
// Split from stub-accreditation-changes.js.

import { APPROVED_STATUS } from './constants/applicationStatuses.js'
import { statusCodes } from './constants/status-codes.js'
import { currentYear } from './helpers/currentYear.js'
import {
  seededStubChangeRequests,
  seededStubRegistrationChangeRequests
} from './stub-change-request-seed.js'
import { buildView } from './stub-accreditation-changes-view.js'
import { stateFor, stubError } from './stub-change-request-store.js'

export const REGISTRATION_RE =
  /^\/api\/v1\/accreditation-changes\/([^/]+)\/registrations\/([^/]+)\/([^/]+)(\/.*)?$/

// Read by the registration GET and merged into the accreditation GET.
function registrationState(orgId, registrationId, materialType, year, sites) {
  return stateFor(
    `${orgId}/registrations/${registrationId}/${materialType}/${year}`,
    () =>
      seededStubRegistrationChangeRequests(orgId, registrationId, sites, year)
  )
}

// The registration's one draft, read against its accreditation's
// ORSs when it has one (whose store holds it) or else the registration's. No
// writes or submit: those are always tested through the real backend.
async function registrationDraft(
  deps,
  { orgId, registrationId, year },
  registrationView
) {
  const application = await deps.getRegistrationAccreditation(
    orgId,
    registrationId,
    year
  )
  const accreditationDraft = application
    ? buildView(
        orgId,
        String(application.id),
        application,
        stateFor(`${orgId}/${application.id}`, () =>
          seededStubChangeRequests(orgId, String(application.id), application)
        )
      ).activeRequest
    : null
  const draft = accreditationDraft ?? registrationView.activeRequest
  if (!draft) {
    throw stubError(statusCodes.notFound, 'No draft')
  }
  return draft
}

export async function registrationChanges(method, endpoint, deps) {
  const [, orgId, registrationId, material, rest = ''] =
    REGISTRATION_RE.exec(endpoint)
  if (method !== 'get' || !['', '/requests/current'].includes(rest)) {
    throw stubError(
      statusCodes.notFound,
      `No stub for ${method.toUpperCase()} ${endpoint}`
    )
  }
  const registration = await deps.getRegistration(orgId, registrationId)
  if (registration?.materialType.toLowerCase() !== material.toLowerCase()) {
    throw stubError(statusCodes.notFound, 'Registration not found')
  }
  if (registration.status !== APPROVED_STATUS) {
    throw stubError(statusCodes.conflict, 'Registration is not Approved')
  }
  const year = currentYear()
  const sites = registration.isExporter ? registration.sites : []
  const store = registrationState(
    orgId,
    registrationId,
    registration.materialType,
    year,
    sites
  )
  const view = buildView(
    orgId,
    null,
    {
      isExporter: registration.isExporter,
      overseasSites: { sites },
      organisationName: registration.organisationName,
      registrationId,
      registrationReference: registration.registrationNumber,
      materialType: registration.materialType,
      year
    },
    store
  )
  return rest === ''
    ? view
    : registrationDraft(deps, { orgId, registrationId, year }, view)
}

export function registrationStore(orgId, application) {
  const { registrationId, materialType, year } = application
  if (!registrationId) {
    return null
  }
  return registrationState(
    orgId,
    registrationId,
    materialType,
    year,
    application.overseasSites?.sites ?? []
  )
}
