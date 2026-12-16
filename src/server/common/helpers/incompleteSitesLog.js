import {
  findIncompleteAnswers,
  findIncompleteSites
} from './overseasSiteCompleteness.js'

// Standing in for the translator, so that each problem carries the key of its
// message: it says which rule failed, with no wording and nothing typed.
const keyOnly = (key) => key

function describe(siteId, issues) {
  const fields = new Set(
    issues.map(({ row, message }) => `${row}:${message.split('.').pop()}`)
  )
  return `${siteId}:${[...fields].join(',')}`
}

// Site ids, field names and rule names only, so the log can show why an
// operator is stuck without holding personal data. The details are in the
// message as well as the fields, so they can still be searched if the log
// platform does not index a custom field.
function write({ request, check, organisationId, applicationId, sites }) {
  request.logger.info(
    { check, organisationId, applicationId, sites },
    `Incomplete overseas sites: operator stopped. check=${check} organisationId=${organisationId} applicationId=${applicationId} sites=${sites}`
  )
}

/**
 * Logs the sites of an application that stopped the operator moving on.
 * @param {object} params
 * @param {import('@hapi/hapi').Request} params.request
 * @param {'site-list'|'confirm-sites'|'query-response'|'submit'} params.check
 * @param {string} params.organisationId
 * @param {string} params.applicationId
 * @param {object[]} params.sites
 * @param {string} [params.materialType]
 */
export function logIncompleteSites({ sites, materialType, ...context }) {
  write({
    ...context,
    sites: findIncompleteSites(keyOnly, sites, materialType)
      .map(({ site, issues }) => describe(site.siteId, issues))
      .join(';')
  })
}

/**
 * Logs why a single site could not be saved from check-your-answers.
 * @param {object} params
 * @param {import('@hapi/hapi').Request} params.request
 * @param {string} params.organisationId
 * @param {string} params.applicationId
 * @param {number|string} [params.siteId] - absent for a site not yet saved
 * @param {object} params.answers - the wizard answers
 * @param {string} [params.materialType]
 */
export function logUnsavedSite({ siteId, answers, materialType, ...context }) {
  write({
    ...context,
    check: 'site-save',
    sites: describe(
      siteId ?? 'new',
      findIncompleteAnswers(keyOnly, answers, materialType)
    )
  })
}
