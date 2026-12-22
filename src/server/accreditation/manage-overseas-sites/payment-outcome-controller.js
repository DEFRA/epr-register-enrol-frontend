import { manageCaption } from '../../manage/helpers/manage-page.js'
import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import { PAYMENT_STATES } from '../../common/constants/paymentStates.js'
import {
  isOrsUpdate,
  isTonnageRequest
} from '../../common/constants/changeRequests.js'
import { tonnageBandLabel } from '../../common/constants/tonnageBands.js'
import { adminFeeNotice } from '../../common/helpers/inYearCharges.js'
import { orsAddressLine } from '../../common/helpers/orsAddress.js'
import { changeTypeLabel } from '../../manage/change-requests/change-request-items.js'
import { isCharged, submittedRequest } from './controller.js'
import { loadPaymentView, onSubmittedApplication } from './payment-route.js'
import {
  applicationOriginUrl,
  cameFromQuery,
  changeRequestItemUrl,
  manageUrl,
  submittedApplicationBankTransferUrl,
  submittedApplicationPaymentReturnUrl,
  submittedApplicationPaymentSummaryUrl,
  submittedApplicationResumePayUrl,
  submittedApplicationUrl
} from '../../manage/helpers/manage-urls.js'
import { STATUS_UNKNOWN, VIEWS, paymentStatus } from './pay-controller.js'

// After the card payment: GOV.UK Pay's return (RA-719, RA-721), the in year
// change application page (RA-777) and the detailed payment summary (RA-776).

/**
 * RA-776: a site's charge row for the payment summary: its name, address
 * line 1 and country from the change view, falling back to the payment's own
 * label.
 */
function chargeRows(t, view, applications) {
  const requests = view.requests ?? []
  const sites = new Map(
    requests
      .flatMap((changeRequest) => changeRequest.sites ?? [])
      .map((site) => [site.itemId, site])
  )
  const upgrades = new Map(
    requests
      .filter(isTonnageRequest)
      .map((changeRequest) => changeRequest.tonnageBandUpgrade)
      .map((upgrade) => [upgrade.itemId, upgrade])
  )
  const describe = (application) => {
    const site = sites.get(application.itemId)
    const upgrade = upgrades.get(application.itemId)
    if (site) {
      const effective = site.effective ?? {}
      return [
        effective.siteName ?? site.siteName,
        effective.addressLine1,
        effective.country
      ]
        .filter(Boolean)
        .join(', ')
    }
    if (upgrade) {
      return t('pages.manageOverseasSites.paymentSummary.tonnageRow', {
        band: tonnageBandLabel(t, upgrade.requestedBand)
      })
    }
    return application.label
  }
  return applications.map((application) => {
    const description = describe(application)
    return {
      description,
      charge: application.chargePence / PENCE_PER_POUND
    }
  })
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

function serviceCancelOutcome(payment) {
  if (payment.status !== 'CancelledByService') {
    return null
  }
  if (payment.cancelledForBankTransfer === true) {
    return 'cancelledForBankTransfer'
  }
  if (payment.cancelledForNewPayment === true) {
    return 'cancelledByService'
  }
  return null
}

// GOV.UK Pay sends the operator back here. The URL carries only our token: the
// backend asks GOV.UK Pay what happened and answers with the outcome.
export const paymentReturnController = onSubmittedApplication(
  async (request, h, keys) => {
    const { t } = getLocaleAndTranslator(request)
    const { token } = request.params
    const { params, currentLocale } = keys
    let payment
    try {
      payment = await accreditationChangesService.getPayment(
        keys.organisationId,
        keys.applicationId,
        token
      )
    } catch (err) {
      if (err.status === statusCodes.notFound) {
        return h.redirect(manageUrl(keys.params, keys.currentLocale))
      }
      throw err
    }
    const requestId = payment.requestId ?? keys.requestId
    const { view } = await loadPaymentView(keys, requestId)
    const homeUrl = manageUrl(params, currentLocale)
    const applicationUrl = submittedApplicationUrl(
      params,
      requestId,
      currentLocale
    )
    if (payment.paid) {
      return h.view(VIEWS.success, {
        pageTitle: t('pages.manageOverseasSites.paymentReturn.successTitle'),
        payment,
        total: payment.amountPence / PENCE_PER_POUND,
        paidTo: paidTo(t, payment),
        summaryUrl: submittedApplicationPaymentSummaryUrl(
          params,
          requestId,
          currentLocale,
          { returnToken: token }
        ),
        backLink: applicationUrl,
        homeUrl
      })
    }
    return unpaidPaymentView(h, t, {
      payment,
      view,
      params,
      currentLocale,
      requestId,
      token,
      applicationUrl
    })
  }
)

// Not paid: the money may have been taken but not recorded, the outcome may
// be unknown, or the attempt failed.
function unpaidPaymentView(
  h,
  t,
  { payment, view, params, currentLocale, requestId, token, applicationUrl }
) {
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
      backLink: applicationUrl,
      applicationUrl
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
      backLink: applicationUrl,
      applicationUrl
    })
  }
  // RA-920: the service cancels an attempt when the operator pays again (B1)
  // or chooses bank transfer, and the backend says which. Its old GOV.UK Pay
  // tab offers only the application: trying again or paying by bank transfer
  // from here could cancel or double the new payment. Any other
  // CancelledByService (a cancel in the GOV.UK Pay admin tool, or a backend
  // that doesn't say) is an ordinary cancellation.
  const serviceCancel = serviceCancelOutcome(payment)
  if (serviceCancel) {
    return h.view(VIEWS.notCompleted, {
      pageTitle: t(
        `pages.manageOverseasSites.paymentReturn.${serviceCancel}Title`
      ),
      outcome: serviceCancel,
      caption: manageCaption(view, t),
      payment,
      backLink: applicationUrl,
      applicationUrl
    })
  }
  const outcome = FAILED_OUTCOMES[payment.status] ?? 'failed'
  return h.view(VIEWS.notCompleted, {
    pageTitle: t(`pages.manageOverseasSites.paymentReturn.${outcome}Title`),
    outcome,
    caption: manageCaption(view, t),
    payment,
    backLink: applicationUrl,
    tryAgainUrl: submittedApplicationResumePayUrl(
      params,
      requestId,
      currentLocale
    ),
    bankTransferUrl: submittedApplicationBankTransferUrl(
      params,
      requestId,
      currentLocale,
      { returnToken: token }
    )
  })
}

