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

describe('CDP log schema', () => {
  test('puts only fields CDP allows at the top level, as nested maps', () => {
    const [fields] = run(logIncompleteSites, {
      check: 'submit',
      sites: [{ siteId: 1, selected: true }]
    })

    expect(Object.keys(fields)).toEqual(['event'])
    expect(fields.event).toEqual({
      category: 'incomplete-overseas-sites',
      action: 'submit',
      outcome: 'blocked',
      reason: expect.any(String),
      reference: 'app-log-001'
    })
  })
})

describe('#logUnsavedSite', () => {
  const answers = { siteName: 'Secret Name Ltd' }

  test('logs the site, the failing fields and the rules, with check=site-save', () => {
    const [fields, message] = run(logUnsavedSite, { siteId: 900001, answers })

    expect(fields.event.action).toBe('site-save')
    expect(fields.event.reason).toMatch(/^900001:[a-z-]+:\w+(,[a-z-]+:\w+)*$/)
    expect(message).toContain('Incomplete overseas sites: operator stopped')
    expect(message).toContain('organisationId=org-50006')
    expect(message).toContain('applicationId=app-log-001')
    expect(fields.event.reason).not.toContain('Secret Name Ltd')
  })

  test('calls a site that has not been saved yet new', () => {
    const [fields] = run(logUnsavedSite, { answers })

    expect(fields.event.reason).toMatch(/^new:/)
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

    expect(fields.event.action).toBe('site-list')
    expect(fields.event.reason).toMatch(/^1:/)
    expect(fields.event.reason).not.toContain(';')
  })
})
