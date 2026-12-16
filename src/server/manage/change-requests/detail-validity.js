import { formatDate } from '../../../config/nunjucks/filters/format-date.js'
import {
  ITEM_STATUSES,
  isOrsWithdrawal
} from '../../common/constants/changeRequests.js'
import { endOfYear } from '../../common/helpers/currentYear.js'

const DATE_FORMAT = 'd MMM yyyy'

export function dateOr(value, fallback, currentLocale) {
  return value ? formatDate(value, DATE_FORMAT, currentLocale) : fallback
}

/**
 * RA-697: a granted item applies from its approval date to the end of the
 * compliance year; a withdrawn one until its withdrawal. Anything else is
 * not in effect, whatever dates it carries.
 */
export function validity(item, year, notApplicable, currentLocale) {
  // RA-676 AC03: a granted withdrawal starts nothing; the ORS is accredited up
  // to and including the date the caseworker entered. RA-812: the backend keeps
  // it as the item's validTo; an item granted before that holds it as its validFrom.
  if (isOrsWithdrawal(item)) {
    return {
      validFrom: notApplicable,
      validTo:
        item.status === ITEM_STATUSES.approved
          ? dateOr(item.validTo ?? item.validFrom, notApplicable, currentLocale)
          : notApplicable
    }
  }
  const until = {
    [ITEM_STATUSES.approved]: endOfYear(year),
    [ITEM_STATUSES.withdrawn]: item.withdrawnAt
  }[item.status]
  if (!until) {
    return { validFrom: notApplicable, validTo: notApplicable }
  }
  return {
    validFrom: dateOr(item.validFrom, notApplicable, currentLocale),
    validTo: dateOr(until, notApplicable, currentLocale)
  }
}
