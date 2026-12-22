import { accreditationChangesService } from '../../../common/helpers/accreditationChangesService.js'
import { ANSWER_PAGE_ACTIONS, ANSWER_PAGES } from '../answer-pages.js'
import { refusal } from '../refusals.js'
import { updateUrl, updatedUrl } from '../urls.js'
import { isFieldAskedFor } from '../view-model.js'
import { handler, refusedStatus, saveChange } from './shared.js'

// RA-935: an approved ORS imported without Basel codes, recycling operations
// or conditions of export has them added by its update, on RA-492's pages
// with the application's rules. Each step is open only while the ORS holds
// none of its answer (the backend's addableFields).

function answerHandler(slug, action) {
  const { field, view } = ANSWER_PAGES[slug]
  return handler({ editable: true }, (request, h, locale, loaded) => {
    const { entry } = loaded.update
    const { materialType } = loaded.view
    if (
      !entry.addableFields?.includes(field) ||
      !isFieldAskedFor(field, materialType)
    ) {
      const { applicationId, siteId } = request.params
      return h.redirect(updateUrl(applicationId, siteId))
    }
    const details = updateUrl(request.params.applicationId, entry.siteId)
    return action(request, h, locale.t, {
      answer: loaded.update.item?.effective?.[field] ?? null,
      materialType,
      render: (viewData) =>
        h.view(view, { ...viewData, backLink: details, cancelUrl: details }),
      save: (value, rerender) =>
        saveAnswer(request, h, locale.t, loaded.update, slug, value, rerender)
    })
  })
}

/**
 * Saves the answer to the update, starting it if need be, then goes back to
 * the ORS. A refusal is shown on the step by `rerender(message)`.
 */
async function saveAnswer(request, h, t, update, slug, value, rerender) {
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

/** The steps' GET and POST controllers, by their slug under details/. */
export const answerStepControllers = Object.fromEntries(
  Object.entries(ANSWER_PAGE_ACTIONS).map(([slug, { get, post }]) => [
    slug,
    { get: answerHandler(slug, get), post: answerHandler(slug, post) }
  ])
)
