import { describe, test, expect } from 'vitest'
import { returnsToSiteCya } from './besReturnToSiteCya.js'
import { ACCREDITATION_SESSION_KEYS } from '../constants/accreditationSessionKeys.js'

function requestWith({ marker, wizard }) {
  const session = {
    [ACCREDITATION_SESSION_KEYS.besReturnToSiteCya]: marker,
    [ACCREDITATION_SESSION_KEYS.addOverseasSite]: wizard
  }
  return { yar: { get: (key) => session[key] } }
}

const marker = { applicationId: 'app-1', siteId: '900001' }

describe('#returnsToSiteCya', () => {
  test('is true while the wizard is changing the marked site', () => {
    const request = requestWith({ marker, wizard: { editingSiteId: 900001 } })

    expect(returnsToSiteCya(request, 'app-1', '900001')).toBe(true)
  })

  test.each([
    ['there is no marker', undefined, { editingSiteId: 900001 }],
    ['there is no wizard session', marker, undefined],
    ['the wizard is changing another site', marker, { editingSiteId: 900002 }],
    [
      'the wizard is adding a registered site',
      marker,
      { promotingSiteId: 900001 }
    ]
  ])('is false when %s', (_, markerValue, wizard) => {
    const request = requestWith({ marker: markerValue, wizard })

    expect(returnsToSiteCya(request, 'app-1', '900001')).toBe(false)
  })

  test('is false for a different application or site', () => {
    const request = requestWith({ marker, wizard: { editingSiteId: 900001 } })

    expect(returnsToSiteCya(request, 'app-2', '900001')).toBe(false)
    expect(returnsToSiteCya(request, 'app-1', '900002')).toBe(false)
  })
})
