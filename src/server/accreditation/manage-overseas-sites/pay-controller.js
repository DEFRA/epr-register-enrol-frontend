import { manageCaption } from '../../manage/helpers/manage-page.js'
import { materialDisplayName } from '../../common/helpers/materialDisplayName.js'
import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import { formatPounds } from '../../../config/nunjucks/filters/format-currency.js'
import { PAYMENT_STATES } from '../../common/constants/paymentStates.js'
import {
  isCharged,
  loadView,
  redirectToManageSites,
  submittedRequest
} from './controller.js'
import { organisationIdFrom } from './session.js'
import {
  applicationUrl,
  cameFromQuery,
  changeRequestItemUrlFor,
  manageDashboardUrl,
  manageSitesUrl,
  paymentReturnUrl,
  paymentSummaryUrl,
  paymentUrl,
  resumePayUrl
} from './urls.js'

// RA-718: after the declaration the request is already with the regulator; this page asks how to pay (Figma: "In year change application
// submitted" / "Further action needed"). Card goes to GOV.UK Pay through the
// backend; bank transfer goes to the existing bank details page.

const VIEWS = {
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
const STATUS_UNKNOWN = 'pages.manageOverseasSites.pay.statusUnknown'

// The problem titles the backend sends, so a refusal says why.
const CREATE_ERRORS = {
  'already-paid': 'pages.manageOverseasSites.pay.alreadyPaid',
  'payment-in-progress': IN_PROGRESS,
  'payment-status-unknown': STATUS_UNKNOWN,
  'paying-by-bank-transfer':
    'pages.manageOverseasSites.pay.payingByBankTransfer',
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

/**
 * RA-777 AC07, AC08: the request's payment status. A status the backend can't
 * give is Unknown, so no payment is offered until it can be confirmed.
 */
async function paymentStatus(request, organisationId, requestId, verify) {
  try {
    return await accreditationChangesService.getRequestPaymentStatus(
      organisationId,
      request.params.applicationId,
      requestId,
      { verify }
    )
  } catch (err) {
    logStructuredError(
      request.logger,
      err,
      { applicationId: request.params.applicationId, requestId },
      'Error reading the payment status'
    )
    return { state: PAYMENT_STATES.unknown, items: [] }
  }
}

async function loadPayContext(request) {
  const { applicationId } = request.params
  const organisationId = organisationIdFrom(request)
  const view = await loadView(request)
  const submitted = submittedRequest(view, request.query?.request, isCharged)
  if (!submitted) {
    return { view, submitted: null }
  }
  const status = await paymentStatus(
    request,
    organisationId,
    submitted.requestId,
    true
  )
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
  const regulatorAllowsCard = status.cardAvailable === true
  const withinLimit = totalPence <= cardLimitPence
  return {
    view,
    submitted,
    status,
    organisationId,
    applicationId,
    totalPence,
    chargeableSites,
    cardLimitPence,
    cardAllowed: regulatorAllowsCard && withinLimit,
    regulatorAllowsCard,
    withinLimit
  }
}

// Why card is not offered, when it isn't.
function cardMessageFor(t, ctx) {
  if (!ctx.regulatorAllowsCard) {
    return t(CARD_NOT_AVAILABLE)
  } else if (!ctx.withinLimit) {
    return t(OVER_LIMIT, {
      limit: formatPounds(ctx.cardLimitPence / PENCE_PER_POUND)
    })
  } else {
    return null
  }
}

// Agreed at the 2 Dec 2026 review: a batch is known by the submission
// reference its items share, not by each item's.
function submittedReferences(submitted) {
  const itemReferences = (submitted.sites ?? [])
    .map((site) => site.caseManagementReference)
    .filter(Boolean)
  return itemReferences.length > 1 && submitted.submissionReference
    ? [submitted.submissionReference]
    : itemReferences
}

function payViewData(t, currentLocale, ctx, extra = {}) {
  const { applicationId, submitted } = ctx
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
    chargeableSites: ctx.chargeableSites,
    perSite: submitted.charge.chargePerSitePence / PENCE_PER_POUND,
    total: ctx.totalPence / PENCE_PER_POUND,
    cardAllowed: ctx.cardAllowed,
    cardMessage,
    requestId: submitted.requestId,
    accreditation: {
      year: ctx.view.year,
      material: materialDisplayName(ctx.view, t).toLowerCase(),
      number: ctx.view.accreditationReference
    },
    // The first visit is straight after submitting, so there is no going
    // back to the declaration: Back goes to the dashboard (agreed 2 Dec 2026).
    backLink: ctx.resume
      ? applicationUrl(applicationId, submitted.requestId)
      : manageDashboardUrl(ctx.view, currentLocale),
    cancelUrl: applicationUrl(applicationId, submitted.requestId),
    bankTransferUrl: paymentUrl(
      applicationId,
      submitted.requestId,
      ctx.resume ? undefined : { pay: true }
    ),
    ...extra
  }
}

// RA-777 AC04, AC05, AC08: a paid request goes to its application, and an
// attempt still open or a status that can't be confirmed offers no payment.
function statusResponse(h, t, ctx) {
  const { state } = ctx.status
  const { applicationId, submitted } = ctx
  // Paid, or the regulator is recording the operator's bank transfer: nothing
  // more to pay, so the application says where it stands.
  if (
    state === PAYMENT_STATES.paid ||
    state === PAYMENT_STATES.payingByBankTransfer
  ) {
    return h.redirect(applicationUrl(applicationId, submitted.requestId))
  }
  if (state === PAYMENT_STATES.inProgress || state === PAYMENT_STATES.unknown) {
    const key =
      state === PAYMENT_STATES.inProgress ? 'inProgress' : 'statusUnknown'
    return h.view(VIEWS.notice, {
      pageTitle: t(`pages.manageOverseasSites.pay.${key}Title`),
      heading: t(`pages.manageOverseasSites.pay.${key}Title`),
      body: t(`pages.manageOverseasSites.pay.${key}`),
      caption: manageCaption(ctx.view, t),
      backLink: applicationUrl(applicationId, submitted.requestId),
      applicationUrl: applicationUrl(applicationId, submitted.requestId)
    })
  }
  return null
}

export const payGetController = {
  async handler(request, h) {
    const { t, currentLocale } = getLocaleAndTranslator(request)
    const ctx = await loadPayContext(request)
    if (!ctx.submitted) {
      return redirectToManageSites(request, h, ctx.view)
    }
    const stopped = statusResponse(h, t, ctx)
    if (stopped) {
      return stopped
    }
    return h.view(
      VIEWS.pay,
      payViewData(t, currentLocale, {
        ...ctx,
        resume: Boolean(request.query?.resume)
      })
    )
  }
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
    if (payload.submitAction === 'payLater') {
      return h.redirect(manageSitesUrl(ctx.view, currentLocale))
    }
    const stopped = statusResponse(h, t, ctx)
    if (stopped) {
      return stopped
    }
    const data = (extra) =>
      payViewData(
        t,
        currentLocale,
        { ...ctx, resume: Boolean(request.query?.resume) },
        extra
      )

    const method = ctx.cardAllowed
      ? payload.payMethod
      : PAY_METHODS.bankTransfer
    if (method === PAY_METHODS.bankTransfer) {
      return h.redirect(
        paymentUrl(
          applicationId,
          ctx.submitted.requestId,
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
}

// Card: the backend creates the GOV.UK Pay payment and answers with where to
// send the operator; a refusal says why on the page.
async function startCardPayment(request, h, t, ctx, data) {
  const { applicationId } = request.params
  try {
    // GOV.UK Pay's own pages in the operator's language.
    const { nextUrl } = await accreditationChangesService.createPayment(
      ctx.organisationId,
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
    const key =
      CREATE_ERRORS[problemTitle(err)] ??
      CREATE_ERRORS_BY_STATUS[err.status] ??
      COULD_NOT_START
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
            limit: formatPounds(ctx.cardLimitPence / PENCE_PER_POUND)
          })
        })
      )
      .code(err.status ?? statusCodes.internalServerError)
  }
}

