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
  loadView,
  paymentReferenceFor,
  redirectToManageSites,
  submittedRequest
} from './controller.js'
import { organisationIdFrom } from './session.js'
import {
  cameFromQuery,
  manageDashboardUrl,
  paymentReturnUrl,
  payUrl,
  resumePayUrl
} from './urls.js'

const BANK_TRANSFER_VIEW = 'accreditation/manage-overseas-sites/bank-transfer'

// Back to where the operator chose bank transfer: the first "How would you
// like to pay?", the page GOV.UK Pay returned to, or (from the application
// page, and by default) the resumed choice. Sent here straight from the
// declaration, there is no choice to go back to, so the dashboard.
function bankTransferBackLink(applicationId, requestId, cameFrom, homeUrl) {
  if (cameFrom.submitted) {
    return homeUrl
  }
  if (cameFrom.returnToken) {
    return paymentReturnUrl(applicationId, cameFrom.returnToken)
  }
  return cameFrom.pay
    ? payUrl(applicationId, requestId)
    : resumePayUrl(applicationId, requestId)
}

export const paymentGetController = {
  async handler(request, h) {
    const { t, currentLocale } = getLocaleAndTranslator(request)
    const { applicationId } = request.params
    const organisationId = organisationIdFrom(request)
    const view = await loadView(request)
    const submitted = submittedRequest(view, request.query?.request, isCharged)
    if (!submitted) {
      return redirectToManageSites(request, h, view)
    }
    const application = await accreditationApiService.getApplication(
      organisationId,
      applicationId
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
    const homeUrl = manageDashboardUrl(view, currentLocale)
    return h.view(BANK_TRANSFER_VIEW, {
      pageTitle: heading,
      heading,
      caption: manageCaption(view, t),
      backLink: bankTransferBackLink(
        applicationId,
        submitted.requestId,
        cameFromQuery(request.query),
        homeUrl
      ),
      bank: paymentDetails,
      regulatorContact: resolveRegulatorContact(nation),
      paymentReference: paymentReferenceFor(application),
      homeUrl
    })
  }
}
