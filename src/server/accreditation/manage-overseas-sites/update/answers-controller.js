import { accreditationChangesService } from '../../../common/helpers/accreditationChangesService.js'
import {
  ANSWER_PAGE_ACTIONS,
  ANSWER_PAGES,
  buildAnswerStep
} from '../answer-pages.js'
import { refusal } from '../refusals.js'
import { updateUrl, updatedUrl } from '../urls.js'
import { handler, refusedStatus, saveChange } from './shared.js'

// RA-935: an approved ORS imported without Basel codes, recycling operations
// or conditions of export has them added by its update, on RA-492's pages
// with the application's rules. Each step is open only while the ORS holds
// none of its answer (the backend's addableFields).

function answerHandler(slug, action) {
  const step = buildAnswerStep(slug, action)
  return handler({ editable: true }, (request, h, locale, loaded) => {
    const { applicationId, siteId } = request.params
    const update = loaded.update
    return step(request, h, locale.t, {
      editableFields: update.entry.addableFields ?? [],
      materialType: loaded.view.materialType,
      answers: update.item?.effective,
      backUrl: updateUrl(applicationId, siteId),
      save: (value, rerender) =>
        saveAnswer({ request, h, t: locale.t, update }, slug, value, rerender)
    })
  })
}

/**
 * Saves the answer to the update, starting it if need be, then goes back to
 * the ORS. A refusal is shown on the step by `rerender(message)`.
 */
async function saveAnswer(ctx, slug, value, rerender) {
  const { request, h, t, update } = ctx
  const { field } = ANSWER_PAGES[slug]
  const result = await saveChange(request, h, update, (org, app, site) =>
    accreditationChangesService.patchSite(org, app, site, { [field]: value })
  )
  if (result?.redirect) {
    return result.redirect
  }
  if (result) {
    const message = result.errors
      ? refusal(t, result.errors, field)
      : (result.message ?? t('pages.manageOverseasSites.saveRefused'))
    return rerender(message).code(refusedStatus(result))
  }
  const { applicationId, siteId } = request.params
  return h.redirect(updatedUrl(applicationId, siteId, slug))
}

export const answerStepControllers = Object.fromEntries(
  Object.entries(ANSWER_PAGE_ACTIONS).map(([slug, { get, post }]) => [
    slug,
    { get: answerHandler(slug, get), post: answerHandler(slug, post) }
  ])
)
