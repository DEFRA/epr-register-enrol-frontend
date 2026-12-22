import Boom from '@hapi/boom'

import { manageCaption } from '../../manage/helpers/manage-page.js'
import { materialDisplayName } from '../../common/helpers/materialDisplayName.js'
import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import { PAYMENT_STATES } from '../../common/constants/paymentStates.js'
import { isTonnageRequest } from '../../common/constants/changeRequests.js'
import {
  adminFeeNotice,
  formatPence,
  formatPenceInText,
  tonnageChargeRows
} from '../../common/helpers/inYearCharges.js'
import { isCharged, submittedRequest } from './controller.js'
import { loadPaymentView, onSubmittedApplication } from './payment-route.js'
import {
  manageUrl,
  submittedApplicationBankTransferUrl,
  submittedApplicationUrl
} from '../../manage/helpers/manage-urls.js'

// RA-718: after the declaration the request is already with the regulator;
// this page asks how to pay (Figma: "Change application submitted" /
// "Further action needed"). Card goes to GOV.UK Pay through the backend; bank
// transfer goes to the Pay by bank transfer page.

export const VIEWS = {
  pay: 'accreditation/manage-overseas-sites/pay',
  success: 'accreditation/manage-overseas-sites/payment-success',
  notCompleted: 'accreditation/manage-overseas-sites/payment-not-completed',
  application: 'accreditation/manage-overseas-sites/application',
  summary: 'accreditation/manage-overseas-sites/payment-summary',
  notice: 'accreditation/manage-overseas-sites/payment-notice'
}

const PAY_METHODS = { card: 'card', bankTransfer: 'bank-transfer' }

const CARD_NOT_AVAILABLE = 'pages.manageOverseasSites.pay.cardNotAvailable'
const OVER_LIMIT = 'pages.manageOverseasSites.pay.overLimit'
const IN_PROGRESS = 'pages.manageOverseasSites.pay.inProgress'
const ALREADY_PAID = 'pages.manageOverseasSites.pay.alreadyPaid'
const PAYING_BY_BANK_TRANSFER =
  'pages.manageOverseasSites.pay.payingByBankTransfer'
export const STATUS_UNKNOWN = 'pages.manageOverseasSites.pay.statusUnknown'

// The problem titles the backend sends, so a refusal says why.
const CREATE_ERRORS = {
  'already-paid': ALREADY_PAID,
  'payment-in-progress': IN_PROGRESS,
  'payment-status-unknown': STATUS_UNKNOWN,
  'paying-by-bank-transfer': PAYING_BY_BANK_TRANSFER,
  'card-not-available': CARD_NOT_AVAILABLE,
  'over-card-limit': OVER_LIMIT
}
const CREATE_ERRORS_BY_STATUS = {
  [statusCodes.conflict]: IN_PROGRESS,
  [statusCodes.unprocessableEntity]: CARD_NOT_AVAILABLE
}

const COULD_NOT_START = 'pages.manageOverseasSites.pay.couldNotStart'

// Where GOV.UK Pay takes card details. The backend's nextUrl is only followed
// there, so a wrong or tampered one never becomes an open redirect.
export const GOV_UK_PAY_CARD_ORIGIN = 'https://card.payments.service.gov.uk'

function isGovUkPayUrl(url) {
  try {
    return new URL(url).origin === GOV_UK_PAY_CARD_ORIGIN
  } catch {
    return false
  }
}

function problemTitle(err) {
  try {
    return JSON.parse(err.response ?? '{}').title ?? null
  } catch {
    return null
  }
}

// Why the backend refused a payment call: by its problem title, else by its
// status. Null when it doesn't say.
function refusalKey(err) {
  return (
    CREATE_ERRORS[problemTitle(err)] ??
    CREATE_ERRORS_BY_STATUS[err.status] ??
    null
  )
}

/**
 * RA-777 AC07, AC08: the request's payment status. A status the backend can't
 * give is Unknown, so no payment is offered until it can be confirmed.
 */