/**
 * RA-776: a site's charge row for the payment summaries: its name, address
 * line 1 and country from the change view, falling back to the payment's own
 * label.
 */
function chargeRows(view, applications) {
  const sites = new Map(
    (view.requests ?? [])
      .flatMap((changeRequest) => changeRequest.sites ?? [])
      .map((site) => [site.itemId, site])
  )
  return applications.map((application) => {
    const site = sites.get(application.itemId)
    const effective = site?.effective ?? {}
    const description = site
      ? [
          effective.siteName ?? site.siteName,
          effective.addressLine1,
          effective.country
        ]
          .filter(Boolean)
          .join(', ')
      : application.label
    return {
      description,
      charge: application.chargePence / PENCE_PER_POUND
    }
  })
}

// RA-776 AC02: the application references the payment covered, on the
// detailed summary only (Figma's success page has none; 2 Dec 2026 review).
function applicationReferences(payment) {
  return (payment.applications ?? [])
    .map((application) => application.applicationReference)
    .filter(Boolean)
}

function paidTo(t, payment) {
  return t(
    `pages.manageOverseasSites.paymentReturn.regulators.${payment.regulatorCode}`
  )
}

// RA-721 (Figma V2): which page an unsuccessful payment shows, by our status.
// Expired (P0020) has no design of its own: nothing was taken and the
// operator can try again, as for a cancellation. Anything else, an error
// included, is "failed".
const FAILED_OUTCOMES = {
  Declined: 'declined',
  CancelledByUser: 'cancelled',
  CancelledByService: 'cancelled',
  Expired: 'cancelled'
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
        paidTo: paidTo(t, payment),
        summaryUrl: paymentSummaryUrl(applicationId, payment.requestId, {
          returnToken: token
        }),
        backLink: applicationUrl(applicationId, payment.requestId),
        homeUrl
      })
    }
    // GOV.UK Pay took the money but the backend couldn't record it against
    // this application (already paid by bank transfer, or an amount that
    // doesn't match): refunded, never "no money has been taken".
    if (payment.moneyTaken) {
      return h.view(VIEWS.notice, {
        pageTitle: t('pages.manageOverseasSites.paymentReturn.notAppliedTitle'),
        heading: t('pages.manageOverseasSites.paymentReturn.notAppliedTitle'),
        body: t('pages.manageOverseasSites.paymentReturn.notAppliedBody'),
        caption: manageCaption(view, t),
        outcome: 'not-applied',
        backLink: applicationUrl(applicationId, payment.requestId),
        applicationUrl: applicationUrl(applicationId, payment.requestId)
      })
    }
    // RA-720 AC09, RA-777 AC08: an attempt GOV.UK Pay couldn't be asked about,
    // or whose state it can't say, may have taken the money, so it is never
    // shown as failed.
    if (!payment.finished || payment.status === PAYMENT_STATES.unknown) {
      return h.view(VIEWS.notice, {
        pageTitle: t('pages.manageOverseasSites.pay.statusUnknownTitle'),
        heading: t('pages.manageOverseasSites.pay.statusUnknownTitle'),
        body: t(STATUS_UNKNOWN),
        caption: manageCaption(view, t),
        backLink: applicationUrl(applicationId, payment.requestId),
        applicationUrl: applicationUrl(applicationId, payment.requestId)
      })
    }
    const outcome = FAILED_OUTCOMES[payment.status] ?? 'failed'
    return h.view(VIEWS.notCompleted, {
      pageTitle: t(`pages.manageOverseasSites.paymentReturn.${outcome}Title`),
      outcome,
      caption: manageCaption(view, t),
      payment,
      backLink: applicationUrl(applicationId, payment.requestId),
      tryAgainUrl: resumePayUrl(applicationId, payment.requestId),
      bankTransferUrl: paymentUrl(applicationId, payment.requestId, {
        returnToken: token
      })
    })
  }
}

