import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'

const REAL_SECRET = 'a'.repeat(48)

function setProdEnv(environment) {
  process.env.NODE_ENV = 'production'
  process.env.ENVIRONMENT = environment
  process.env.SESSION_COOKIE_PASSWORD = REAL_SECRET
  process.env.AUTH_STUB_ENABLED = 'false'
  process.env.API_STUB_ENABLED = 'false'
  process.env.DEFRA_ID_CLIENT_ID = 'defra-id-client-id'
  process.env.DEFRA_ID_CLIENT_SECRET = 'defra-id-client-secret'
  process.env.DEFRA_ID_DISCOVERY_URL = 'https://defra-id.example/.well-known'
  process.env.REDIS_HOST = 'redis.example.internal'
  process.env.REDIS_USERNAME = 'redis-user'
  process.env.REDIS_PASSWORD = 'redis-password'
}

// config.js throws at module-load time when the guard trips, so each test
// re-imports it fresh with the env vars set beforehand.
describe('current year override boot guard', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    vi.resetModules()
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    process.env = originalEnv
  })

  test('refuses CURRENT_YEAR_OVERRIDE when ENVIRONMENT=prod', async () => {
    setProdEnv('prod')
    process.env.CURRENT_YEAR_OVERRIDE = '2027'

    await expect(import('./config.js')).rejects.toThrow(/CURRENT_YEAR_OVERRIDE/)
  })

  test('boots in prod without the override', async () => {
    setProdEnv('prod')
    delete process.env.CURRENT_YEAR_OVERRIDE

    const { config } = await import('./config.js')
    expect(config.get('featureFlags.currentYearOverride')).toBe(0)
  })

  test('allows the override in test', async () => {
    setProdEnv('test')
    process.env.CURRENT_YEAR_OVERRIDE = '2027'

    const { config } = await import('./config.js')
    expect(config.get('featureFlags.currentYearOverride')).toBe(2027)
  })
})
