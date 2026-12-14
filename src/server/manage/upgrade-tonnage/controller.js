import Boom from '@hapi/boom'

import { getUser } from '../../common/helpers/auth/get-user.js'
import { reExBackLinkUrl } from '../../common/helpers/accreditationUrls.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
import { TONNAGE_OPTIONS } from '../../common/constants/tonnageBands.js'
import {
  accreditationChangesService,
  validationErrors
} from '../../common/helpers/accreditationChangesService.js'
import { PENCE_PER_POUND } from '../../common/helpers/paymentDetails.js'
import {
  NOTHING_TO_DO,
  paymentReferenceFor
} from '../../accreditation/manage-overseas-sites/controller.js'
import {
  buildViewData as buildDeclarationViewData,
  validateDeclaration
} from '../../accreditation/submit-declaration/controller.js'
import {
  adminFeeNotice,
  tonnageChargeRows
} from '../../accreditation/manage-overseas-sites/pay-controller.js'
import {
  loadManagePage,
  manageCaption,
  serviceProblem
} from '../helpers/manage-page.js'
import {
  UPGRADE_TONNAGE_STEPS,
  changeRequestsOfTypeUrl,
  manageUrl,
  submittedApplicationPayUrl,
  submittedApplicationResumePayUrl,
  upgradeTonnageStepUrl,
  upgradeTonnageUrl
} from '../helpers/manage-urls.js'

// RA-497: the tonnage band upgrade of the operator's Approved current-year
// accreditation, exporter or reprocessor. The backend says where it stands;
// each page sends the operator on when it isn't theirs to show.

const TONNAGE_FILTER = 'upgrade-tonnage-band'

const UPGRADE_STATES = Object.freeze({
  none: 'None',
  draft: 'Draft',
  unpaid: 'Unpaid',
  pending: 'Pending',
  topBand: 'TopBand'
})

const keyOf = (context) => [
  context.reExOrganisationId,
  context.application.applicationId
]

/**
 * The manage page for an accredited operator, or { response } when it must
 * not render. Registration only has no accreditation to upgrade.
 */
async function loadUpgradePage(request, h) {
  const page = await loadManagePage(request, h, { allowRegistrationOnly: true })
  if (page.response) {
    return page
  }
  if (page.context.isRegistrationOnly) {
    throw Boom.notFound()
  }
  request.app.applicationHeader = {
    captionText: manageCaption(page.context, page.t)
  }
  return page
}

/**
 * The upgrade's state, or { response } instead: a 409 (an accreditation the
 * backend won't upgrade) goes back to the manage page, any other failure is
 * the service problem page.
 */
async function readState(request, h, page) {
  try {
    return {
      state: await accreditationChangesService.getTonnageUpgradeState(
        ...keyOf(page.context)
      )
    }
  } catch (err) {
    if (err.status === statusCodes.conflict) {
      return {
        response: h.redirect(manageUrl(request.params, page.currentLocale))
      }
    }
    logStructuredError(
      request.logger,
      err,
      { registrationId: page.context.registrationId },
      'Error reading the tonnage band upgrade'
    )
    return { response: serviceProblem(request, h, page.t) }
  }
}

const stepUrl = (request, page, step) =>
  upgradeTonnageStepUrl(request.params, step, page.currentLocale)

// Spec AC6: where the Upgrade tonnage link goes for each state.
function urlForState(request, page, { state, requestId }) {
  const { params } = request
  const { currentLocale } = page
  switch (state) {
    case UPGRADE_STATES.topBand:
      return stepUrl(request, page, UPGRADE_TONNAGE_STEPS.topBand)
    case UPGRADE_STATES.draft:
      return stepUrl(request, page, UPGRADE_TONNAGE_STEPS.review)
    case UPGRADE_STATES.unpaid:
      return submittedApplicationResumePayUrl(params, requestId, currentLocale)
    case UPGRADE_STATES.pending:
      return changeRequestsOfTypeUrl(params, TONNAGE_FILTER, currentLocale)
    default:
      return stepUrl(request, page, UPGRADE_TONNAGE_STEPS.band)
  }
}

export const entryController = {
  async handler(request, h) {
    const page = await loadUpgradePage(request, h)
    if (page.response) {
      return page.response
    }
    const { state, response } = await readState(request, h, page)
    if (response) {
      return response
    }
    return h.redirect(urlForState(request, page, state))
  }
}

const VIEWS = {
  select: 'manage/upgrade-tonnage/select-band',
  topBand: 'manage/upgrade-tonnage/top-band',
  review: 'manage/upgrade-tonnage/review',
  declaration: 'accreditation/submit-declaration/index'
}

const TEXT = 'pages.upgradeTonnage'

const bandLabel = (t, band) =>
  TONNAGE_OPTIONS.includes(band) ? t(`pages.tonnage.options.${band}`) : band

