import {
  accessSectionStatus,
  resolveQueriedSectionAccess
} from './queriedSectionAccess.js'
import {
  INCOMPLETE_SITES_FLASH,
  findIncompleteSites
} from './overseasSiteCompleteness.js'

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

  // Site ids and field names only - nothing the operator typed - so the log can
  // show why a site was sent back without holding personal data.
  const sites = incomplete
    .map(
      ({ site, issues }) =>
        `${site.siteId}:${issues.map(({ row }) => row).join(',')}`
    )
    .join(';')
  request.logger.info(
    `Incomplete overseas sites: operator sent back to site list. check=${check} organisationId=${application.organisationId} applicationId=${applicationId} sites=${sites}`
  )

  request.yar.flash(INCOMPLETE_SITES_FLASH, true)
  return h.redirect(`/accreditation/select-overseas-sites/${applicationId}`)
}
