import { statusCodes } from '../../../common/constants/status-codes.js'
import {
  accreditationChangesService,
  validationErrors
} from '../../../common/helpers/accreditationChangesService.js'
import { getUser } from '../../../common/helpers/auth/get-user.js'
import { logStructuredError } from '../../../common/helpers/logging/log-structured-error.js'
import {
  buildViewData,
  validateDeclaration
} from '../../../accreditation/submit-declaration/controller.js'
import { canChangeInterimSites } from '../../../common/constants/changeRequests.js'
import { manageUrl } from '../../helpers/manage-urls.js'
import { ADDABLE_ANSWER_FIELDS } from './answers.js'
import { FLASH_PROBLEM, loadQueriedItem, notQueriedResponse } from './load.js'

// RA-698: the declaration that answers the query. No fee is due, so a
// successful resubmit goes straight back to the manage page.

const VIEW = 'accreditation/submit-declaration/index'

export const MANAGE_NOTIFICATION = 'notification'

function viewData(ctx, fullName, jobTitle) {
  return {
    ...buildViewData(ctx.t, ctx.applicationId, fullName, jobTitle),
    backLink: ctx.itemUrl,
    submitButtonText: ctx.t(
      'pages.manageChangeRequests.respond.declaration.confirm'
    )
  }
}

function backWithProblem(ctx, h, key) {
  ctx.request.yar.flash(
    FLASH_PROBLEM,
    ctx.t(`pages.manageChangeRequests.respond.${key}`)
  )
  return h.redirect(ctx.itemUrl)
}

// Required BES evidence has to be in place before the response can be sent.
// RA-935: so do the answers the ORS lacks, where the query lets the response
// add them.
function missingProblem(item) {
  const missing = new Set(item.missingFields ?? [])
  if (missing.has('besEvidence')) {
    return 'besRequired'
  }
  const editable = item.query?.editableFields ?? []
  return ADDABLE_ANSWER_FIELDS.some(
    (field) => missing.has(field) && editable.includes(field)
  )
    ? 'answersRequired'
    : null
}

const namesAddableAnswer = (err) =>
  Object.keys(validationErrors(err)).some((key) =>
    ADDABLE_ANSWER_FIELDS.includes(key)
  )

// Returns the response for a failed resubmit, or null once it has succeeded.
async function resubmit(request, h, ctx, { fullName, jobTitle }) {
  try {
    await accreditationChangesService.resubmitItem(
      ctx.organisationId,
      ctx.itemScope,
      ctx.item.itemId,
      { fullName, jobTitle, email: getUser(request)?.email ?? null }
    )
    return null
  } catch (err) {
    // 409: no longer Queried (another tab answered it, or RA-884 a
    // determination closed the query).
    if (err.status === statusCodes.conflict) {
      return notQueriedResponse(ctx, h)
    }
    // 422: an answer the ORS lacks is still missing (RA-935), or else
    // nothing has changed since the query.
    if (err.status === statusCodes.unprocessableEntity) {
      if (namesAddableAnswer(err)) {
        return backWithProblem(ctx, h, 'answersRequired')
      }
      return backWithProblem(
        ctx,
        h,
        canChangeInterimSites(ctx.item)
          ? 'nothingChanged'
          : 'nothingChangedNoInterim'
      )
    }
    logStructuredError(
      request.logger,
      err,
      { itemId: ctx.item.itemId },
      'Error answering a query on an in-year change request item'
    )
    return h
      .view(VIEW, {
        ...viewData(ctx, fullName, jobTitle),
        error: ctx.t('pages.submitDeclaration.validation.submitError')
      })
      .code(statusCodes.internalServerError)
  }
}
export const declarationGetController = {
  async handler(request, h) {
    const { ctx, response } = await loadQueriedItem(request, h)
    if (response) {
      return response
    }
    const missing = missingProblem(ctx.item)
    if (missing) {
      return backWithProblem(ctx, h, missing)
    }
    return h.view(VIEW, viewData(ctx, '', ''))
  }
}

export const declarationPostController = {
  async handler(request, h) {
    const { ctx, response } = await loadQueriedItem(request, h)
    if (response) {
      return response
    }
    const { t } = ctx
    const payload = request.payload ?? {}
    if (payload.submitAction === 'saveAndComeLater') {
      return h.redirect(ctx.itemUrl)
    }
    const missing = missingProblem(ctx.item)
    if (missing) {
      return backWithProblem(ctx, h, missing)
    }
    const fullName = (payload.fullName ?? '').trim()
    const jobTitle = (payload.jobTitle ?? '').trim()
    const errors = validateDeclaration(fullName, jobTitle, t)
    if (Object.keys(errors).length > 0) {
      return h
        .view(VIEW, { ...viewData(ctx, fullName, jobTitle), errors })
        .code(statusCodes.badRequest)
    }
    const failure = await resubmit(request, h, ctx, { fullName, jobTitle })
    if (failure) {
      return failure
    }
    request.yar.flash(
      MANAGE_NOTIFICATION,
      t('pages.manageChangeRequests.respond.requestUpdated')
    )
    return h.redirect(manageUrl(request.params, ctx.currentLocale))
  }
}
