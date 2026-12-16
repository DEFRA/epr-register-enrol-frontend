import { describe, test, expect, vi } from 'vitest'
import { logIncompleteSites, logUnsavedSite } from './incompleteSitesLog.js'

const run = (log, params) => {
  const request = { logger: { info: vi.fn() } }
  log({
    request,
    organisationId: 'org-50006',
    applicationId: 'app-log-001',
    materialType: 'Glass',
    ...params
  })
  return request.logger.info.mock.calls[0]
}

describe('#logUnsavedSite', () => {
  const answers = { siteName: 'Secret Name Ltd' }

  test('logs the site, the failing fields and the rules, with check=site-save', () => {
    const [fields, message] = run(logUnsavedSite, { siteId: 900001, answers })

    expect(fields.check).toBe('site-save')
    expect(fields.sites).toMatch(/^900001:[a-z-]+:\w+(,[a-z-]+:\w+)*$/)
    expect(message).toBe('Incomplete overseas sites: operator stopped')
    expect(fields.sites).not.toContain('Secret Name Ltd')
  })

  test('calls a site that has not been saved yet new', () => {
    const [fields] = run(logUnsavedSite, { answers })

    expect(fields.sites).toMatch(/^new:/)
  })
})

describe('#logIncompleteSites', () => {
  test('logs only the sites that are part of the application', () => {
    const [fields] = run(logIncompleteSites, {
      check: 'site-list',
      sites: [
        { siteId: 1, selected: true },
        { siteId: 2, selected: false }
      ]
    })

    expect(fields.check).toBe('site-list')
    expect(fields.sites).toMatch(/^1:/)
    expect(fields.sites).not.toContain(';')
  })
})
