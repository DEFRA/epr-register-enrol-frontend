import {
  accessSectionStatus,
  resolveQueriedSectionAccess
} from './queriedSectionAccess.js'
import {
  INCOMPLETE_SITES_FLASH,
  MISSING_BES_FLASH,
  findIncompleteSites
} from './overseasSiteCompleteness.js'
import {
  logIncompleteSites,
  logMissingBesEvidence
} from './incompleteSitesLog.js'
import { besEvidenceComplete } from './besEvidence.js'

// Every point that moves the application on past the overseas sites section -
// confirming the section, submitting the application, resubmitting it after a
// query - turns the operator back to the site list when a site in the
// application is missing required details. The list then names each site and
// links to its Change page. One function, so the points cannot drift apart.
//
// Only when the operator can edit the sites right now. If the section is
// read-only (a locked application, or a query about some other section), a
// site that is incomplete from before could not be fixed, and turning the
// operator back would leave them stuck.

/**
 * @param {object} params
 * @param {import('@hapi/hapi').Request} params.request
 * @param {import('@hapi/hapi').ResponseToolkit} params.h
 * @param {(key: string) => string} params.t
 * @param {object} params.application - application record
 * @param {string} params.applicationId
 * @param {'confirm-sites'|'query-response'|'submit'} params.check - which
 *   gate sent the operator back, for the log
 * @returns {object|null} a redirect to return immediately, or null to proceed
 */
export function redirectIfSitesIncomplete({
  request,
  h,
  t,
  application,
  applicationId,
  check
}) {
  const { blocked, readOnly } = resolveQueriedSectionAccess(
    application,
    accessSectionStatus(application, 'overseasSites')
  )
  if (blocked || readOnly) {
    return null
  }

  const incomplete = findIncompleteSites(
    t,
    application.overseasSites?.sites,
    application.materialType
  )
  if (incomplete.length === 0) {
    return null
  }

  logIncompleteSites({
    request,
    check,
    organisationId: application.organisationId,
    applicationId,
    sites: application.overseasSites?.sites,
    materialType: application.materialType
  })

  request.yar.flash(INCOMPLETE_SITES_FLASH, true)
  return h.redirect(`/accreditation/select-overseas-sites/${applicationId}`)
}

/**
 * The BES evidence is part of the sites task, in a query as well as outside
 * one. Confirming the sites, submitting the application and resubmitting it
 * after a query all need every site that requires evidence to have clean files.
 * Turns the operator back to the site list, which names each site missing it.
 *
 * Only when the operator can add the evidence right now. If the section is
 * read-only (a locked application, or a query about some other section), the
 * operator could not upload it, so turning them back would leave them stuck.
 * @param {object} params
 * @param {import('@hapi/hapi').Request} params.request
 * @param {import('@hapi/hapi').ResponseToolkit} params.h
 * @param {object} params.application - application record
 * @param {string} params.applicationId
 * @param {object[]} [params.sites] - the sites to check; defaults to the
 *   application's selected sites
 * @param {'confirm-sites-bes'|'query-response-bes'|'submit-bes'} [params.check]
 *   - which gate sent the operator back, for the log
 * @returns {object|null} a redirect to return immediately, or null to proceed
 */
export function redirectIfBesEvidenceMissing({
  request,
  h,
  application,
  applicationId,
  sites = (application.overseasSites?.sites ?? []).filter(
    (site) => site.selected !== false
  ),
  check = 'confirm-sites-bes'
}) {
  const { blocked, readOnly } = resolveQueriedSectionAccess(
    application,
    accessSectionStatus(application, 'besEvidence')
  )
  if (blocked || readOnly) {
    return null
  }

  const missing = sites.filter((site) => !besEvidenceComplete(site))
  if (missing.length === 0) {
    return null
  }

  logMissingBesEvidence({
    request,
    check,
    organisationId: application.organisationId,
    applicationId,
    sites: missing
  })

  request.yar.flash(MISSING_BES_FLASH, true)
  return h.redirect(`/accreditation/select-overseas-sites/${applicationId}`)
}
