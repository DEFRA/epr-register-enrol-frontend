import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { config } from '../../../config/config.js'
import { createServer } from '../../server.js'
import { statusCodes } from '../constants/status-codes.js'

describe('#serveStaticFiles', () => {
  let server
  let originalRoot
  let tempRoot

  beforeAll(async () => {
    // Serves from a temporary .public so the test doesn't need a webpack build
    // (`npm run build:frontend`) to have run first.
    originalRoot = config.get('root')
    tempRoot = await mkdtemp(path.join(tmpdir(), 'serve-static-files-'))
    const imagesDir = path.join(tempRoot, '.public', 'assets', 'images')
    await mkdir(imagesDir, { recursive: true })
    await writeFile(path.join(imagesDir, 'govuk-crest.svg'), '<svg></svg>')
    config.set('root', tempRoot)

    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    config.set('root', originalRoot)
    await rm(tempRoot, { recursive: true, force: true })
  })

  describe('When secure context is disabled', () => {
    test('Should serve favicon as expected', async () => {
      const { statusCode } = await server.inject({
        method: 'GET',
        url: '/favicon.ico'
      })

      expect(statusCode).toBe(statusCodes.noContent)
    })

    test('Should serve assets as expected', async () => {
      const { statusCode } = await server.inject({
        method: 'GET',
        url: '/public/assets/images/govuk-crest.svg'
      })

      expect(statusCode).toBe(statusCodes.ok)
    })
  })
})
