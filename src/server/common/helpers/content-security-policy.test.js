import { createServer } from '../../server.js'
import { config } from '../../../config/config.js'
import { cspOptions } from './content-security-policy.js'

function directive(header, name) {
  return header
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `))
}

describe('#contentSecurityPolicy', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('Should set the CSP policy header', async () => {
    const resp = await server.inject({
      method: 'GET',
      url: '/'
    })

    expect(resp.headers['content-security-policy']).toBeDefined()
  })
})

describe('#cspOptions', () => {
  const apiBaseUrl = 'https://api.example'

  test('with analytics off, is exactly the policy the service has always served', () => {
    expect(cspOptions({ allowAnalytics: false, apiBaseUrl })).toEqual({
      defaultSrc: ['self'],
      fontSrc: ['self', 'data:'],
      connectSrc: ['self', 'wss', 'data:'],
      mediaSrc: ['self'],
      styleSrc: ['self'],
      scriptSrc: [
        'self',
        "'sha256-GUQ5ad8JK5KmEWmROf3LZd9ge94daqNvd8xy9YS1iDw='"
      ],
      imgSrc: ['self', 'data:'],
      frameSrc: ['self', 'data:'],
      objectSrc: ['none'],
      frameAncestors: ['none'],
      formAction: ['self', apiBaseUrl, 'https://card.payments.service.gov.uk'],
      manifestSrc: ['self'],
      generateNonces: false
    })
  })

  test('with analytics on, adds the Tag Manager and GA4 origins and widens nothing else', () => {
    const off = cspOptions({ allowAnalytics: false, apiBaseUrl })
    const on = cspOptions({ allowAnalytics: true, apiBaseUrl })

    expect(on).toEqual({
      ...off,
      connectSrc: [
        ...off.connectSrc,
        'https://*.google-analytics.com',
        'https://*.analytics.google.com',
        'https://www.googletagmanager.com'
      ],
      scriptSrc: [...off.scriptSrc, 'https://www.googletagmanager.com'],
      imgSrc: [
        ...off.imgSrc,
        'https://*.google-analytics.com',
        'https://www.googletagmanager.com'
      ]
    })
  })
})

describe('#contentSecurityPolicy with analytics', () => {
  const original = {
    isEnabled: config.get('analytics.isEnabled'),
    gtmContainerId: config.get('analytics.gtmContainerId')
  }

  afterEach(() => {
    config.set('analytics.isEnabled', original.isEnabled)
    config.set('analytics.gtmContainerId', original.gtmContainerId)
  })

  async function scriptSrcFor({ isEnabled, gtmContainerId }) {
    // The policy is fixed when the server registers the plugin, so config
    // has to be in place before the server is created.
    config.set('analytics.isEnabled', isEnabled)
    config.set('analytics.gtmContainerId', gtmContainerId)
    const server = await createServer()
    await server.initialize()
    try {
      const resp = await server.inject({ method: 'GET', url: '/contact' })
      return directive(resp.headers['content-security-policy'], 'script-src')
    } finally {
      await server.stop({ timeout: 0 })
    }
  }

  test('allows Google Tag Manager when analytics is on', async () => {
    expect(
      await scriptSrcFor({ isEnabled: true, gtmContainerId: 'GTM-TEST' })
    ).toContain('https://www.googletagmanager.com')
  })

  test.each([
    { isEnabled: false, gtmContainerId: 'GTM-TEST' },
    { isEnabled: true, gtmContainerId: '' }
  ])(
    'does not allow it for isEnabled=$isEnabled, gtmContainerId="$gtmContainerId"',
    async (settings) => {
      expect(await scriptSrcFor(settings)).not.toContain('googletagmanager')
    }
  )
})
