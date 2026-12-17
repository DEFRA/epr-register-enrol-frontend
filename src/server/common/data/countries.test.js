import { describe, test, expect } from 'vitest'
import { COUNTRIES, countrySelectOptions } from './countries.js'

// RA-916: a carried-over site's country shows selected even when it isn't
// spelled the way our list spells it.
describe('#countrySelectOptions', () => {
  test('selects a listed country as it is', () => {
    expect(countrySelectOptions('Germany')).toEqual({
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
      expect(countrySelectOptions(value)).toEqual({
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
    expect(countrySelectOptions(value)).toEqual({
      countries: COUNTRIES,
      selected: name
    })
  })

  test('adds a country that is not on the list as an extra option, selected', () => {
    expect(countrySelectOptions('Hong Kong')).toEqual({
      countries: [...COUNTRIES, 'Hong Kong'],
      selected: 'Hong Kong'
    })
  })

  test.each([[''], ['   '], [null], [undefined]])(
    'selects nothing for %j',
    (value) => {
      expect(countrySelectOptions(value)).toEqual({
        countries: COUNTRIES,
        selected: ''
      })
    }
  )
})
