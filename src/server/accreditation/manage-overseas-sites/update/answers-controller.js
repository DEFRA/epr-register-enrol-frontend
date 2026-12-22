import { statusCodes } from '../../../common/constants/status-codes.js'
import { accreditationChangesService } from '../../../common/helpers/accreditationChangesService.js'
import {
  applicableCodesForMaterialType,
  validateBaselCodes,
  validateRecyclingOperationCodes
} from '../../../common/helpers/overseasSiteAnswerValidation.js'
import { buildViewData as buildRecyclingViewData } from '../../add-overseas-site/recycling-operation-details/controller.js'
import { buildViewData as buildConditionsViewData } from '../../add-overseas-site/conditions-of-export/controller.js'
import {
  buildViewData as buildBaselViewData,
  readBaselCodesForm
} from '../../add-overseas-site/basel-convention-and-oecd-code/controller.js'
import { refusal } from '../refusals.js'
import { updateUrl, updatedUrl } from '../urls.js'
import { isFieldAskedFor } from '../view-model.js'
import { handler, refusedStatus, saveChange } from './shared.js'
import { ANSWER_STEPS } from './steps.js'

// RA-935: an approved ORS imported without Basel codes, recycling operations
// or conditions of export has them added by its update, on RA-492's pages
// with the application's rules. Each step is open only while the ORS holds
// none of its answer (the backend's addableFields).

const VIEWS = {
  'recycling-operation':
    'accreditation/add-overseas-site/recycling-operation-details/index',
  'basel-codes':
    'accreditation/add-overseas-site/basel-convention-and-oecd-code/index',
  'conditions-of-export':
    'accreditation/add-overseas-site/conditions-of-export/index'
}

function answerHandler(slug, run) {
  const { field } = ANSWER_STEPS[slug]
  return handler({ editable: true }, (request, h, locale, loaded) => {
    const { entry } = loaded.update
    if (
      !entry.addableFields?.includes(field) ||
      !isFieldAskedFor(field, loaded.view.materialType)
    ) {
      const { applicationId, siteId } = request.params
      return h.redirect(updateUrl(applicationId, siteId))
    }
    const answer = loaded.update.item?.effective?.[field] ?? null
    const render = (viewData) => {
      const details = updateUrl(request.params.applicationId, entry.siteId)
      return h.view(VIEWS[slug], {
        ...viewData,
        backLink: details,
        cancelUrl: details
      })
    }
    return run(request, h, locale.t, {
      ...loaded,
      answer,
      render,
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
  const { field } = ANSWER_STEPS[slug]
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

// --- Basel Convention / OECD codes -------------------------------------------

function baselView(request, t, step, values, errors) {
  return step.render(
    buildBaselViewData(t, request.params.applicationId, values, errors)
  )
}

const baselCodesGetController = answerHandler(
  'basel-codes',
  (request, h, t, step) => {
    const codes = step.answer ?? []
    return baselView(request, t, step, codes.length > 0 ? codes : [''], {})
  }
)

const baselCodesPostController = answerHandler(
  'basel-codes',
  async (request, h, t, step) => {
    const { edited, values } = readBaselCodesForm(request.payload)
    if (edited) {
      return baselView(request, t, step, values, {})
    }
    const errors = validateBaselCodes(values, t)
    if (Object.keys(errors).length > 0) {
      return baselView(request, t, step, values, errors).code(
        statusCodes.badRequest
      )
    }
    return step.save(values.filter(Boolean), (message) =>
      baselView(request, t, step, values, { 0: message })
    )
  }
)

// --- Recycling operations (R codes) --------------------------------------------

function recyclingView(request, t, step, selected, error) {
  return step.render(
    buildRecyclingViewData(
      t,
      request.params.applicationId,
      applicableCodesForMaterialType(step.view.materialType),
      selected,
      error
    )
  )
}

const recyclingOperationGetController = answerHandler(
  'recycling-operation',
  (request, h, t, step) =>
    recyclingView(request, t, step, step.answer ?? [], null)
)

const recyclingOperationPostController = answerHandler(
  'recycling-operation',
  (request, h, t, step) => {
    const codes = [request.payload?.recyclingOperationCodes ?? []]
      .flat()
      .map((code) => (typeof code === 'string' ? code.trim() : ''))
      .filter(Boolean)
    const error = validateRecyclingOperationCodes(
      t,
      codes,
      step.view.materialType
    )
    if (error) {
      return recyclingView(request, t, step, codes, error).code(
        statusCodes.badRequest
      )
    }
    return step.save(codes, (message) =>
      recyclingView(request, t, step, codes, message)
    )
  }
)

// --- Conditions of export ------------------------------------------------------

// The template's radio values for a saved answer; none selected when unset.
const RADIO_VALUE = { true: 'yes', false: 'no' }

function conditionsView(request, t, step, selected, error) {
  return step.render(
    buildConditionsViewData(t, request.params.applicationId, selected, error)
  )
}

const conditionsOfExportGetController = answerHandler(
  'conditions-of-export',
  (request, h, t, step) =>
    conditionsView(request, t, step, RADIO_VALUE[step.answer], null)
)

const conditionsOfExportPostController = answerHandler(
  'conditions-of-export',
  (request, h, t, step) => {
    const value = request.payload?.conditionsOfExport
    if (value !== 'yes' && value !== 'no') {
      return conditionsView(
        request,
        t,
        step,
        null,
        t('pages.addOverseasSite.conditionsOfExport.validation.required')
      ).code(statusCodes.badRequest)
    }
    return step.save(value === 'yes', (message) =>
      conditionsView(request, t, step, value, message)
    )
  }
)

/** The steps' GET and POST controllers, by their slug under details/. */
export const answerStepControllers = {
  'recycling-operation': {
    get: recyclingOperationGetController,
    post: recyclingOperationPostController
  },
  'basel-codes': {
    get: baselCodesGetController,
    post: baselCodesPostController
  },
  'conditions-of-export': {
    get: conditionsOfExportGetController,
    post: conditionsOfExportPostController
  }
}
