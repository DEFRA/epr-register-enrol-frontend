import { describe, test, expect } from 'vitest'
import { COUNTRIES, countrySelect } from './countries.js'

// RA-916: a carried-over site's country shows selected even when it isn't
// spelled the way our list spells it.
describe('#countrySelect', () => {
  test('selects a listed country as it is', () => {
    expect(countrySelect('Germany')).toEqual({
      countries: COUNTRIES,
      selected: 'Germany'
    })
  })

  test.each([
    ['germany', 'Germany'],
    ['  GERMANY ', 'Germany'],
    ["Cote d'Ivoire", "Côte d'Ivoire"]
  ])(
    'matches %s to the listed %s, ignoring case and accents',
    (value, name) => {
      expect(countrySelect(value)).toEqual({
        countries: COUNTRIES,
        selected: name
      })
    }
  )

  test.each([
    ['Türkiye', 'Turkey'],
    ['TURKIYE', 'Turkey'],
    ['Czechia', 'Czech Republic']
  ])('maps the alternative name %s to the listed %s', (value, name) => {
    expect(countrySelect(value)).toEqual({
      countries: COUNTRIES,
      selected: name
    })
  })

  test('adds a country that is not on the list as an extra option, selected', () => {
    expect(countrySelect('Hong Kong')).toEqual({
      countries: [...COUNTRIES, 'Hong Kong'],
      selected: 'Hong Kong'
    })
  })

  test.each([[''], ['   '], [null], [undefined]])(
    'selects nothing for %j',
    (value) => {
      expect(countrySelect(value)).toEqual({
        countries: COUNTRIES,
        selected: ''
      })
    }
  )
})
