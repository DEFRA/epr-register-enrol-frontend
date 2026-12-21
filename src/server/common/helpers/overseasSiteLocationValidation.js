import {
  SITE_FIELD_MAX_LENGTHS,
  exceedsMaxLength
} from '../constants/siteFieldLimits.js'
import { isOfferedCountry } from '../data/countries.js'

// The add-overseas-site wizard's "where is it" rules, shared so the same checks
// run on the location step and on every check that a site's saved answers are
// complete (RA-597). Moved out of the site-location controller unchanged.

const MIN_LATITUDE = -90
const MAX_LATITUDE = 90
const MIN_LONGITUDE = -180
const MAX_LONGITUDE = 180
const MIN_COORDINATE_DECIMAL_PLACES = 4
// RA-580-2: 4 dp is the required minimum accuracy. RA-914: anything past
// 10 dp (old saved data, values pasted from maps) is cut off, never refused.
const MAX_COORDINATE_DECIMAL_PLACES = 10
const COORDINATE_NUMBER_PATTERN = /^-?\d+(\.\d+)?$/
// RA-917: a place name needs at least one letter; anything else real town
// names carry (digits, full stops, brackets, curly apostrophes, e.g.
// "Cergy Cedex 2", "St. Gallen", "Frankfurt (Oder)", "’s-Hertogenbosch") is
// allowed. The 100-character maximum is the length rule below.
const TOWN_OR_CITY_LETTER = /\p{L}/u

function decimalPlaces(value) {
  const pointIndex = value.indexOf('.')
  return pointIndex === -1 ? 0 : value.length - pointIndex - 1
}

function splitCoordinateParts(trimmed) {
  const parts = trimmed.split(',')
  if (parts.length !== 2) {
    return null
  }
  return [parts[0].trim(), parts[1].trim()]
}

function coordinateRangeError(lat, lng) {
  if (lat < MIN_LATITUDE || lat > MAX_LATITUDE) {
    return 'latRange'
  }
  if (lng < MIN_LONGITUDE || lng > MAX_LONGITUDE) {
    return 'lngRange'
  }
  return null
}

function coordinatePrecisionError(latRaw, lngRaw) {
  const hasAllowedPrecision =
    decimalPlaces(latRaw) >= MIN_COORDINATE_DECIMAL_PLACES &&
    decimalPlaces(lngRaw) >= MIN_COORDINATE_DECIMAL_PLACES
  return hasAllowedPrecision ? null : 'precision'
}

function numericCoordinateParts(raw) {
  const parts = splitCoordinateParts((raw ?? '').trim())
  if (!parts?.every((part) => COORDINATE_NUMBER_PATTERN.test(part))) {
    return null
  }
  return parts
}

function truncateDecimalPlaces(value) {
  const pointIndex = value.indexOf('.')
  return pointIndex === -1
    ? value
    : value.slice(0, pointIndex + 1 + MAX_COORDINATE_DECIMAL_PLACES)
}

/**
 * RA-914: coordinates with more than 10 decimal places, cut (not rounded) to
 * 10 and rebuilt as "lat, lng", e.g. "51.12345678901234,-0.1" becomes
 * "51.1234567890, -0.1". Anything else, including text that isn't a pair of
 * numbers, comes back unchanged for the validation to judge.
 *
 * @param {string} raw
 * @returns {string}
 */
export function trimCoordinates(raw) {
  const parts = numericCoordinateParts(raw)
  if (
    !parts?.some((part) => decimalPlaces(part) > MAX_COORDINATE_DECIMAL_PLACES)
  ) {
    return raw
  }
  return parts.map(truncateDecimalPlaces).join(', ')
}

function parseCoordinates(raw) {
  const parts = numericCoordinateParts(raw)
  if (!parts) {
    return { valid: false, error: 'invalid' }
  }

  const [latRaw, lngRaw] = parts

  const rangeError = coordinateRangeError(
    Number.parseFloat(latRaw),
    Number.parseFloat(lngRaw)
  )
  if (rangeError) {
    return { valid: false, error: rangeError }
  }

  const precisionError = coordinatePrecisionError(latRaw, lngRaw)
  if (precisionError) {
    return { valid: false, error: precisionError }
  }

  return { valid: true }
}