async function loadSubmitted(request) {
  const view = await loadView(request)
  const submitted = submittedRequest(view, request.query?.request, isCharged)
  return { view, submitted }
}

/**
 * RA-777 AC02, AC03, RA-776 AC04: a submitted in year change application
 * (Figma: "In year change application"): its charged sites and, while a
 * charge is owed, the way back to paying it; once paid by card, the way to its
 * payment summary.
 */
export const applicationGetController = {
  async handler(request, h) {
    const { t, currentLocale } = getLocaleAndTranslator(request)
    const { applicationId } = request.params
    const { view, submitted } = await loadSubmitted(request)
    if (!submitted) {
      return redirectToManageSites(request, h, view)
    }
    // Verified, so an attempt the operator abandoned shows as outstanding
    // again once GOV.UK Pay has expired it.
    const status = await paymentStatus(
      request,
      organisationIdFrom(request),
      submitted.requestId,
      true
    )
    const paidItems = new Map(
      (status.items ?? []).map((item) => [item.itemId, item])
    )
    const rows = (submitted.sites ?? []).map((site) => {
      const effective = site.effective ?? {}
      const item = paidItems.get(site.itemId)
      return {
        name: site.orsId ? `${site.siteName} (${site.orsId})` : site.siteName,
        address: [effective.addressLine1, effective.country]
          .filter(Boolean)
          .join(', '),
        typeLabel: t(
          site.changeType === 'update-overseas-site'
            ? 'pages.manageOverseasSites.application.updateOrs'
            : 'pages.manageOverseasSites.pay.newOrs'
        ),
        charge: (item?.chargePence ?? 0) / PENCE_PER_POUND,
        viewUrl: site.itemId
          ? changeRequestItemUrlFor(view, site.itemId, currentLocale)
          : null
      }
    })
    const heading = t('pages.manageOverseasSites.application.heading')
    // Figma (Returning to pay later): back to the dashboard it is reached from.
    return h.view(VIEWS.application, {
      pageTitle: heading,
      heading,
      backLink: manageDashboardUrl(view, currentLocale),
      caption: manageCaption(view, t),
      state: status.state,
      states: PAYMENT_STATES,
      rows,
      total: (status.chargedPence ?? 0) / PENCE_PER_POUND,
      payUrl: resumePayUrl(applicationId, submitted.requestId),
      summaryUrl: status.cardPayment
        ? paymentSummaryUrl(applicationId, submitted.requestId)
        : null,
      homeUrl: manageSitesUrl(view, currentLocale)
    })
  }
}

/**
 * RA-776 (Figma: "Payment summary"): the card payment and each charge it
 * covered, to print or save. Only a confirmed card payment has one.
 */
export const paymentSummaryGetController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const { applicationId } = request.params
    const { view, submitted } = await loadSubmitted(request)
    if (!submitted) {
      return redirectToManageSites(request, h, view)
    }
    const status = await paymentStatus(
      request,
      organisationIdFrom(request),
      submitted.requestId,
      false
    )
    const payment = status.cardPayment
    if (!payment?.paid) {
      return h.redirect(applicationUrl(applicationId, submitted.requestId))
    }
    const heading = t('pages.manageOverseasSites.paymentSummary.heading')
    const cameFrom = cameFromQuery(request.query)
    return h.view(VIEWS.summary, {
      pageTitle: heading,
      heading,
      caption: manageCaption(view, t),
      payment,
      applicationReferences: applicationReferences(payment),
      paidTo: paidTo(t, payment),
      rows: chargeRows(view, payment.applications),
      total: payment.amountPence / PENCE_PER_POUND,
      backLink: cameFrom.returnToken
        ? paymentReturnUrl(applicationId, cameFrom.returnToken)
        : applicationUrl(applicationId, submitted.requestId)
    })
  }
}