export async function paymentStatus(request, keys, requestId, verify) {
  try {
    return await accreditationChangesService.getRequestPaymentStatus(
      keys.organisationId,
      keys.applicationId,
      requestId,
      { verify }
    )
  } catch (err) {
    logStructuredError(
      request.logger,
      err,
      { applicationId: keys.applicationId, requestId },
      'Error reading the payment status'
    )
    return { state: PAYMENT_STATES.unknown, items: [] }
  }
}

/**
 * RA-932: whether the request's regulator takes card payments at all (EA and
 * NRW, while GOV.UK Pay is switched on), whatever the amount. The backend
 * decides; a status it can't give takes none.
 */
export function regulatorTakesCard(status) {
  return status?.cardAvailable === true
}

async function loadPayContext(request, keys) {
  const { view } = await loadPaymentView(keys)
  const submitted = submittedRequest(view, keys.requestId, isCharged)
  if (!submitted) {
    return { view, submitted: null }
  }
  const status = await paymentStatus(request, keys, submitted.requestId, true)
  // What the backend will charge: the request's charged sites, less any the
  // regulator has refused or withdrawn. The submitted charge only when the
  // status couldn't be read (and then no payment is offered anyway).
  const charged = status.chargedPence !== undefined
  const totalPence = charged ? status.chargedPence : submitted.charge.totalPence
  const chargeableSites = charged
    ? status.items.length
    : submitted.charge.chargeableSites
  // RA-718 AC04, AC05: the backend's regulator rule and configured limit, the
  // ones it enforces. With no status, no card payment is offered.
  const cardLimitPence = status.cardLimitPence ?? 0
  const regulatorAllowsCard = regulatorTakesCard(status)
  const withinLimit = totalPence <= cardLimitPence
  return {
    view,
    submitted,
    status,
    keys,
    totalPence,
    chargeableSites,
    cardLimitPence,
    cardAllowed: regulatorAllowsCard && withinLimit,
    regulatorAllowsCard,
    withinLimit
  }
}

// Why card is not offered, when it isn't. RA-900: a regulator that takes no
// card payments gets no message: the page just goes on to bank transfer.
function cardMessageFor(t, ctx) {
  if (!ctx.regulatorAllowsCard) {
    return null
  } else if (!ctx.withinLimit) {
    return t(OVER_LIMIT, {
      limit: formatPenceInText(ctx.cardLimitPence)
    })
  } else {
    return null
  }
}

// RA-895: a submission is known by its submission reference, even with a single item.
function submittedReferences(submitted) {
  if (submitted.submissionReference) {
    return [submitted.submissionReference]
  }
  return [...(submitted.sites ?? []), submitted.tonnageBandUpgrade]
    .map((item) => item?.caseManagementReference)
    .filter(Boolean)
}

const PAY_TEXT = 'pages.manageOverseasSites.pay'
function orsChargeRows(t, ctx) {
  const { submitted, view } = ctx
  return [
    {
      key: null,
      type: t(`${PAY_TEXT}.newOrs`),
      charge: formatPence(ctx.totalPence),
      details: t(`${PAY_TEXT}.chargeDetails`, {
        count: ctx.chargeableSites,
        perSite: formatPence(submitted.charge.chargePerSitePence),
        year: view.year,
        material: materialDisplayName(view, t).toLowerCase(),
        accreditationNumber: view.accreditationReference
      })
    }
  ]
}

function chargeRowsFor(t, ctx) {
  return isTonnageRequest(ctx.submitted)
    ? tonnageChargeRows(t, ctx.submitted.tonnageBandUpgrade.charge)
    : orsChargeRows(t, ctx)
}