/** The page's state, or { response } when the page isn't for that state. */
async function readStateFor(request, h, page, allowed) {
  const read = await readState(request, h, page)
  if (read.response || allowed.includes(read.state.state)) {
    return read
  }
  return { response: h.redirect(urlForState(request, page, read.state)) }
}

// The draft, or null when there is none. Other failures are not hidden.
async function readDraft(page) {
  try {
    return await accreditationChangesService.getTonnageUpgradeDraft(
      ...keyOf(page.context)
    )
  } catch (err) {
    if (err.status === statusCodes.notFound) {
      return null
    }
    throw err
  }
}

function renderSelect(h, request, page, state, { selected, error } = {}) {
  const { t } = page
  const title = t(`${TEXT}.select.title`)
  return h.view(VIEWS.select, {
    pageTitle: error ? `${t('common.error')}: ${title}` : title,
    heading: title,
    backLink:
      state.state === UPGRADE_STATES.draft
        ? stepUrl(request, page, UPGRADE_TONNAGE_STEPS.review)
        : manageUrl(request.params, page.currentLocale),
    currentBand: bandLabel(t, state.currentBand),
    bands: (state.higherBands ?? []).map((band) => ({
      value: band,
      text: bandLabel(t, band),
      checked: band === selected
    })),
    error
  })
}

const SELECTABLE = [UPGRADE_STATES.none, UPGRADE_STATES.draft]

export const bandGetController = {
  async handler(request, h) {
    const page = await loadUpgradePage(request, h)
    if (page.response) {
      return page.response
    }
    const { state, response } = await readStateFor(request, h, page, SELECTABLE)
    if (response) {
      return response
    }
    const draft =
      state.state === UPGRADE_STATES.draft ? await readDraft(page) : null
    return renderSelect(h, request, page, state, {
      selected: draft?.tonnageBandUpgrade?.requestedBand
    })
  }
}

function bandRefused(h, request, page, state, requestedBand) {
  return renderSelect(h, request, page, state, {
    selected: requestedBand,
    error: page.t(`${TEXT}.select.validation.requestedBand`)
  }).code(statusCodes.badRequest)
}

export const bandPostController = {
  async handler(request, h) {
    const page = await loadUpgradePage(request, h)
    if (page.response) {
      return page.response
    }
    const { state, response } = await readStateFor(request, h, page, SELECTABLE)
    if (response) {
      return response
    }
    const requestedBand = request.payload?.requestedBand
    if (!(state.higherBands ?? []).includes(requestedBand)) {
      return bandRefused(h, request, page, state, null)
    }
    try {
      await accreditationChangesService.saveTonnageUpgradeBand(
        ...keyOf(page.context),
        requestedBand,
        { change: state.state === UPGRADE_STATES.draft }
      )
    } catch (err) {
      if (
        err.status === statusCodes.badRequest &&
        validationErrors(err).requestedBand
      ) {
        return bandRefused(h, request, page, state, requestedBand)
      }
      if (NOTHING_TO_DO.has(err.status)) {
        return h.redirect(upgradeTonnageUrl(request.params, page.currentLocale))
      }
      throw err
    }
    return h.redirect(stepUrl(request, page, UPGRADE_TONNAGE_STEPS.review))
  }
}

export const topBandController = {
  async handler(request, h) {
    const page = await loadUpgradePage(request, h)
    if (page.response) {
      return page.response
    }
    const { state, response } = await readStateFor(request, h, page, [
      UPGRADE_STATES.topBand
    ])
    if (response) {
      return response
    }
    const { t, currentLocale } = page
    const title = t(`${TEXT}.topBand.title`)
    return h.view(VIEWS.topBand, {
      pageTitle: title,
      heading: title,
      backLink: manageUrl(request.params, currentLocale),
      // RA-425: "home" is the Re/Ex material page, as on the change list.
      homeUrl: reExBackLinkUrl(
        page.context.reExOrganisationId,
        page.context.registrationId
      ),
      currentBand: bandLabel(t, state.currentBand)
    })
  }
}

/** The draft, or { response } sending the operator back to the link. */
async function requireDraft(request, h, page) {
  const draft = await readDraft(page)
  if (!draft?.tonnageBandUpgrade) {
    return {
      response: h.redirect(
        upgradeTonnageUrl(request.params, page.currentLocale)
      )
    }
  }
  return { draft }
}

function reviewRows(request, page, item) {
  const { t } = page
  return [
    {
      id: 'current-band',
      label: t(`${TEXT}.review.currentBand`),
      value: bandLabel(t, item.fromBand)
    },
    {
      id: 'new-band',
      label: t(`${TEXT}.review.newBand`),
      value: bandLabel(t, item.requestedBand),
      action: {
        href: stepUrl(request, page, UPGRADE_TONNAGE_STEPS.band),
        text: t(`${TEXT}.review.change`),
        hiddenText: t(`${TEXT}.review.changeHidden`)
      }
    }
  ]
}

