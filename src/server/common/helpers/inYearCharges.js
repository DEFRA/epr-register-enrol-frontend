import { formatCurrency } from '../../../config/nunjucks/filters/format-currency.js'
import { isTonnageRequest } from '../constants/changeRequests.js'
import { PENCE_PER_POUND } from './paymentDetails.js'

// RA-497: the rows of the in-year charges card (in-year-charges-card), shared
// by the pay page and the tonnage band upgrade review.

const TEXT = 'common.inYearCharges'

export const formatPence = (pence) => formatCurrency(pence / PENCE_PER_POUND)

// Thresholds and fees quoted in text, not charges: they drop the pence on
// whole pounds (£5,000, £100) but keep them otherwise (£100.50).
const wholePoundsFormat = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
  trailingZeroDisplay: 'stripIfInteger'
})

export const formatPenceInText = (pence) =>
  wholePoundsFormat.format(pence / PENCE_PER_POUND)

// Figma 1:7649: a tonnage band upgrade's charge in its parts, as the backend
// worked it out.
export function tonnageChargeRows(t, charge) {
  if (!charge) {
    return []
  }
  return [
    {
      key: 'admin-fee',
      type: t(`${TEXT}.adminFee`),
      charge: formatPence(charge.adminFeePence),
      details: t(`${TEXT}.adminFee`)
    },
    {
      key: 'tonnage-band',
      type: t(`${TEXT}.tonnageBand`),
      charge: formatPence(charge.bandDifferencePence),
      details: t(`${TEXT}.tonnageBandDetails`)
    }
  ]
}

export function adminFeeNotice(t, changeRequest) {
  const adminFeePence = isTonnageRequest(changeRequest)
    ? changeRequest.tonnageBandUpgrade.charge?.adminFeePence
    : null
  return adminFeePence
    ? t(`${TEXT}.adminFeeNotice`, { fee: formatPenceInText(adminFeePence) })
    : null
}