function payViewData(t, ctx, extra = {}) {
  const { keys, submitted } = ctx
  const { params, currentLocale } = keys
  const references = submittedReferences(submitted)
  const cardMessage = cardMessageFor(t, ctx)
  const title = t(
    ctx.resume
      ? 'pages.manageOverseasSites.pay.howToPay'
      : 'pages.manageOverseasSites.pay.title'
  )
  return {
    // GOV.UK Design System: a page showing an error says so in its title.
    pageTitle: extra.error ? `${t('common.error')}: ${title}` : title,
    resume: ctx.resume,
    caption: manageCaption(ctx.view, t),
    references,
    charges: chargeRowsFor(t, ctx),
    adminFeeNotice: adminFeeNotice(t, submitted),
    total: ctx.totalPence / PENCE_PER_POUND,
    cardAllowed: ctx.cardAllowed,
    cardMessage,
    requestId: submitted.requestId,
    // The first visit is straight after submitting, so there is no going
    // back to the declaration: Back goes to the dashboard (agreed 2 Dec 2026).
    backLink: ctx.resume
      ? submittedApplicationUrl(params, submitted.requestId, currentLocale)
      : manageUrl(params, currentLocale),
    cancelUrl: submittedApplicationUrl(
      params,
      submitted.requestId,
      currentLocale
    ),
    bankTransferUrl: submittedApplicationBankTransferUrl(
      params,
      submitted.requestId,
      currentLocale,
      ctx.resume ? undefined : { pay: true }
    ),
    ...extra
  }
}

function applicationUrlFor(ctx) {
  return submittedApplicationUrl(
    ctx.keys.params,
    ctx.submitted.requestId,
    ctx.keys.currentLocale
  )
}

function noticeView(h, t, ctx, key, applicationUrl) {
  return h.view(VIEWS.notice, {
    pageTitle: t(`${key}Title`),
    heading: t(`${key}Title`),
    body: t(key),
    caption: manageCaption(ctx.view, t),
    backLink: applicationUrl,
    applicationUrl
  })
}

// RA-777 AC04, AC08: a paid request goes to its application, and a status
// that can't be confirmed offers no payment. RA-920: an attempt still open
// (InProgress) is no bar: paying by card again has the backend cancel it.
function statusResponse(h, t, ctx) {
  const { state } = ctx.status
  const applicationUrl = applicationUrlFor(ctx)
  // Paid, or the regulator is recording the operator's bank transfer: nothing
  // more to pay, so the application says where it stands.
  if (
    state === PAYMENT_STATES.paid ||
    state === PAYMENT_STATES.payingByBankTransfer
  ) {
    return h.redirect(applicationUrl)
  }
  if (state === PAYMENT_STATES.unknown) {
    return noticeView(h, t, ctx, STATUS_UNKNOWN, applicationUrl)
  }
  return null
}

export const payGetController = onSubmittedApplication(
  async (request, h, keys) => {
    const { t } = getLocaleAndTranslator(request)
    const ctx = await loadPayContext(request, keys)
    if (!ctx.submitted) {
      return h.redirect(manageUrl(keys.params, keys.currentLocale))
    }
    const stopped = statusResponse(h, t, ctx)
    if (stopped) {
      return stopped
    }
    const resume = Boolean(request.query?.resume)
    // RA-932: back to pay with no card to choose, there is nothing to ask, so
    // straight to bank transfer. The first visit still shows the submitted
    // page (RA-900).
    if (resume && !ctx.regulatorAllowsCard) {
      return h.redirect(
        submittedApplicationBankTransferUrl(
          keys.params,
          ctx.submitted.requestId,
          keys.currentLocale
        )
      )
    }
    return h.view(VIEWS.pay, payViewData(t, { ...ctx, resume }))
  }
)

export const payPostController = onSubmittedApplication(
  async (request, h, keys) => {
    const { t } = getLocaleAndTranslator(request)
    const payload = request.payload ?? {}
    const ctx = await loadPayContext(request, keys)
    if (!ctx.submitted) {
      return h.redirect(manageUrl(keys.params, keys.currentLocale))
    }
    if (payload.submitAction === 'payLater') {
      return h.redirect(manageUrl(keys.params, keys.currentLocale))
    }
    const stopped = statusResponse(h, t, ctx)
    if (stopped) {
      return stopped
    }
    const data = (extra) =>
      payViewData(t, { ...ctx, resume: Boolean(request.query?.resume) }, extra)

    const method = ctx.cardAllowed
      ? payload.payMethod
      : PAY_METHODS.bankTransfer
    if (method === PAY_METHODS.bankTransfer) {
      return h.redirect(
        submittedApplicationBankTransferUrl(
          keys.params,
          ctx.submitted.requestId,
          keys.currentLocale,
          request.query?.resume ? undefined : { pay: true }
        )
      )
    }
    if (method !== PAY_METHODS.card) {
      return h
        .view(
          VIEWS.pay,
          data({ error: t('pages.manageOverseasSites.pay.chooseMethod') })
        )
        .code(statusCodes.badRequest)
    }

    return startCardPayment(request, h, t, ctx, data)
  }
)

