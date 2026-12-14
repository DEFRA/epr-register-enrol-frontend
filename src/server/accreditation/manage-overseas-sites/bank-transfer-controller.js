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
  loadViewFor,
  paymentReferenceFor,
  submittedRequest
} from './controller.js'
import { isNewOrs } from '../../common/constants/changeRequests.js'
import { onSubmittedApplication, redirectToSites } from './payment-route.js'
import {
  cameFromQuery,
  manageUrl,
  submittedApplicationPaymentReturnUrl,
  submittedApplicationPayUrl,
  submittedApplicationResumePayUrl
} from '../../manage/helpers/manage-urls.js'

const BANK_TRANSFER_VIEW = 'accreditation/manage-overseas-sites/bank-transfer'

// Back to where the operator chose bank transfer: the first "How would you
// like to pay?", the page GOV.UK Pay returned to, or (from the application
// page, and by default) the resumed choice. Sent here straight from the
// declaration, there is no choice to go back to, so the dashboard.
function bankTransferBackLink(keys, requestId, cameFrom, homeUrl) {
  const { params, currentLocale } = keys
  if (cameFrom.submitted) {
    return homeUrl
  }
  if (cameFrom.returnToken) {
    return submittedApplicationPaymentReturnUrl(
      params,
      requestId,
      cameFrom.returnToken,
      currentLocale
    )
  }
  return cameFrom.pay
    ? submittedApplicationPayUrl(params, requestId, currentLocale)
    : submittedApplicationResumePayUrl(params, requestId, currentLocale)
}

export const bankTransferGetController = onSubmittedApplication(
  async (request, h, keys) => {
    const { t } = getLocaleAndTranslator(request)
    const view = await loadViewFor(keys.organisationId, keys.applicationId)
    const submitted = submittedRequest(view, keys.requestId, isCharged)
    if (!submitted) {
      return redirectToSites(h, keys)
    }
    const application = await accreditationApiService.getApplication(
      keys.organisationId,
      keys.applicationId
    )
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
        cameFromQuery(request.query),
        homeUrl
      ),
      bank: paymentDetails,
      regulatorContact: resolveRegulatorContact(nation),
      paymentReference: paymentReferenceFor(application),
      hasNewOrs: submitted.sites.some(isNewOrs),
      homeUrl
    })
  }
)
