import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { accreditationApiService } from '../../common/helpers/accreditationApiService.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { NATIONS } from '../../common/helpers/nation-from-postcode.js'
import {
  PENCE_PER_POUND,
  resolveNation
} from '../../common/helpers/paymentDetails.js'
import {
  isCharged,
  loadView,
  organisationIdFrom,
  redirectToManageSites,
  submittedRequest
} from './controller.js'
import { manageSitesUrl, paymentUrl, payUrl } from './urls.js'

// RA-834 spike: after the declaration the request is already with the
// regulator; this page asks how to pay (Figma: "In year change application
// submitted" / "Further action needed"). Card goes to GOV.UK Pay through the
// backend; bank transfer goes to the existing bank details page.

const VIEWS = {
  pay: 'accreditation/manage-overseas-sites/pay',
  success: 'accreditation/manage-overseas-sites/payment-success',
  notCompleted: 'accreditation/manage-overseas-sites/payment-not-completed'
}

const PAY_METHODS = { card: 'card', bankTransfer: 'bank-transfer' }

// EA and NRW only, up to £5,000 (the backend checks both too).
const CARD_NATIONS = new Set([NATIONS.ENGLAND, NATIONS.WALES])
const CARD_LIMIT_PENCE = 500000

async function loadPayContext(request) {
  const { applicationId } = request.params
  const organisationId = organisationIdFrom(request)
  const view = await loadView(request)
  const submitted = submittedRequest(view, request.query?.request, isCharged)
  if (!submitted) {
    return { view, submitted: null }
  }
  const application = await accreditationApiService.getApplication(
    organisationId,
    applicationId
  )
  const nation = resolveNation(application)
  const totalPence = submitted.charge.totalPence
  const regulatorAllowsCard = CARD_NATIONS.has(nation)
  const withinLimit = totalPence <= CARD_LIMIT_PENCE
  return {
    view,
    submitted,
    organisationId,
    cardAllowed: regulatorAllowsCard && withinLimit,
    regulatorAllowsCard,
    withinLimit
  }
}

function payViewData(t, currentLocale, ctx, extra = {}) {
  const { applicationId } = ctx
  const { submitted } = ctx
  const references = (submitted.sites ?? [])
    .map((site) => site.caseManagementReference)
    .filter(Boolean)
  let cardMessage = null
  if (!ctx.regulatorAllowsCard) {
    cardMessage = t('pages.manageOverseasSites.pay.cardNotAvailable')
  } else if (!ctx.withinLimit) {
    cardMessage = t('pages.manageOverseasSites.pay.overLimit', {
      limit: '£5,000.00'
    })
  }
  return {
    pageTitle: t('pages.manageOverseasSites.pay.title'),
    references,
    chargeableSites: submitted.charge.chargeableSites,
    perSite: submitted.charge.chargePerSitePence / PENCE_PER_POUND,
    total: submitted.charge.totalPence / PENCE_PER_POUND,
    cardAllowed: ctx.cardAllowed,
    cardMessage,
    requestId: submitted.requestId,
    homeUrl: manageSitesUrl(ctx.view, currentLocale),
    bankTransferUrl: paymentUrl(applicationId, submitted.requestId),
    ...extra
  }
}

export const payGetController = {
  async handler(request, h) {
    const { t, currentLocale } = getLocaleAndTranslator(request)
    const ctx = await loadPayContext(request)
    if (!ctx.submitted) {
      return redirectToManageSites(request, h, ctx.view)
    }
    return h.view(
      VIEWS.pay,
      payViewData(t, currentLocale, {
        ...ctx,
        applicationId: request.params.applicationId
      })
    )
  }
}

const CREATE_ERRORS = {
  [statusCodes.conflict]: 'pages.manageOverseasSites.pay.inProgress',
  [statusCodes.unprocessableEntity]:
    'pages.manageOverseasSites.pay.cardNotAvailable'
}

export const payPostController = {
  async handler(request, h) {
    const { t, currentLocale } = getLocaleAndTranslator(request)
    const { applicationId } = request.params
    const payload = request.payload ?? {}
    const ctx = await loadPayContext(request)
    if (!ctx.submitted) {
      return redirectToManageSites(request, h, ctx.view)
    }
    const data = (extra) =>
      payViewData(t, currentLocale, { ...ctx, applicationId }, extra)

    if (payload.submitAction === 'payLater') {
      return h.redirect(manageSitesUrl(ctx.view, currentLocale))
    }
    const method = ctx.cardAllowed
      ? payload.payMethod
      : PAY_METHODS.bankTransfer
    if (method === PAY_METHODS.bankTransfer) {
      return h.redirect(paymentUrl(applicationId, ctx.submitted.requestId))
    }
    if (method !== PAY_METHODS.card) {
      return h
        .view(
          VIEWS.pay,
          data({ error: t('pages.manageOverseasSites.pay.chooseMethod') })
        )
        .code(statusCodes.badRequest)
    }

    try {
      const { nextUrl } = await accreditationChangesService.createPayment(
        ctx.organisationId,
        applicationId,
        ctx.submitted.requestId
      )
      return h.redirect(nextUrl)
    } catch (err) {
      const key =
        CREATE_ERRORS[err.status] ??
        'pages.manageOverseasSites.pay.couldNotStart'
      if (!CREATE_ERRORS[err.status]) {
        logStructuredError(
          request.logger,
          err,
          { applicationId },
          'Error starting a GOV.UK Pay payment'
        )
      }
      return h
        .view(VIEWS.pay, data({ error: t(key) }))
        .code(err.status ?? statusCodes.internalServerError)
    }
  }
}

// GOV.UK Pay sends the operator back here. The URL carries only our token: the
// backend asks GOV.UK Pay what happened and answers with the outcome.
export const paymentReturnController = {
  async handler(request, h) {
    const { t, currentLocale } = getLocaleAndTranslator(request)
    const { applicationId, token } = request.params
    const organisationId = organisationIdFrom(request)
    let payment
    try {
      payment = await accreditationChangesService.getPayment(
        organisationId,
        applicationId,
        token
      )
    } catch (err) {
      if (err.status === statusCodes.notFound) {
        return redirectToManageSites(request, h)
      }
      throw err
    }
    const view = await loadView(request)
    const homeUrl = manageSitesUrl(view, currentLocale)
    if (payment.paid) {
      return h.view(VIEWS.success, {
        pageTitle: t('pages.manageOverseasSites.paymentReturn.successTitle'),
        payment,
        total: payment.amountPence / PENCE_PER_POUND,
        paidTo: t(
          `pages.manageOverseasSites.paymentReturn.regulators.${payment.regulatorCode}`
        ),
        homeUrl
      })
    }
    return h.view(VIEWS.notCompleted, {
      pageTitle: t('pages.manageOverseasSites.paymentReturn.notCompletedTitle'),
      payment,
      tryAgainUrl: payUrl(applicationId),
      homeUrl
    })
  }
}
