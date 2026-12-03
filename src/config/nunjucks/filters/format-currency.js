export function formatCurrency(value, locale = 'en-GB', currency = 'GBP') {
  const formatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency
  })

  return formatter.format(value)
}

// RA-717 (Figma): charges in whole pounds drop the pence, e.g. £984, not
// £984.00. Any pence still show.
export function formatPounds(value, locale = 'en-GB', currency = 'GBP') {
  const fractionDigits = Number.isInteger(Number(value)) ? 0 : 2
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits
  }).format(value)
}