// RA-497 (Figma 1:6235): a tonnage band upgrade's row names the band asked
// for, with the band the accreditation is on now.
export function tonnageRow(upgrade, { t, params, currentLocale, pence }) {
  return {
    name: tonnageBandLabel(t, upgrade.requestedBand),
    address: upgrade.fromBand
      ? t('pages.manageOverseasSites.application.currentBand', {
          band: tonnageBandLabel(t, upgrade.fromBand)
        })
      : null,
    itemId: upgrade.itemId,
    typeLabel: changeTypeLabel(upgrade.changeType, t),
    charge: pence === null ? null : pence / PENCE_PER_POUND,
    viewUrl: upgrade.itemId
      ? changeRequestItemUrl(params, upgrade.itemId, currentLocale)
      : null
  }
}

function siteRow(site, { t, params, currentLocale, pence }) {
  return {
    name: site.orsId ? `${site.siteName} (${site.orsId})` : site.siteName,
    address: orsAddressLine(site.effective ?? {}),
    itemId: site.itemId,
    typeLabel: changeTypeLabel(site.changeType, t, site.selected),
    charge: pence === null ? null : pence / PENCE_PER_POUND,
    viewUrl: site.itemId
      ? changeRequestItemUrl(params, site.itemId, currentLocale)
      : null
  }
}

/**
 * The submitted application's rows: its tonnage band upgrade, or each of its
 * sites. As the pay page: the backend's charge, which leaves out refused or
 * withdrawn sites, and the submitted charge only when the status couldn't be
 * read. An ORS update has no charge.
 */
function applicationRows(submitted, status, { t, params, currentLocale }) {
  const knowsCharge = status.chargedPence !== undefined
  const chargedItems = new Map(
    (status.items ?? []).map((item) => [item.itemId, item])
  )
  const chargePence = (itemId, submittedPence) =>
    knowsCharge
      ? (chargedItems.get(itemId)?.chargePence ?? null)
      : (submittedPence ?? null)
  if (isTonnageRequest(submitted)) {
    const upgrade = submitted.tonnageBandUpgrade
    const pence = chargePence(upgrade.itemId, submitted.charge?.totalPence)
    return [tonnageRow(upgrade, { t, params, currentLocale, pence })]
  }
  return (submitted.sites ?? []).map((site) => {
    const pence = isOrsUpdate(site)
      ? null
      : chargePence(site.itemId, submitted.charge?.chargePerSitePence)
    return siteRow(site, { t, params, currentLocale, pence })
  })
}

