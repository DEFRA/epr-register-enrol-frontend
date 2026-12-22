import { statusCodes } from '../../../common/constants/status-codes.js'
import {
  accreditationChangesService,
  validationErrors
} from '../../../common/helpers/accreditationChangesService.js'
import {
  ANSWER_PAGE_ACTIONS,
  ANSWER_PAGES
} from '../../../accreditation/manage-overseas-sites/answer-pages.js'
import { refusal } from '../../../accreditation/manage-overseas-sites/refusals.js'
import { isFieldAskedFor } from '../../../accreditation/manage-overseas-sites/view-model.js'
import { loadQueriedItem } from './load.js'
import { FLASH_UPDATED } from './steps.js'

// RA-935: in the response to a query on an approved ORS, the answers the ORS
// holds none of are added on the update's pages. The backend lists each in
// the query's editableFields only while the ORS holds none.

/** The success banner's field label of each page, by its slug. */
const LABELS = {
  'recycling-operation': 'recyclingOperation',
  'basel-codes': 'baselCodes',
  'conditions-of-export': 'conditionsOfExport'
}

/** The backend fields the response may add, which the declaration needs. */
export const ADDABLE_ANSWER_FIELDS = Object.values(ANSWER_PAGES).map(
  ({ field }) => field
)

// A 400 is the answer's rules, a 422 an answer the ORS now holds: either is
// shown on the page. A 409 is an item no longer Queried.
async function saveAnswer(ctx, h, slug, value, rerender) {
  const { field } = ANSWER_PAGES[slug]
  try {
    await accreditationChangesService.patchItem(
      ctx.organisationId,
      ctx.itemScope,
      ctx.item.itemId,
      { [field]: value }
    )
  } catch (err) {
    if (err.status === statusCodes.conflict) {
      return h.redirect(ctx.itemUrl)
    }
    if (
      err.status !== statusCodes.badRequest &&
      err.status !== statusCodes.unprocessableEntity
    ) {
      throw err
    }
    return rerender(refusal(ctx.t, validationErrors(err), field)).code(
      statusCodes.badRequest
    )
  }
  ctx.request.yar.flash(
    FLASH_UPDATED,
    ctx.t(`pages.manageChangeRequests.respond.fieldLabels.${LABELS[slug]}`)
  )
  return h.redirect(ctx.itemUrl)
}

function answerHandler(slug, action) {
  const { field, view } = ANSWER_PAGES[slug]
  return {
    async handler(request, h) {
      const { ctx, response } = await loadQueriedItem(request, h)
      if (response) {
        return response
      }
      const { materialType } = ctx.context
      if (
        !(ctx.item.query.editableFields ?? []).includes(field) ||
        !isFieldAskedFor(field, materialType)
      ) {
        return h.redirect(ctx.itemUrl)
      }
      return action(request, h, ctx.t, {
        answer: ctx.item.effective?.[field] ?? null,
        materialType,
        render: (viewData) =>
          h.view(view, {
            ...viewData,
            backLink: ctx.itemUrl,
            cancelUrl: ctx.itemUrl
          }),
        save: (value, rerender) => saveAnswer(ctx, h, slug, value, rerender)
      })
    }
  }
}

/** Each page's GET and POST controllers, by its slug under the item. */
export const answerStepControllers = Object.fromEntries(
  Object.entries(ANSWER_PAGE_ACTIONS).map(([slug, { get, post }]) => [
    slug,
    { get: answerHandler(slug, get), post: answerHandler(slug, post) }
  ])
)