// Card: the backend creates the GOV.UK Pay payment and answers with where to
// send the operator; a refusal says why on the page.
async function startCardPayment(request, h, t, ctx, data) {
  const { applicationId } = ctx.keys
  try {
    // GOV.UK Pay's own pages in the operator's language.
    const { nextUrl } = await accreditationChangesService.createPayment(
      ctx.keys.organisationId,
      applicationId,
      ctx.submitted.requestId,
      getLocaleAndTranslator(request).currentLocale
    )
    if (isGovUkPayUrl(nextUrl)) {
      return h.redirect(nextUrl)
    }
    request.logger.error(
      { applicationId, requestId: ctx.submitted.requestId },
      'GOV.UK Pay payment created with a next URL outside GOV.UK Pay'
    )
    return h
      .view(VIEWS.pay, data({ error: t(COULD_NOT_START) }))
      .code(statusCodes.internalServerError)
  } catch (err) {
    const key = refusalKey(err) ?? COULD_NOT_START
    // RA-920: the backend refuses only while GOV.UK Pay is still checking the
    // card of the earlier attempt, so the operator is asked to wait.
    if (key === IN_PROGRESS) {
      return noticeView(h, t, ctx, IN_PROGRESS, applicationUrlFor(ctx)).code(
        statusCodes.conflict
      )
    }
    if (key === COULD_NOT_START) {
      logStructuredError(
        request.logger,
        err,
        { applicationId },
        'Error starting a GOV.UK Pay payment'
      )
    }
    return h
      .view(
        VIEWS.pay,
        data({
          error: t(key, {
            limit: formatPenceInText(ctx.cardLimitPence)
          })
        })
      )
      .code(err.status ?? statusCodes.internalServerError)
  }
}

/**
 * RA-920: choosing bank transfer cancels any unfinished card payment for the
 * request first, so it can't also be paid in an old GOV.UK Pay tab. Null to
 * go on to the bank details; otherwise the page to show instead.
 */
export async function cancelOpenCardPayment(request, h, t, ctx) {
  const { organisationId, applicationId } = ctx.keys
  try {
    await accreditationChangesService.cancelOpenPayment(
      organisationId,
      applicationId,
      ctx.submitted.requestId
    )
    return null
  } catch (err) {
    return cancelRefusedResponse(request, h, t, ctx, err)
  }
}

function cancelRefusedResponse(request, h, t, ctx, err) {
  if (err.status === statusCodes.notFound) {
    throw Boom.notFound()
  }
  const key = refusalKey(err)
  // Fallback for an older backend, which refused with this before cancelling
  // (the current one cancels and returns 204): the bank details still stand.
  if (key === PAYING_BY_BANK_TRANSFER) {
    return null
  }
  const applicationUrl = applicationUrlFor(ctx)
  if (key === ALREADY_PAID) {
    return h.redirect(applicationUrl)
  }
  if (key === IN_PROGRESS) {
    return noticeView(h, t, ctx, IN_PROGRESS, applicationUrl).code(
      statusCodes.conflict
    )
  }
  // Until GOV.UK Pay says the card payment can't be taken, the bank details
  // aren't shown: paying both ways would pay twice.
  if (key !== STATUS_UNKNOWN) {
    logStructuredError(
      request.logger,
      err,
      { applicationId: ctx.keys.applicationId },
      'Error cancelling the open GOV.UK Pay payment for bank transfer'
    )
  }
  return noticeView(h, t, ctx, STATUS_UNKNOWN, applicationUrl).code(
    err.status ?? statusCodes.internalServerError
  )
}
