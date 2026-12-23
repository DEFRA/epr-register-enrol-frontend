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
import { isFieldAskedFor } from './view-model.js'

// RA-935: the pages that add an approved ORS's missing Basel codes, recycling
// operations or conditions of export, on RA-492's add-ORS views with the
// application's rules. Shared by the update of an approved ORS and the
// response to a query on one, each of which supplies the `step`:
// - answer: the saved answer, or null
// - materialType: the application's material
// - render(viewData): the view, with the flow's back and cancel links
// - save(value, rerender): saves the answer; `rerender(message)` shows a
//   refusal on the page.

// `updatedKey` is the update's banner key under
// `pages.updateOverseasSite.updated`; `labelKey` the query response's field
// label under `pages.manageChangeRequests.respond.fieldLabels` and `rows`.
export const ANSWER_PAGES = {
  'recycling-operation': {
    field: 'operationCodes',
    view: 'accreditation/add-overseas-site/recycling-operation-details/index',
    updatedKey: 'recyclingOperations',
    labelKey: 'recyclingOperation'
  },
  'basel-codes': {
    field: 'baselCodes',
    view: 'accreditation/add-overseas-site/basel-convention-and-oecd-code/index',
    updatedKey: 'baselCodes',
    labelKey: 'baselCodes'
  },
  'conditions-of-export': {
    field: 'conditionsOfExport',
    view: 'accreditation/add-overseas-site/conditions-of-export/index',
    updatedKey: 'conditionsOfExport',
    labelKey: 'conditionsOfExport'
  }
}

// The view builders take an application id only for their own journey's
// links, which `step.render` replaces.
const NO_APPLICATION = null

function baselView(t, step, values, errors) {
  return step.render(buildBaselViewData(t, NO_APPLICATION, values, errors))
}

const baselCodes = {
  get(_request, _h, t, step) {
    const codes = step.answer ?? []
    return baselView(t, step, codes.length > 0 ? codes : [''], {})
  },
  post(request, _h, t, step) {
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
  get(_request, _h, t, step) {
    return recyclingView(t, step, step.answer ?? [], null)
  },
  post(request, _h, t, step) {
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

const RADIO_VALUE = { true: 'yes', false: 'no' }

function conditionsView(t, step, selected, error) {
  return step.render(
    buildConditionsViewData(t, NO_APPLICATION, selected, error)
  )
}

const conditionsOfExport = {
  get(_request, _h, t, step) {
    return conditionsView(t, step, RADIO_VALUE[step.answer], null)
  },
  post(request, _h, t, step) {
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

export const ANSWER_PAGE_ACTIONS = {
  'recycling-operation': recyclingOperation,
  'basel-codes': baselCodes,
  'conditions-of-export': conditionsOfExport
}

/**
 * The page's `action` (its GET or POST) as a flow's handler, open only while
 * the flow lists its field in `editableFields` and the material is asked it;
 * otherwise back to `backUrl`. The flow gives `answers` (by field), its
 * `materialType`, `backUrl` and the step's `save`.
 */
export function buildAnswerStep(slug, action) {
  const { field, view } = ANSWER_PAGES[slug]
  return (request, h, t, flow) => {
    const { editableFields, materialType, backUrl } = flow
    if (
      !editableFields.includes(field) ||
      !isFieldAskedFor(field, materialType)
    ) {
      return h.redirect(backUrl)
    }
    return action(request, h, t, {
      answer: flow.answers?.[field] ?? null,
      materialType,
      render: (viewData) =>
        h.view(view, { ...viewData, backLink: backUrl, cancelUrl: backUrl }),
      save: flow.save
    })
  }
}