async function loadSubmitted(keys) {
  const { view } = await loadPaymentView(keys)
  const submitted = submittedRequest(view, keys.requestId, isCharged)
  return { view, submitted }
}

// RA-920: an attempt left unfinished in GOV.UK Pay is no bar to paying again
// (the backend cancels it), so the application shows the charge as owed.
function displayedPaymentState(state) {
  return state === PAYMENT_STATES.inProgress
    ? PAYMENT_STATES.outstanding
    : state
}

/**
 * RA-777 AC02, AC03, RA-776 AC04: a submitted in year change application
 * (Figma: "In year change application"): its charged sites and, while a
 * charge is owed, the way back to paying it; once paid by card, the way to its
 * payment summary.
 */
export const applicationGetController = onSubmittedApplication(
  async (request, h, keys) => {
    const { t } = getLocaleAndTranslator(request)
    const { params, currentLocale } = keys
    const { view, submitted } = await loadSubmitted(keys)
    if (!submitted) {
      return h.redirect(manageUrl(keys.params, keys.currentLocale))
    }
    // Verified, so a payment GOV.UK Pay has since taken shows as paid.
    const status = await paymentStatus(request, keys, submitted.requestId, true)
    const isTonnage = isTonnageRequest(submitted)
    const rows = applicationRows(submitted, status, {
      t,
      params,
      currentLocale
    })
    const totalPence =
      status.chargedPence === undefined
        ? (submitted.charge?.totalPence ?? 0)
        : status.chargedPence
    const heading = t('pages.manageOverseasSites.application.heading')
    // RA-875: Cancel and Back return to the page it was opened from.
    const originUrl = applicationOriginUrl(
      params,
      request.query?.from,
      currentLocale
    )
    return h.view(VIEWS.application, {
      pageTitle: heading,
      heading,
      backLink: originUrl,
      caption: manageCaption(view, t),
      state: displayedPaymentState(status.state),
      states: PAYMENT_STATES,
      firstColumn: t(
        isTonnage
          ? 'pages.manageOverseasSites.application.tonnage'
          : 'pages.manageOverseasSites.application.ors'
      ),
      rows,
      adminFeeNotice: adminFeeNotice(t, submitted),
      total: totalPence / PENCE_PER_POUND,
      payUrl: submittedApplicationResumePayUrl(
        params,
        submitted.requestId,
        currentLocale
      ),
      summaryUrl: status.cardPayment
        ? submittedApplicationPaymentSummaryUrl(
            params,
            submitted.requestId,
            currentLocale
          )
        : null,
      cancelUrl: originUrl
    })
  }
)

/**
 * RA-776 (Figma: "Payment summary"): the card payment and each charge it
 * covered, to print or save. Only a confirmed card payment has one.
 */
export const paymentSummaryGetController = onSubmittedApplication(
  async (request, h, keys) => {
    const { t } = getLocaleAndTranslator(request)
    const { params, currentLocale } = keys
    const { view, submitted } = await loadSubmitted(keys)
    if (!submitted) {
      return h.redirect(manageUrl(keys.params, keys.currentLocale))
    }
    const status = await paymentStatus(
      request,
      keys,
      submitted.requestId,
      false
    )
    const payment = status.cardPayment
    const applicationUrl = submittedApplicationUrl(
      params,
      submitted.requestId,
      currentLocale
    )
    if (!payment?.paid) {
      return h.redirect(applicationUrl)
    }
    const heading = t('pages.manageOverseasSites.paymentSummary.heading')
    const cameFrom = cameFromQuery(request.query)
    return h.view(VIEWS.summary, {
      pageTitle: heading,
      heading,
      caption: manageCaption(view, t),
      payment,
      paidTo: paidTo(t, payment),
      rows: chargeRows(t, view, payment.applications),
      total: payment.amountPence / PENCE_PER_POUND,
      homeUrl: manageUrl(params, currentLocale),
      backLink: cameFrom.returnToken
        ? submittedApplicationPaymentReturnUrl(
            params,
            submitted.requestId,
            cameFrom.returnToken,
            currentLocale
          )
        : applicationUrl
    })
  }
)
