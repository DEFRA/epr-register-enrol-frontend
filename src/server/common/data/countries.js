export const COUNTRIES = [
  'Afghanistan',
  'Albania',
  'Algeria',
  'Andorra',
  'Angola',
  'Antigua and Barbuda',
  'Argentina',
  'Armenia',
  'Australia',
  'Austria',
  'Azerbaijan',
  'Bahamas',
  'Bahrain',
  'Bangladesh',
  'Barbados',
  'Belarus',
  'Belgium',
  'Belize',
  'Benin',
  'Bhutan',
  'Bolivia',
  'Bosnia and Herzegovina',
  'Botswana',
  'Brazil',
  'Brunei',
  'Bulgaria',
  'Burkina Faso',
  'Burundi',
  'Cabo Verde',
  'Cambodia',
  'Cameroon',
  'Canada',
  'Central African Republic',
  'Chad',
  'Chile',
  'China',
  'Colombia',
  'Comoros',
  'Congo (Democratic Republic)',
  'Congo (Republic)',
  'Costa Rica',
  "Côte d'Ivoire",
  'Croatia',
  'Cuba',
  'Cyprus',
  'Czech Republic',
  'Denmark',
  'Djibouti',
  'Dominica',
  'Dominican Republic',
  'Ecuador',
  'Egypt',
  'El Salvador',
  'Equatorial Guinea',
  'Eritrea',
  'Estonia',
  'Eswatini',
  'Ethiopia',
  'Fiji',
  'Finland',
  'France',
  'Gabon',
  'Gambia',
  'Georgia',
  'Germany',
  'Ghana',
  'Greece',
  'Grenada',
  'Guatemala',
  'Guinea',
  'Guinea-Bissau',
  'Guyana',
  'Haiti',
  'Honduras',
  'Hungary',
  'Iceland',
  'India',
  'Indonesia',
  'Iran',
  'Iraq',
  'Ireland',
  'Israel',
  'Italy',
  'Jamaica',
  'Japan',
  'Jordan',
  'Kazakhstan',
  'Kenya',
  'Kiribati',
  'Kosovo',
  'Kuwait',
  'Kyrgyzstan',
  'Laos',
  'Latvia',
  'Lebanon',
  'Lesotho',
  'Liberia',
  'Libya',
  'Liechtenstein',
  'Lithuania',
  'Luxembourg',
  'Madagascar',
  'Malawi',
  'Malaysia',
  'Maldives',
  'Mali',
  'Malta',
  'Marshall Islands',
  'Mauritania',
  'Mauritius',
  'Mexico',
  'Micronesia',
  'Moldova',
  'Monaco',
  'Mongolia',
  'Montenegro',
  'Morocco',
  'Mozambique',
  'Myanmar',
  'Namibia',
  'Nauru',
  'Nepal',
  'Netherlands',
  'New Zealand',
  'Nicaragua',
  'Niger',
  'Nigeria',
  'North Korea',
  'North Macedonia',
  'Norway',
  'Oman',
  'Pakistan',
  'Palau',
  'Palestine',
  'Panama',
  'Papua New Guinea',
  'Paraguay',
  'Peru',
  'Philippines',
  'Poland',
  'Portugal',
  'Qatar',
  'Romania',
  'Russia',
  'Rwanda',
  'Saint Kitts and Nevis',
  'Saint Lucia',
  'Saint Vincent and the Grenadines',
  'Samoa',
  'San Marino',
  'Sao Tome and Principe',
  'Saudi Arabia',
  'Senegal',
  'Serbia',
  'Seychelles',
  'Sierra Leone',
  'Singapore',
  'Slovakia',
  'Slovenia',
  'Solomon Islands',
  'Somalia',
  'South Africa',
  'South Korea',
  'South Sudan',
  'Spain',
  'Sri Lanka',
  'Sudan',
  'Suriname',
  'Sweden',
  'Switzerland',
  'Syria',
  'Taiwan',
  'Tajikistan',
  'Tanzania',
  'Thailand',
  'Timor-Leste',
  'Togo',
  'Tonga',
  'Trinidad and Tobago',
  'Tunisia',
  'Turkey',
  'Turkmenistan',
  'Tuvalu',
  'Uganda',
  'Ukraine',
  'United Arab Emirates',
  'United States',
  'Uruguay',
  'Uzbekistan',
  'Vanuatu',
  'Vatican City',
  'Venezuela',
  'Vietnam',
  'Yemen',
  'Zambia',
  'Zimbabwe'
]

// RA-916: names carried-over sites use for a country our list spells
// differently, keyed by their normalised form.
const COUNTRY_ALIASES = Object.freeze({
  turkiye: 'Turkey',
  czechia: 'Czech Republic'
})

const normaliseCountry = (name) =>
  name.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()

const COUNTRIES_BY_NORMALISED_NAME = new Map(
  COUNTRIES.map((country) => [normaliseCountry(country), country])
)

/**
 * RA-916: the country select's options and the one to select for a saved
 * country, matched to the list ignoring case and accents, or through a known
 * alternative name. A carried-over country the list doesn't have is added as
 * an extra option, so the site can still be saved as it is.
 *
 * The saved country is offered too, so after a refused entry the site can
 * still be put back to its own unlisted country.
 *
 * @param {string | null | undefined} value
 * @param {string | null | undefined} [savedCountry]
 * @returns {{countries: string[], selected: string}}
 */
export function countrySelectOptions(value, savedCountry) {
  const { selected, countries } = optionsFor(value)
  return {
    countries: [
      ...new Set([...countries, ...optionsFor(savedCountry).countries])
    ],
    selected
  }
}

function optionsFor(value) {
  const name = (value ?? '').trim()
  if (!name) {
    return { countries: COUNTRIES, selected: '' }
  }
  const key = normaliseCountry(name)
  const listed =
    COUNTRIES_BY_NORMALISED_NAME.get(key) ?? COUNTRY_ALIASES[key] ?? null
  return listed
    ? { countries: COUNTRIES, selected: listed }
    : { countries: [...COUNTRIES, name], selected: name }
}

// RA-916: a typed-in country isn't accepted, but the site's own saved
// unlisted country stays saveable.
export function isOfferedCountry(country, savedCountry) {
  return countrySelectOptions(savedCountry).countries.includes(country)
}