const COORDINATES_ERROR_KEYS = {
  latRange: 'coordinatesLatRange',
  lngRange: 'coordinatesLngRange',
  precision: 'coordinatesPrecision',
  invalid: 'coordinatesInvalid'
}

// RA-468: mirrors validateCoordinates below — sequential early returns
// rather than if/else-if, so a third rule (after "required") slots in
// without the branch nesting Sonar's complexity/S126 rules flag.
function validateTownOrCity(t, townOrCity) {
  if (!townOrCity) {
    return t('pages.addOverseasSite.siteLocation.validation.townOrCityRequired')
  }
  if (!TOWN_OR_CITY_LETTER.test(townOrCity)) {
    return t('pages.addOverseasSite.siteLocation.validation.townOrCityInvalid')
  }
  return null
}

function validateRequiredAddressFields(t, fields) {
  const errors = {}
  if (!fields.addressLine1) {
    errors.addressLine1 = t(
      'pages.addOverseasSite.siteLocation.validation.addressLine1Required'
    )
  }
  const townOrCityError = validateTownOrCity(t, fields.townOrCity)
  if (townOrCityError) {
    errors.townOrCity = townOrCityError
  }
  return errors
}

function validateRequiredFields(t, fields) {
  const errors = validateRequiredAddressFields(t, fields)
  if (!fields.country) {
    errors.country = t(
      'pages.addOverseasSite.siteLocation.validation.countryRequired'
    )
  }
  return errors
}

function validateCoordinates(t, coordinates) {
  if (!coordinates) {
    return t(
      'pages.addOverseasSite.siteLocation.validation.coordinatesRequired'
    )
  }

  const coordResult = parseCoordinates(coordinates)
  if (coordResult.valid) {
    return null
  }

  const key = COORDINATES_ERROR_KEYS[coordResult.error]
  return t(`pages.addOverseasSite.siteLocation.validation.${key}`)
}

// RA-620: only the fields sent to the backend - stateOrRegion and postcode are
// collected on this page but are not part of the overseas site payload.
const MAX_LENGTH_RULES = [
  ['addressLine1', SITE_FIELD_MAX_LENGTHS.addressLine, 'addressLine1TooLong'],
  ['addressLine2', SITE_FIELD_MAX_LENGTHS.addressLine, 'addressLine2TooLong'],
  ['townOrCity', SITE_FIELD_MAX_LENGTHS.townOrCity, 'townOrCityTooLong'],
  ['country', SITE_FIELD_MAX_LENGTHS.country, 'countryTooLong']
]

function addMaxLengthErrors(t, fields, errors) {
  for (const [field, maxLength, key] of MAX_LENGTH_RULES) {
    if (!errors[field] && exceedsMaxLength(fields[field], maxLength)) {
      errors[field] = t(`pages.addOverseasSite.siteLocation.validation.${key}`)
    }
  }
}

/**
 * RA-682: the address lines alone, for a change to an accredited ORS, whose
 * country and coordinates can't change.
 */
export function validateSiteAddressFields(t, fields) {
  const errors = validateRequiredAddressFields(t, fields)
  addMaxLengthErrors(t, fields, errors)
  return errors
}

export function validateSiteLocationFields(t, fields) {
  const errors = validateRequiredFields(t, fields)
  addMaxLengthErrors(t, fields, errors)
  const coordinatesError = validateCoordinates(t, fields.coordinates)
  if (coordinatesError) {
    errors.coordinates = coordinatesError
  }
  return errors
}

/**
 * RA-916: the location step's rules where the country is picked from the
 * select. A country it didn't offer (one typed in, not listed and not the
 * site's own saved one) counts as none picked.
 *
 * @param {Function} t
 * @param {object} fields - the posted fields
 * @param {string | null | undefined} savedCountry - the site's saved country
 */
export function validateSiteLocationForm(t, fields, savedCountry) {
  const errors = validateSiteLocationFields(t, fields)
  if (!errors.country && !isOfferedCountry(fields.country, savedCountry)) {
    errors.country = t(
      'pages.addOverseasSite.siteLocation.validation.countryRequired'
    )
  }
  return errors
}
