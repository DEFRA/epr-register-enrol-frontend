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
 * The in-year interim site page. A flow
 * plugs in:
 * - `resolver`: `load(request, h)` gives the site the interim sites belong to
 *   (or `{ redirect }`), `existing(loaded, interimSiteId)` an existing interim
 *   site's current fields, `addition(loaded, changeId)` an added one's, and
 *   `save(request, h, loaded, call)` runs a change, returning null, the
 *   backend's `{ errors }` or `{ message }`, or a `{ redirect }`;
 * - `calls`: the backend calls for its actions, each given
 *   `{ organisationId, params, loaded }` first;
 * - `urls`: `back(params)` for back and cancel, `saved(params)` after a save;
 * - `resolver.additionLocked(loaded, changeId)` (optional): true when an added
 *   interim site's country and recycling operations stay as they are (a queried
 *   item's submitted additions; only a site added in the response can change them);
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

// `page` below is the flow's { resolver, calls, urls, refusedOnParent }.

function renderInterim(
  page,
  h,
  t,
  request,
  { isNew, values, errors = {}, pageError }
) {
  const heading = t(
    `pages.updateOverseasSite.interim.${isNew ? 'addHeading' : 'changeHeading'}`
  )
  const backUrl = page.urls.back(request.params)
  return h.view(INTERIM_VIEW, {
    pageTitle: heading,
    heading,
    backLink: backUrl,
    cancelUrl: backUrl,
    // Country and operations can be edited only on a new site.
    detailsEditable: isNew,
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

const callContext = (request, loaded) => ({
  organisationId: organisationIdFrom(request),
  params: request.params,
  loaded
})

const goBack = (page, request, h) => h.redirect(page.urls.back(request.params))

// `locked` holds a changed interim site's country and recycling operations,
// which stay as they are whatever is posted.
async function saveInterim(page, request, h, t, loaded, { locked, call }) {
  const isNew = !locked
  const values = { ...formValues(request.payload), ...locked }
  const errors = validateInterim(t, values, { detailsEditable: isNew })
  if (Object.keys(errors).length > 0) {
    return renderInterim(page, h, t, request, {
      isNew,
      values,
      errors
    }).code(statusCodes.badRequest)
  }
  const result = await page.resolver.save(request, h, loaded, () =>
    call(callContext(request, loaded), requestBody(values))
  )
  if (result?.redirect) {
    return result.redirect
  }
  if (result) {
    return renderInterim(page, h, t, request, {
      isNew,
      values,
      ...refused(t, result, FIELDS)
    }).code(refusedStatus(result))
  }
  return h.redirect(page.urls.saved(request.params))
}

function controller(page, run) {
  return {
    async handler(request, h) {
      const loaded = await page.resolver.load(request, h)
      if (loaded.redirect) {
        return loaded.redirect
      }
      return run(request, h, getLocaleAndTranslator(request), loaded)
    }
  }
}

// A draft change that goes straight to the backend: one already gone just
// returns to the page it was taken from.
function draftChange(page, call, after) {
  return controller(page, async (request, h, locale, loaded) => {
    try {
      await call(callContext(request, loaded), request.params.changeId)
    } catch (err) {
      if (err.status === statusCodes.conflict) {
        return page.refusedOnParent(h, request, locale, loaded, {
          message: conflictMessage(err)
        })
      }
      if (err.status !== statusCodes.notFound) {
        throw err
      }
      return goBack(page, request, h)
    }
    return h.redirect(after(request.params))
  })
}

const showNew = (page) =>
  controller(page, (request, h, { t }) =>
    renderInterim(page, h, t, request, {
      isNew: true,
      values: { operationCodes: [] }
    })
  )

const saveNew = (page) =>
  controller(page, (request, h, { t }, loaded) =>
    saveInterim(page, request, h, t, loaded, { call: page.calls.add })
  )

const showExisting = (page) =>
  controller(page, (request, h, { t }, loaded) => {
    const fields = page.resolver.existing(loaded, request.params.interimSiteId)
    return fields
      ? renderInterim(page, h, t, request, {
          isNew: false,
          values: fields
        })
      : goBack(page, request, h)
  })

const saveExisting = (page) =>
  controller(page, (request, h, { t }, loaded) => {
    const { interimSiteId } = request.params
    const fields = page.resolver.existing(loaded, interimSiteId)
    if (!fields) {
      return goBack(page, request, h)
    }
    return saveInterim(page, request, h, t, loaded, {
      locked: {
        country: fields.country,
        operationCodes: fields.operationCodes
      },
      call: (ctx, body) => page.calls.change(ctx, interimSiteId, body)
    })
  })

const removeExisting = (page) =>
  controller(page, async (request, h, locale, loaded) => {
    const result = await page.resolver.save(request, h, loaded, () =>
      page.calls.remove(
        callContext(request, loaded),
        request.params.interimSiteId
      )
    )
    if (result?.redirect) {
      return result.redirect
    }
    if (result) {
      return page.refusedOnParent(h, request, locale, loaded, result)
    }
    return h.redirect(page.urls.saved(request.params))
  })

const additionLocked = (page, loaded, changeId) =>
  Boolean(page.resolver.additionLocked?.(loaded, changeId))

const showAddition = (page) =>
  controller(page, (request, h, { t }, loaded) => {
    const values = page.resolver.addition(loaded, request.params.changeId)
    return values
      ? renderInterim(page, h, t, request, {
          isNew: !additionLocked(page, loaded, request.params.changeId),
          values
        })
      : goBack(page, request, h)
  })

const saveAddition = (page) =>
  controller(page, (request, h, { t }, loaded) => {
    const { changeId } = request.params
    const fields = page.resolver.addition(loaded, changeId)
    if (!fields) {
      return goBack(page, request, h)
    }
    return saveInterim(page, request, h, t, loaded, {
      locked: additionLocked(page, loaded, changeId)
        ? { country: fields.country, operationCodes: fields.operationCodes }
        : undefined,
      call: (ctx, body) => page.calls.changeAddition(ctx, changeId, body)
    })
  })

const INTERIM_ROUTES = [
  [INTERIM_ACTIONS.add, 'GET', '/interim-sites/new', showNew],
  [INTERIM_ACTIONS.add, 'POST', '/interim-sites/new', saveNew],
  [
    INTERIM_ACTIONS.change,
    'GET',
    '/interim-sites/{interimSiteId}',
    showExisting
  ],
  [
    INTERIM_ACTIONS.change,
    'POST',
    '/interim-sites/{interimSiteId}',
    saveExisting
  ],
  [
    INTERIM_ACTIONS.remove,
    'POST',
    '/interim-sites/{interimSiteId}/remove',
    removeExisting
  ],
  [
    INTERIM_ACTIONS.editAddition,
    'GET',
    '/interim-site-changes/{changeId}',
    showAddition
  ],
  [
    INTERIM_ACTIONS.editAddition,
    'POST',
    '/interim-site-changes/{changeId}',
    saveAddition
  ],
  [
    INTERIM_ACTIONS.removeAddition,
    'POST',
    '/interim-site-changes/{changeId}/remove',
    (page) => draftChange(page, page.calls.removeAddition, page.urls.saved)
  ],
  [
    INTERIM_ACTIONS.undo,
    'POST',
    '/interim-site-changes/{changeId}/undo',
    (page) => draftChange(page, page.calls.undo, page.urls.back)
  ]
]

export function interimSitePage({
  resolver,
  calls,
  urls,
  actions,
  refusedOnParent
}) {
  const page = { resolver, calls, urls, refusedOnParent }
  const allowed = new Set(actions)
  const routes = INTERIM_ROUTES.filter(([action]) => allowed.has(action)).map(
    ([, method, path, build]) => ({ method, path, ...build(page) })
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
