import { format } from 'date-fns/format'
import { isDate } from 'date-fns/isDate'
import { parseISO } from 'date-fns/parseISO'
import { cy } from 'date-fns/locale/cy'

export function formatDate(
  value,
  formattedDateStr = 'EEE do MMMM yyyy',
  currentLocale = 'en'
) {
  if (value == null) {
    return ''
  }
  const date = isDate(value) ? value : parseISO(value)

  return format(
    date,
    formattedDateStr,
    currentLocale === 'cy' ? { locale: cy } : undefined
  )
}
