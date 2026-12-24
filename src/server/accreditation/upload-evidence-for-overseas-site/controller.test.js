import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import { createServer } from '../../server.js'
import { statusCodes } from '../../common/constants/status-codes.js'

const APPLICATION_ID = 'app-uel-001'
const SITE_LIST_URL = `/accreditation/select-overseas-sites/${APPLICATION_ID}`

// The evidence for each site is managed on the site's own check-your-answers
// page, so the old evidence list only sends operators on to the site list.
describe('#uploadEvidenceListGetController', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test.each([
    `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
    `/cy/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`
  ])('GET %s redirects to the site list', async (url) => {
    const { statusCode, headers } = await server.inject({
      method: 'GET',
      url
    })

    expect(statusCode).toBe(statusCodes.redirect)
    expect(headers.location).toBe(SITE_LIST_URL)
  })

  test('there is no page to post to any more', async () => {
    const { statusCode } = await server.inject({
      method: 'POST',
      url: `/accreditation/upload-evidence-for-overseas-site/${APPLICATION_ID}`,
      payload: { submitAction: 'continue' }
    })

    expect(statusCode).toBe(statusCodes.notFound)
  })
})
