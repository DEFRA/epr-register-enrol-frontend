import { manageCaption } from '../../manage/helpers/manage-page.js'
import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { accreditationApiService } from '../../common/helpers/accreditationApiService.js'
import {
  buildInYearOrsPaymentDetails,
  resolveNation,
  resolveRegulatorContact
} from '../../common/helpers/paymentDetails.js'
import {
  isCharged,
  paymentReferenceFor,
  submittedRequest
} from './controller.js'
import { loadPaymentView, onSubmittedApplication } from './payment-route.js'
import {
  cancelOpenCardPayment,
  paymentStatus,
  regulatorTakesCard
} from './pay-controller.js'
import {
  cameFromQuery,
  manageUrl,
  submittedApplicationPaymentReturnUrl,
  submittedApplicationPayUrl,
  submittedApplicationResumePayUrl,
  submittedApplicationUrl
} from '../../manage/helpers/manage-urls.js'

const BANK_TRANSFER_VIEW = 'accreditation/manage-overseas-sites/bank-transfer'

// Whether the regulator takes card is all this page needs from the payment
// status, so there's no need to ask GOV.UK Pay about an open card attempt.
const DONT_VERIFY_WITH_GOV_UK_PAY = false

// Back to where the operator chose bank transfer: the first "How would you
// like to pay?", the page GOV.UK Pay returned to, or (from the application
// page, and by default) the resumed choice. RA-932: with no card to choose,
// the resumed choice goes straight here, so by default Back goes to the
// application instead.
function bankTransferBackLink(keys, requestId, cameFrom, takesCard) {
  const { params, currentLocale } = keys
  if (cameFrom.returnToken) {
    return submittedApplicationPaymentReturnUrl(
      params,
      requestId,
      cameFrom.returnToken,
      currentLocale
    )
  }
  if (cameFrom.pay) {
    return submittedApplicationPayUrl(params, requestId, currentLocale)
  }
  return takesCard
    ? submittedApplicationResumePayUrl(params, requestId, currentLocale)
    : submittedApplicationUrl(params, requestId, currentLocale)
}

export const bankTransferGetController = onSubmittedApplication(
  async (request, h, keys) => {
    const { t } = getLocaleAndTranslator(request)
    const { view } = await loadPaymentView(keys)
    const submitted = submittedRequest(view, keys.requestId, isCharged)
    if (!submitted) {
      return h.redirect(manageUrl(keys.params, keys.currentLocale))
    }
    // RA-920: every way here (the pay page, GOV.UK Pay's return, the RA-932
    // shortcut, an old link) comes through this GET.
    const refused = await cancelOpenCardPayment(request, h, t, {
      view,
      submitted,
      keys
    })
    if (refused) {
      return refused
    }
    const cameFrom = cameFromQuery(request.query)
    // Only the default Back link depends on whether the regulator takes card.
    const needsStatus = !cameFrom.returnToken && !cameFrom.pay
    const [application, status] = await Promise.all([
      accreditationApiService.getApplication(
        keys.organisationId,
        keys.applicationId
      ),
      needsStatus
        ? paymentStatus(
            request,
            keys,
            submitted.requestId,
            DONT_VERIFY_WITH_GOV_UK_PAY
          )
        : null
    ])
    const nation = resolveNation(application)
    const paymentDetails = buildInYearOrsPaymentDetails(
      application,
      t,
      nation,
      submitted.charge
    )
    // RA-722, Figma V2 "Pay by bank transfer": the regulator's bank details
    // and the reference to quote, back to the choice of how to pay.
    const heading = t('pages.viewPaymentDetails.payByBankTransfer')
    const homeUrl = manageUrl(keys.params, keys.currentLocale)
    return h.view(BANK_TRANSFER_VIEW, {
      pageTitle: heading,
      heading,
      caption: manageCaption(view, t),
      backLink: bankTransferBackLink(
        keys,
        submitted.requestId,
        cameFrom,
        regulatorTakesCard(status)
      ),
      bank: paymentDetails,
      regulatorContact: resolveRegulatorContact(nation),
      paymentReference: paymentReferenceFor(application),
      homeUrl
    })
  }
)
