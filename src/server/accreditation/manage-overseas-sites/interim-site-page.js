import { statusCodes } from '../../common/constants/status-codes.js'
import { COUNTRIES } from '../../common/data/countries.js'
import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { INTERIM_OPERATION_CODES } from '../../common/helpers/interimSiteValidation.js'
import { conflictMessage } from '../../common/helpers/accreditationChangesService.js'
import { organisationIdFrom } from './session.js'
import {
  errorList,
  refused,
  refusedStatus,
  trimmedFields
} from './update/shared.js'
import { validateInterim } from './update/validation.js'

/**
 * The in-year interim site page (RA-682, generalised for RA-667). A flow
 * plugs in:
 * - `resolver`: `load(request, h)` gives the site the interim sites belong to
 *   (or `{ redirect }`), `existing(loaded, interimSiteId)` an existing interim
 *   site's current fields, `addition(loaded, changeId)` an added one's, and
 *   `save(request, h, loaded, call)` runs a change, returning null, the
 *   backend's `{ errors }` or `{ message }`, or a `{ redirect }`;
 * - `calls`: the backend calls for its actions, each given
 *   `{ organisationId, params, loaded }` first;
 * - `urls`: `back(params)` for back and cancel, `saved(params)` after a save;
 * - `actions`: which of INTERIM_ACTIONS it allows. Only their routes exist.
 * - `refusedOnParent(h, request, locale, loaded, result)` shows a refused
 *   remove or undo (`{ errors }` or `{ message }`) on the page it was taken
 *   from.
 */
export const INTERIM_ACTIONS = Object.freeze({
  add: 'add',
  change: 'change',
  remove: 'remove',
  editAddition: 'editAddition',
  removeAddition: 'removeAddition',
  undo: 'undo'
})

export const INTERIM_VIEW = 'accreditation/manage-overseas-sites/update/interim'

const TEXT_FIELDS = [
  'siteName',
  'addressLine1',
  'addressLine2',
  'townOrCity',
  'stateOrRegion',
  'postcode',
  'contactName',
  'contactEmail',
  'contactPhone'
]

const FIELDS = [...TEXT_FIELDS, 'country', 'operationCodes']

function formValues(payload) {
  return {
    ...trimmedFields(payload, [...TEXT_FIELDS, 'country']),
    operationCodes: [payload?.operationCodes ?? []].flat().filter(Boolean)
  }
}

function requestBody(values) {
  return {
    ...values,
    addressLine2: values.addressLine2 || null,
    stateOrRegion: values.stateOrRegion || null,
    postcode: values.postcode || null
  }
}

