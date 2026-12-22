import { statusCodes } from '../../common/constants/status-codes.js'
import {
  applicableCodesForMaterialType,
  validateBaselCodes,
  validateRecyclingOperationCodes
} from '../../common/helpers/overseasSiteAnswerValidation.js'
import { buildViewData as buildRecyclingViewData } from '../add-overseas-site/recycling-operation-details/controller.js'
import { buildViewData as buildConditionsViewData } from '../add-overseas-site/conditions-of-export/controller.js'
import {
  buildViewData as buildBaselViewData,
  readBaselCodesForm
} from '../add-overseas-site/basel-convention-and-oecd-code/controller.js'

// RA-935: the pages that add an approved ORS's missing Basel codes, recycling
// operations or conditions of export, on RA-492's add-ORS views with the
// application's rules. Shared by the update of an approved ORS and the
// response to a query on one, each of which supplies the `step`:
// - answer: the saved answer, or null
// - materialType: the application's material
// - render(viewData): the view, with the flow's back and cancel links
// - save(value, rerender): saves the answer; `rerender(message)` shows a
//   refusal on the page.

/** Backend field and add-ORS view of each page, by its slug. */
export const ANSWER_PAGES = {
  'recycling-operation': {
    field: 'operationCodes',
    view: 'accreditation/add-overseas-site/recycling-operation-details/index'
  },
  'basel-codes': {
    field: 'baselCodes',
    view: 'accreditation/add-overseas-site/basel-convention-and-oecd-code/index'
  },
  'conditions-of-export': {
    field: 'conditionsOfExport',
    view: 'accreditation/add-overseas-site/conditions-of-export/index'
  }
}

// The view builders take an application id only for their own journey's
// links, which `step.render` replaces.
const NO_APPLICATION = null

// --- Basel Convention / OECD codes -------------------------------------------

function baselView(t, step, values, errors) {
  return step.render(buildBaselViewData(t, NO_APPLICATION, values, errors))
}

const baselCodes = {
  get(request, h, t, step) {
    const codes = step.answer ?? []
    return baselView(t, step, codes.length > 0 ? codes : [''], {})
  },
  post(request, h, t, step) {
    const { edited, values } = readBaselCodesForm(request.payload)
    if (edited) {
      return baselView(t, step, values, {})
    }
    const errors = validateBaselCodes(values, t)
    if (Object.keys(errors).length > 0) {
      return baselView(t, step, values, errors).code(statusCodes.badRequest)
    }
    return step.save(values.filter(Boolean), (message) =>
      baselView(t, step, values, { 0: message })
    )
  }
}

// --- Recycling operations (R codes) --------------------------------------------

function recyclingView(t, step, selected, error) {
  return step.render(
    buildRecyclingViewData(
      t,
      NO_APPLICATION,
      applicableCodesForMaterialType(step.materialType),
      selected,
      error
    )
  )
}

const recyclingOperation = {
  get(request, h, t, step) {
    return recyclingView(t, step, step.answer ?? [], null)
  },
  post(request, h, t, step) {
    const codes = [request.payload?.recyclingOperationCodes ?? []]
      .flat()
      .map((code) => (typeof code === 'string' ? code.trim() : ''))
      .filter(Boolean)
    const error = validateRecyclingOperationCodes(t, codes, step.materialType)
    if (error) {
      return recyclingView(t, step, codes, error).code(statusCodes.badRequest)
    }
    return step.save(codes, (message) => recyclingView(t, step, codes, message))
  }
}

// --- Conditions of export ------------------------------------------------------

// The template's radio values for a saved answer; none selected when unset.
const RADIO_VALUE = { true: 'yes', false: 'no' }

function conditionsView(t, step, selected, error) {
  return step.render(
    buildConditionsViewData(t, NO_APPLICATION, selected, error)
  )
}

const conditionsOfExport = {
  get(request, h, t, step) {
    return conditionsView(t, step, RADIO_VALUE[step.answer], null)
  },
  post(request, h, t, step) {
    const value = request.payload?.conditionsOfExport
    if (value !== 'yes' && value !== 'no') {
      return conditionsView(
        t,
        step,
        null,
        t('pages.addOverseasSite.conditionsOfExport.validation.required')
      ).code(statusCodes.badRequest)
    }
    return step.save(value === 'yes', (message) =>
      conditionsView(t, step, value, message)
    )
  }
}

/** Each page's GET and POST, as `(request, h, t, step)`, by its slug. */
export const ANSWER_PAGE_ACTIONS = {
  'recycling-operation': recyclingOperation,
  'basel-codes': baselCodes,
  'conditions-of-export': conditionsOfExport
}