export const reviewGetController = {
  async handler(request, h) {
    const page = await loadUpgradePage(request, h)
    if (page.response) {
      return page.response
    }
    const { draft, response } = await requireDraft(request, h, page)
    if (response) {
      return response
    }
    const { t } = page
    const item = draft.tonnageBandUpgrade
    const title = t('pages.manageOverseasSites.requests.title')
    return h.view(VIEWS.review, {
      pageTitle: title,
      heading: title,
      backLink: stepUrl(request, page, UPGRADE_TONNAGE_STEPS.band),
      rows: reviewRows(request, page, item),
      charges: item.charge ? tonnageChargeRows(t, item.charge) : [],
      total: (item.charge?.totalPence ?? 0) / PENCE_PER_POUND,
      adminFeeNotice: adminFeeNotice(t, draft),
      cancelUrl: stepUrl(request, page, UPGRADE_TONNAGE_STEPS.cancel)
    })
  }
}

export const reviewPostController = {
  async handler(request, h) {
    const page = await loadUpgradePage(request, h)
    if (page.response) {
      return page.response
    }
    const { response } = await requireDraft(request, h, page)
    return (
      response ??
      h.redirect(stepUrl(request, page, UPGRADE_TONNAGE_STEPS.declaration))
    )
  }
}

export const cancelController = {
  async handler(request, h) {
    const page = await loadUpgradePage(request, h)
    if (page.response) {
      return page.response
    }
    const { currentLocale } = page
    try {
      await accreditationChangesService.cancelTonnageUpgrade(
        ...keyOf(page.context)
      )
    } catch (err) {
      if (err.status === statusCodes.conflict) {
        return h.redirect(upgradeTonnageUrl(request.params, currentLocale))
      }
      if (err.status !== statusCodes.notFound) {
        throw err
      }
    }
    return h.redirect(manageUrl(request.params, currentLocale))
  }
}

function declarationViewData(request, page, fullName, jobTitle) {
  return {
    ...buildDeclarationViewData(page.t, null, fullName, jobTitle),
    backLink: stepUrl(request, page, UPGRADE_TONNAGE_STEPS.review)
  }
}

export const declarationGetController = {
  async handler(request, h) {
    const page = await loadUpgradePage(request, h)
    if (page.response) {
      return page.response
    }
    const { response } = await requireDraft(request, h, page)
    return (
      response ??
      h.view(VIEWS.declaration, declarationViewData(request, page, '', ''))
    )
  }
}

// Spec AC9: as for ORS changes. Nothing left to submit (404, or 409 as
// another upgrade awaits a decision or the band is no longer higher) goes
// back to the link; a request the backend can't submit to its review; any
// other failure, Case Management's included, keeps the declaration with
// the draft.
function submitFailed(request, h, page, err, { fullName, jobTitle }) {
  if (NOTHING_TO_DO.has(err.status)) {
    return h.redirect(upgradeTonnageUrl(request.params, page.currentLocale))
  }
  if (err.status === statusCodes.unprocessableEntity) {
    return h.redirect(stepUrl(request, page, UPGRADE_TONNAGE_STEPS.review))
  }
  logStructuredError(
    request.logger,
    err,
    { registrationId: page.context.registrationId },
    'Error submitting the tonnage band upgrade'
  )
  return h
    .view(VIEWS.declaration, {
      ...declarationViewData(request, page, fullName, jobTitle),
      error: page.t('pages.submitDeclaration.validation.submitError')
    })
    .code(statusCodes.internalServerError)
}

export const declarationPostController = {
  async handler(request, h) {
    const page = await loadUpgradePage(request, h)
    if (page.response) {
      return page.response
    }
    const { t, currentLocale, context } = page
    const payload = request.payload ?? {}
    if (payload.submitAction === 'saveAndComeLater') {
      return h.redirect(manageUrl(request.params, currentLocale))
    }
    const fullName = (payload.fullName ?? '').trim()
    const jobTitle = (payload.jobTitle ?? '').trim()
    const errors = validateDeclaration(fullName, jobTitle, t)
    if (Object.keys(errors).length > 0) {
      return h
        .view(VIEWS.declaration, {
          ...declarationViewData(request, page, fullName, jobTitle),
          errors
        })
        .code(statusCodes.badRequest)
    }
    let submitted
    try {
      submitted = await accreditationChangesService.submitTonnageUpgrade(
        ...keyOf(context),
        {
          fullName,
          jobTitle,
          email: getUser(request)?.email ?? null,
          paymentReference: paymentReferenceFor(context.application)
        }
      )
    } catch (err) {
      return submitFailed(request, h, page, err, { fullName, jobTitle })
    }
    // The upgrade is always charged; without its id the link finds it.
    return h.redirect(
      submitted?.requestId
        ? submittedApplicationPayUrl(
            request.params,
            submitted.requestId,
            currentLocale
          )
        : upgradeTonnageUrl(request.params, currentLocale)
    )
  }
}