export function interimSitePage({
  resolver,
  calls,
  urls,
  actions,
  refusedOnParent
}) {
  const allowed = new Set(actions)

  function view(h, t, request, { isNew, values, errors = {}, pageError }) {
    const heading = t(
      `pages.updateOverseasSite.interim.${isNew ? 'addHeading' : 'changeHeading'}`
    )
    const back = urls.back(request.params)
    return h.view(INTERIM_VIEW, {
      pageTitle: heading,
      heading,
      backLink: back,
      cancelUrl: back,
      isNew,
      countryItems: [
        { value: '', text: '' },
        ...COUNTRIES.map((country) => ({
          value: country,
          text: country,
          selected: country === values.country
        }))
      ],
      codeItems: INTERIM_OPERATION_CODES.map((code) => ({
        value: code,
        text: t(
          `pages.addInterimSite.recyclingOperationDetails.operations.${code}`
        ),
        id: `operation-${code}`,
        checked: (values.operationCodes ?? []).includes(code),
        attributes: { 'data-testid': `operation-${code}` }
      })),
      values,
      errors,
      errorSummary: errorList(errors, pageError ?? null)
    })
  }

  const context = (request, loaded) => ({
    organisationId: organisationIdFrom(request),
    params: request.params,
    loaded
  })

  // `locked` holds a changed interim site's country and recycling operations,
  // which stay as they are whatever is posted.
  async function save(request, h, t, loaded, { locked, call }) {
    const isNew = !locked
    const values = { ...formValues(request.payload), ...locked }
    const errors = validateInterim(t, values, { isNew })
    if (Object.keys(errors).length > 0) {
      return view(h, t, request, { isNew, values, errors }).code(
        statusCodes.badRequest
      )
    }
    const result = await resolver.save(request, h, loaded, () =>
      call(context(request, loaded), requestBody(values))
    )
    if (result?.redirect) {
      return result.redirect
    }
    if (result) {
      return view(h, t, request, {
        isNew,
        values,
        ...refused(t, result, FIELDS)
      }).code(refusedStatus(result))
    }
    return h.redirect(urls.saved(request.params))
  }

  const back = (request, h) => h.redirect(urls.back(request.params))

  function controller(run) {
    return {
      async handler(request, h) {
        const loaded = await resolver.load(request, h)
        if (loaded.redirect) {
          return loaded.redirect
        }
        return run(request, h, getLocaleAndTranslator(request), loaded)
      }
    }
  }

  // A draft change that goes straight to the backend: one already gone just
  // returns to the page it was taken from.
  function draftChange(call, after) {
    return controller(async (request, h, locale, loaded) => {
      try {
        await call(context(request, loaded), request.params.changeId)
      } catch (err) {
        if (err.status === statusCodes.conflict) {
          return refusedOnParent(h, request, locale, loaded, {
            message: conflictMessage(err)
          })
        }
        if (err.status !== statusCodes.notFound) {
          throw err
        }
        return back(request, h)
      }
      return h.redirect(after(request.params))
    })
  }

  const routes = []
  const route = (action, method, path, built) => {
    if (allowed.has(action)) {
      routes.push({ method, path, ...built })
    }
  }

  route(
    INTERIM_ACTIONS.add,
    'GET',
    '/interim-sites/new',
    controller((request, h, { t }) =>
      view(h, t, request, { isNew: true, values: { operationCodes: [] } })
    )
  )
  route(
    INTERIM_ACTIONS.add,
    'POST',
    '/interim-sites/new',
    controller((request, h, { t }, loaded) =>
      save(request, h, t, loaded, { call: calls.add })
    )
  )
  route(
    INTERIM_ACTIONS.change,
    'GET',
    '/interim-sites/{interimSiteId}',
    controller((request, h, { t }, loaded) => {
      const fields = resolver.existing(loaded, request.params.interimSiteId)
      return fields
        ? view(h, t, request, { isNew: false, values: fields })
        : back(request, h)
    })
  )
  route(
    INTERIM_ACTIONS.change,
    'POST',
    '/interim-sites/{interimSiteId}',
    controller((request, h, { t }, loaded) => {
      const { interimSiteId } = request.params
      const fields = resolver.existing(loaded, interimSiteId)
      if (!fields) {
        return back(request, h)
      }
      return save(request, h, t, loaded, {
        locked: {
          country: fields.country,
          operationCodes: fields.operationCodes
        },
        call: (ctx, body) => calls.change(ctx, interimSiteId, body)
      })
    })
  )
  route(
    INTERIM_ACTIONS.remove,
    'POST',
    '/interim-sites/{interimSiteId}/remove',
    controller(async (request, h, locale, loaded) => {
      const result = await resolver.save(request, h, loaded, () =>
        calls.remove(context(request, loaded), request.params.interimSiteId)
      )
      if (result?.redirect) {
        return result.redirect
      }
      if (result) {
        return refusedOnParent(h, request, locale, loaded, result)
      }
      return h.redirect(urls.saved(request.params))
    })
  )
  route(
    INTERIM_ACTIONS.editAddition,
    'GET',
    '/interim-site-changes/{changeId}',
    controller((request, h, { t }, loaded) => {
      const values = resolver.addition(loaded, request.params.changeId)
      return values
        ? view(h, t, request, { isNew: true, values })
        : back(request, h)
    })
  )
  route(
    INTERIM_ACTIONS.editAddition,
    'POST',
    '/interim-site-changes/{changeId}',
    controller((request, h, { t }, loaded) => {
      const { changeId } = request.params
      if (!resolver.addition(loaded, changeId)) {
        return back(request, h)
      }
      return save(request, h, t, loaded, {
        call: (ctx, body) => calls.changeAddition(ctx, changeId, body)
      })
    })
  )
  route(
    INTERIM_ACTIONS.removeAddition,
    'POST',
    '/interim-site-changes/{changeId}/remove',
    draftChange(calls.removeAddition, urls.saved)
  )
  route(
    INTERIM_ACTIONS.undo,
    'POST',
    '/interim-site-changes/{changeId}/undo',
    draftChange(calls.undo, urls.back)
  )

  return {
    routes(base, options) {
      return routes.map((definition) => ({
        ...definition,
        path: `${base}${definition.path}`,
        options
      }))
    }
  }
}
