import { statusCodes } from '../../common/constants/status-codes.js'
import { COUNTRIES } from '../../common/data/countries.js'
import { BASEL_OECD_CODES } from '../../common/data/baselOecdCodes.js'
import {
  ITEM_STATUSES,
  isNewOrs
} from '../../common/constants/changeRequests.js'
import {
  accreditationChangesService,
  validationErrors
} from '../../common/helpers/accreditationChangesService.js'
import { validateSiteLocationFields } from '../../common/helpers/overseasSiteLocationValidation.js'
import {
  MAX_REPATRIATED_WORDS,
  applicableCodesForMaterialType,
  countWords,
  requiresConditionsOfExport,
  validateBaselCodes,
  validateOrsContactDetails,
  validateRecyclingOperationCodes,
  validateRepatriatedLoads,
  validateSiteName
} from '../../common/helpers/overseasSiteAnswerValidation.js'
import { INTERIM_OPERATION_CODES } from '../../common/helpers/interimSiteValidation.js'
import { orsFullAddressLine } from '../../common/helpers/orsAddress.js'
import { buildTextareaInput } from '../../accreditation/add-overseas-site/repatriated-loads/controller.js'
import { buildViewData as conditionsOfExportViewData } from '../../accreditation/add-overseas-site/conditions-of-export/controller.js'
import {
  VIEWS as UPDATE_VIEWS,
  errorList
} from '../../accreditation/manage-overseas-sites/update/shared.js'
import { validateInterim } from '../../accreditation/manage-overseas-sites/update/validation.js'
import { loadChangeApplication } from '../change-application/controller.js'
import { manageCaption } from '../helpers/manage-page.js'
import {
  NEW_SITE_STEPS,
  changeApplicationUrl,
  newSiteInterimSiteUrl,
  newSiteStepUrl,
  overseasSitesUrl
} from '../helpers/manage-urls.js'

// RA-659: adding a brand-new ORS to the registration, on the manage path for
// any registered exporter, accredited or not. Each step saves to the
// registration's draft, so the operator can leave and come back: the name
// starts the ORS, then location, contact, recycling operations, Basel/OECD
// codes, rejected or returned loads and (Steel and Aluminium only) conditions
// of export, then check your answers, where interim sites are added. User,
// 2026-12-03: a new ORS takes every detail re-accreditation's add-ORS
// journey does, not only Figma's shorter set; it needs no BES evidence, which
// re-accreditation asks for only on an approved ORS. Figma's "add to an
// existing accreditation?" page is left out (RA-667). The pages are the
// add-overseas-site and RA-682 interim site journeys', with their validation.

const FROM_CYA = 'check-your-answers'
const MAX_BASEL_CODES = 3
const BASEL_GUIDANCE_URL =
  'https://www.gov.uk/government/publications/waste-shipments-regulation-wsr-consolidated-waste-list'

const VIEWS = {
  siteName: 'accreditation/add-overseas-site/site-name/index',
  location: 'accreditation/add-overseas-site/site-location/index',
  contact: 'accreditation/add-overseas-site/site-contact-details/index',
  recycling:
    'accreditation/add-overseas-site/recycling-operation-details/index',
  baselCodes:
    'accreditation/add-overseas-site/basel-convention-and-oecd-code/index',
  repatriatedLoads: 'accreditation/add-overseas-site/repatriated-loads/index',
  conditionsOfExport:
    'accreditation/add-overseas-site/conditions-of-export/index',
  interim: UPDATE_VIEWS.interim,
  checkYourAnswers: 'manage/new-overseas-site/check-your-answers'
}

const LOCATION_FIELDS = [
  'addressLine1',
  'addressLine2',
  'townOrCity',
  'stateOrRegion',
  'postcode',
  'country',
  'coordinates'
]

const INTERIM_TEXT_FIELDS = [
  'siteName',
  'addressLine1',
  'addressLine2',
  'townOrCity',
  'stateOrRegion',
  'postcode',
  'country',
  'contactName',
  'contactEmail',
  'contactPhone'
]

const trimmed = (payload, key) => {
  const value = payload?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

function codesFrom(raw) {
  const values = Array.isArray(raw) ? raw : [raw]
  return values
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean)
}

const text = (ctx, key) => ctx.t(`pages.addOverseasSite.${key}`)

const registrationKey = ({ context }) => [
  context.reExOrganisationId,
  context.registrationId,
  context.materialType
]

const needsConditionsOfExport = (ctx) =>
  requiresConditionsOfExport(ctx.context.materialType)

// The step before check your answers, which depends on the material.
const lastStep = (ctx) =>
  needsConditionsOfExport(ctx)
    ? NEW_SITE_STEPS.conditionsOfExport
    : NEW_SITE_STEPS.repatriatedLoads

const stepIn = (step, ctx) => (typeof step === 'function' ? step(ctx) : step)

// ASP.NET may send a ValidationProblem's error keys in either case.
function apiErrorFor(errors, field) {
  const key = Object.keys(errors).find(
    (name) => name.toLowerCase() === field.toLowerCase()
  )
  return key ? [errors[key]].flat().find(Boolean) : null
}

// --- The Basel/OECD codes step's own form --------------------------------------

function baselCodesFrom(payload) {
  const count = Number.parseInt(payload?.visibleCount, 10)
  const visible = Math.min(
    Math.max(Number.isNaN(count) ? 1 : count, 1),
    MAX_BASEL_CODES
  )
  return Array.from({ length: visible }, (_, i) =>
    trimmed(payload, `code-${i}`).toUpperCase()
  )
}

// Adding or removing a code row redraws the page; nothing is saved until
// Continue.
function baselRowAction(action, codes) {
  if (action === 'addCode') {
    return codes.length < MAX_BASEL_CODES ? [...codes, ''] : codes
  }
  if (action?.startsWith('removeCode-')) {
    const index = Number.parseInt(action.replace('removeCode-', ''), 10)
    const kept = codes.filter((_, i) => i !== index)
    return kept.length > 0 ? kept : ['']
  }
  return null
}

// --- The steps ----------------------------------------------------------------

const STEPS = {
  [NEW_SITE_STEPS.siteName]: {
    fields: { siteName: 'siteName' },
    read: (item) => ({ siteName: item?.siteName ?? '' }),
    parse: (payload) => ({ siteName: trimmed(payload, 'siteName') }),
    validate: (ctx, values) => {
      const error = validateSiteName(ctx.t, values.siteName)
      return error ? { siteName: error } : {}
    },
    render: (h, ctx, values, errors) =>
      h.view(VIEWS.siteName, {
        pageTitle: text(ctx, 'siteName.title'),
        heading: text(ctx, 'siteName.heading'),
        label: text(ctx, 'siteName.label'),
        hint: text(ctx, 'siteName.hint'),
        ...ctx.links,
        siteName: values.siteName,
        error: errors.siteName ?? null
      }),
    previous: null,
    next: NEW_SITE_STEPS.location
  },

  [NEW_SITE_STEPS.location]: {
    fields: Object.fromEntries(LOCATION_FIELDS.map((field) => [field, field])),
    read: (item) =>
      Object.fromEntries(
        LOCATION_FIELDS.map((field) => [field, item.answers?.[field] ?? ''])
      ),
    parse: (payload) =>
      Object.fromEntries(
        LOCATION_FIELDS.map((field) => [field, trimmed(payload, field)])
      ),
    validate: (ctx, values) => validateSiteLocationFields(ctx.t, values),
    render: (h, ctx, fields, errors) =>
      h.view(VIEWS.location, {
        pageTitle: text(ctx, 'siteLocation.title'),
        heading: text(ctx, 'siteLocation.heading'),
        ...ctx.links,
        countries: COUNTRIES,
        fields,
        errors
      }),
    previous: NEW_SITE_STEPS.siteName,
    next: NEW_SITE_STEPS.contactDetails
  },

  [NEW_SITE_STEPS.contactDetails]: {
    fields: {
      siteContactName: 'contactName',
      siteContactEmail: 'contactEmail',
      siteContactPhone: 'contactPhone'
    },
    read: (item) => ({
      siteContactName: item.answers?.contactName ?? '',
      siteContactEmail: item.answers?.contactEmail ?? '',
      siteContactPhone: item.answers?.contactPhone ?? ''
    }),
    parse: (payload) => ({
      siteContactName: trimmed(payload, 'siteContactName'),
      siteContactEmail: trimmed(payload, 'siteContactEmail'),
      siteContactPhone: trimmed(payload, 'siteContactPhone')
    }),
    validate: (ctx, values) => validateOrsContactDetails(ctx.t, values),
    render: (h, ctx, fields, errors) =>
      h.view(VIEWS.contact, {
        pageTitle: text(ctx, 'siteContactDetails.title'),
        heading: text(ctx, 'siteContactDetails.heading'),
        ...ctx.links,
        fields,
        errors
      }),
    previous: NEW_SITE_STEPS.location,
    next: NEW_SITE_STEPS.recyclingOperations
  },

  [NEW_SITE_STEPS.recyclingOperations]: {
    fields: { recyclingOperationCodes: 'operationCodes' },
    read: (item) => ({
      recyclingOperationCodes: item.answers?.operationCodes ?? []
    }),
    parse: (payload) => ({
      recyclingOperationCodes: codesFrom(payload?.recyclingOperationCodes)
    }),
    validate: (ctx, values) => {
      const error = validateRecyclingOperationCodes(
        ctx.t,
        values.recyclingOperationCodes,
        ctx.context.materialType
      )
      return error ? { recyclingOperationCodes: error } : {}
    },
    render: (h, ctx, values, errors) =>
      h.view(VIEWS.recycling, {
        pageTitle: text(ctx, 'recyclingOperationDetails.title'),
        heading: text(ctx, 'recyclingOperationDetails.heading'),
        label: text(ctx, 'recyclingOperationDetails.label'),
        ...ctx.links,
        options: applicableCodesForMaterialType(ctx.context.materialType).map(
          (code) => ({
            value: code,
            text: text(ctx, `recyclingOperationDetails.operations.${code}`),
            checked: values.recyclingOperationCodes.includes(code)
          })
        ),
        error: errors.recyclingOperationCodes ?? null
      }),
    previous: NEW_SITE_STEPS.contactDetails,
    next: NEW_SITE_STEPS.baselCodes
  },

  // Its errors are keyed by the code's row, as the template shows them; a
  // refusal from the backend goes against the first row.
  [NEW_SITE_STEPS.baselCodes]: {
    fields: { 0: 'baselOecdCodes' },
    read: (item) => {
      const codes = item.answers?.baselOecdCodes ?? []
      return { codes: codes.length > 0 ? codes : [''] }
    },
    parse: (payload) => ({ codes: baselCodesFrom(payload) }),
    rowAction: (payload, values) =>
      baselRowAction(payload?.action, values.codes),
    validate: (ctx, values) => validateBaselCodes(values.codes, ctx.t),
    body: (values) => ({ baselOecdCodes: values.codes.filter(Boolean) }),
    render: (h, ctx, values, errors) =>
      h.view(VIEWS.baselCodes, {
        pageTitle: text(ctx, 'baselAndOecdCodes.title'),
        heading: text(ctx, 'baselAndOecdCodes.heading'),
        codeLabel: text(ctx, 'baselAndOecdCodes.codeLabel'),
        hint: text(ctx, 'baselAndOecdCodes.hint'),
        chooseOption: text(ctx, 'baselAndOecdCodes.chooseOption'),
        noMatchesFound: text(ctx, 'baselAndOecdCodes.noMatchesFound'),
        errorSummaryTitle: ctx.t('common.errorSummaryTitle'),
        guidanceLinkUrl: BASEL_GUIDANCE_URL,
        guidanceLinkText: text(ctx, 'baselAndOecdCodes.guidanceLinkText'),
        addCodeButtonLabel: text(ctx, 'baselAndOecdCodes.addCodeButton'),
        removeCodeButtonLabel: text(ctx, 'baselAndOecdCodes.removeCodeButton'),
        ...ctx.links,
        baselOecdCodes: BASEL_OECD_CODES,
        codes: values.codes.map((value, index) => ({
          index,
          value,
          error: errors[index]
        })),
        visibleCount: values.codes.length,
        canAddMore: values.codes.length < MAX_BASEL_CODES,
        canRemove: values.codes.length > 1,
        errors
      }),
    previous: NEW_SITE_STEPS.recyclingOperations,
    next: NEW_SITE_STEPS.repatriatedLoads
  },

  [NEW_SITE_STEPS.repatriatedLoads]: {
    fields: { repatriatedLoads: 'repatriatedLoads' },
    read: (item) => ({
      repatriatedLoads: item.answers?.rejectedLoadsArrangements ?? ''
    }),
    parse: (payload) => ({
      repatriatedLoads: trimmed(payload, 'repatriatedLoads')
    }),
    validate: (ctx, values) => {
      const invalid = validateRepatriatedLoads(ctx.t, values.repatriatedLoads)
      return invalid ? { repatriatedLoads: invalid.message } : {}
    },
    render: (h, ctx, values, errors) => {
      const error = errors.repatriatedLoads ?? null
      return h.view(VIEWS.repatriatedLoads, {
        pageTitle: text(ctx, 'repatriatedLoads.title'),
        heading: text(ctx, 'repatriatedLoads.heading'),
        ...ctx.links,
        textareaInput: buildTextareaInput(
          ctx.t,
          values.repatriatedLoads,
          error,
          Boolean(error) &&
            countWords(values.repatriatedLoads) > MAX_REPATRIATED_WORDS
        ),
        error
      })
    },
    previous: NEW_SITE_STEPS.baselCodes,
    next: (ctx) =>
      needsConditionsOfExport(ctx)
        ? NEW_SITE_STEPS.conditionsOfExport
        : NEW_SITE_STEPS.checkYourAnswers
  },

  [NEW_SITE_STEPS.conditionsOfExport]: {
    fields: { conditionsOfExport: 'conditionsOfExport' },
    read: (item) => {
      const answer = item.answers?.conditionsOfExport
      if (answer === true) {
        return { conditionsOfExport: 'yes' }
      }
      return { conditionsOfExport: answer === false ? 'no' : null }
    },
    parse: (payload) => ({
      conditionsOfExport: trimmed(payload, 'conditionsOfExport') || null
    }),
    validate: (ctx, values) =>
      ['yes', 'no'].includes(values.conditionsOfExport)
        ? {}
        : {
            conditionsOfExport: text(
              ctx,
              'conditionsOfExport.validation.required'
            )
          },
    body: (values) => ({
      conditionsOfExport: values.conditionsOfExport === 'yes'
    }),
    render: (h, ctx, values, errors) =>
      h.view(VIEWS.conditionsOfExport, {
        ...conditionsOfExportViewData(
          ctx.t,
          null,
          values.conditionsOfExport,
          errors.conditionsOfExport ?? null
        ),
        ...ctx.links
      }),
    previous: NEW_SITE_STEPS.repatriatedLoads,
    next: NEW_SITE_STEPS.checkYourAnswers
  }
}

// --- Loading ------------------------------------------------------------------

const isFromCya = (request) => request.query?.from === FROM_CYA

function stepUrl(ctx, step) {
  return newSiteStepUrl(
    ctx.request.params,
    ctx.item.itemId,
    step,
    ctx.currentLocale
  )
}

// Back goes to the step before, or to check your answers when the step was
// opened from there; Cancel leaves the journey for the manage ORS page, with
// what has been saved kept in the draft.
function linksFor(ctx, step) {
  const sitesUrl = overseasSitesUrl(ctx.request.params, ctx.currentLocale)
  let back = sitesUrl
  if (ctx.item && isFromCya(ctx.request)) {
    back = stepUrl(ctx, NEW_SITE_STEPS.checkYourAnswers)
  } else if (ctx.item && step.previous) {
    back = stepUrl(ctx, step.previous)
  }
  return {
    continueButton: ctx.t('common.continue'),
    cancelLink: ctx.t('pages.manageOverseasSites.cancel'),
    backLink: back,
    cancelUrl: sitesUrl
  }
}

const findNewSite = (draft, itemId) =>
  draft?.sites?.find(
    (site) =>
      isNewOrs(site) &&
      site.status === ITEM_STATUSES.inProgress &&
      String(site.itemId).toLowerCase() === String(itemId).toLowerCase()
  ) ?? null

/**
 * The page's context: the manage page's, and with an itemId the draft's new
 * ORS. Returns { response } instead when the page must not render: the
 * change application's refusals (including RA-698's open query), or, for an
 * item no longer in the draft, the change application.
 */
async function load(request, h) {
  const { itemId } = request.params
  const loaded = await loadChangeApplication(request, h, {
    draft: Boolean(itemId)
  })
  if (loaded.response) {
    return loaded
  }
  const { t, currentLocale, context, draft } = loaded
  const item = itemId ? findNewSite(draft, itemId) : null
  if (itemId && !item) {
    return {
      response: h.redirect(changeApplicationUrl(request.params, currentLocale))
    }
  }
  // The shared step templates caption themselves from here.
  request.app.applicationHeader = { captionText: manageCaption(context, t) }
  return { ctx: { request, t, currentLocale, context, item } }
}

// The form's errors from the backend's refusal: against each field it names,
// or the first field when it names none.
function refusalErrors(ctx, fields, err) {
  const apiErrors = validationErrors(err)
  const named = Object.entries(fields).filter(([, apiKey]) =>
    apiErrorFor(apiErrors, apiKey)
  )
  const [first] = Object.entries(fields)
  return Object.fromEntries(
    (named.length > 0 ? named : [first]).map(([formKey, apiKey]) => [
      formKey,
      apiErrorFor(apiErrors, apiKey) ??
        ctx.t('pages.manageOverseasSites.saveRefused')
    ])
  )
}

const bodyFor = (step, values) =>
  step.body
    ? step.body(values)
    : Object.fromEntries(
        Object.entries(step.fields).map(([formKey, apiKey]) => [
          apiKey,
          values[formKey]
        ])
      )

async function save(ctx, step, values) {
  const body = bodyFor(step, values)
  if (!ctx.item) {
    const created = await accreditationChangesService.addNewSite(
      ...registrationKey(ctx),
      body
    )
    return created.itemId
  }
  await accreditationChangesService.patchNewSite(
    ...registrationKey(ctx),
    ctx.item.itemId,
    body
  )
  return ctx.item.itemId
}

// 404: the ORS (or interim site) has gone from the draft. 409: the draft
// can't take it (the regulator may hold it, or another tab changed it).
const leavesTheJourney = (err) =>
  err.status === statusCodes.notFound || err.status === statusCodes.conflict

function withLoaded(prepare, action) {
  return {
    async handler(request, h) {
      const { ctx, response } = await load(request, h)
      if (response) {
        return response
      }
      prepare?.(ctx)
      return action(ctx, h)
    }
  }
}

function stepControllers(name) {
  const step = STEPS[name]
  const run = (action) =>
    withLoaded((ctx) => {
      ctx.links = linksFor(ctx, {
        ...step,
        previous: stepIn(step.previous, ctx)
      })
    }, action)

  return {
    get: run((ctx, h) => step.render(h, ctx, step.read(ctx.item), {})),
    post: run(async (ctx, h) => {
      const values = step.parse(ctx.request.payload)
      const redrawn = step.rowAction?.(ctx.request.payload, values)
      if (redrawn) {
        return step.render(h, ctx, { ...values, codes: redrawn }, {})
      }
      const invalid = (errors) =>
        step.render(h, ctx, values, errors).code(statusCodes.badRequest)

      const errors = step.validate(ctx, values)
      if (Object.keys(errors).length > 0) {
        return invalid(errors)
      }
      let itemId
      try {
        itemId = await save(ctx, step, values)
      } catch (err) {
        if (err.status === statusCodes.badRequest) {
          return invalid(refusalErrors(ctx, step.fields, err))
        }
        if (leavesTheJourney(err)) {
          return h.redirect(
            changeApplicationUrl(ctx.request.params, ctx.currentLocale)
          )
        }
        throw err
      }
      const next = isFromCya(ctx.request)
        ? NEW_SITE_STEPS.checkYourAnswers
        : stepIn(step.next, ctx)
      return h.redirect(
        newSiteStepUrl(ctx.request.params, itemId, next, ctx.currentLocale)
      )
    })
  }
}

export const newSiteStepControllers = Object.fromEntries(
  Object.keys(STEPS).map((name) => [name, stepControllers(name)])
)

// --- Interim sites ------------------------------------------------------------

const interimAdditions = (item) =>
  (item.interimSiteChanges ?? []).filter(
    (change) => change.action === 'add' && change.proposed
  )

const interimLine = (details) =>
  [details.siteName, details.country, ...(details.operationCodes ?? [])]
    .filter(Boolean)
    .join(', ')

function interimValues(payload) {
  return {
    ...Object.fromEntries(
      INTERIM_TEXT_FIELDS.map((field) => [field, trimmed(payload, field)])
    ),
    operationCodes: codesFrom(payload?.operationCodes)
  }
}

function interimBody(values) {
  return {
    ...values,
    addressLine2: values.addressLine2 || null,
    stateOrRegion: values.stateOrRegion || null,
    postcode: values.postcode || null
  }
}

const cyaUrl = (ctx) => stepUrl(ctx, NEW_SITE_STEPS.checkYourAnswers)

// Every field of a new ORS's interim site can be entered, whether it is being
// added or changed, so the page is RA-682's add form either way.
function interimView(h, ctx, { isNew, values, errors = {} }) {
  const heading = ctx.t(
    isNew
      ? 'pages.updateOverseasSite.interim.addHeading'
      : 'pages.updateOverseasSite.interim.changeHeading'
  )
  return h.view(VIEWS.interim, {
    pageTitle: heading,
    heading,
    backLink: cyaUrl(ctx),
    cancelUrl: cyaUrl(ctx),
    isNew: true,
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
      text: code,
      id: `operation-${code}`,
      checked: (values.operationCodes ?? []).includes(code),
      attributes: { 'data-testid': `operation-${code}` }
    })),
    values,
    errors,
    errorSummary: errorList(errors)
  })
}

const INTERIM_API_FIELDS = Object.fromEntries(
  [...INTERIM_TEXT_FIELDS, 'operationCodes'].map((field) => [field, field])
)

const isNewInterim = (request) => request.params.changeId === 'new'

const findAddition = (ctx) =>
  interimAdditions(ctx.item).find(
    (change) =>
      String(change.changeId).toLowerCase() ===
      String(ctx.request.params.changeId).toLowerCase()
  ) ?? null

export const newSiteInterimControllers = {
  get: withLoaded(null, (ctx, h) => {
    if (isNewInterim(ctx.request)) {
      return interimView(h, ctx, { isNew: true, values: {} })
    }
    const addition = findAddition(ctx)
    if (!addition) {
      return h.redirect(cyaUrl(ctx))
    }
    return interimView(h, ctx, { isNew: false, values: addition.proposed })
  }),

  post: withLoaded(null, async (ctx, h) => {
    const isNew = isNewInterim(ctx.request)
    const addition = isNew ? null : findAddition(ctx)
    if (!isNew && !addition) {
      return h.redirect(cyaUrl(ctx))
    }
    const values = interimValues(ctx.request.payload)
    const errors = validateInterim(ctx.t, values, { isNew: true })
    if (Object.keys(errors).length > 0) {
      return interimView(h, ctx, { isNew, values, errors }).code(
        statusCodes.badRequest
      )
    }
    try {
      if (isNew) {
        await accreditationChangesService.addNewSiteInterimSite(
          ...registrationKey(ctx),
          ctx.item.itemId,
          interimBody(values)
        )
      } else {
        await accreditationChangesService.changeNewSiteInterimSite(
          ...registrationKey(ctx),
          ctx.item.itemId,
          addition.changeId,
          interimBody(values)
        )
      }
    } catch (err) {
      if (err.status === statusCodes.badRequest) {
        return interimView(h, ctx, {
          isNew,
          values,
          errors: refusalErrors(ctx, INTERIM_API_FIELDS, err)
        }).code(statusCodes.badRequest)
      }
      if (leavesTheJourney(err)) {
        return h.redirect(cyaUrl(ctx))
      }
      throw err
    }
    return h.redirect(cyaUrl(ctx))
  }),

  remove: withLoaded(null, async (ctx, h) => {
    try {
      await accreditationChangesService.removeNewSiteInterimSite(
        ...registrationKey(ctx),
        ctx.item.itemId,
        ctx.request.params.changeId
      )
    } catch (err) {
      if (!leavesTheJourney(err)) {
        throw err
      }
    }
    return h.redirect(cyaUrl(ctx))
  })
}

// --- Check your answers -------------------------------------------------------

function conditionsOfExportValue(ctx, answer) {
  if (answer == null) {
    return ''
  }
  return answer ? ctx.t('common.yes') : ctx.t('common.no')
}

function cyaRows(ctx) {
  const { item } = ctx
  const answers = item.answers ?? {}
  const changeUrl = (step) => `${stepUrl(ctx, step)}?from=${FROM_CYA}`
  const label = (key) => ctx.t(`pages.manageChangeRequests.respond.${key}`)
  const row = (id, rowLabel, value, step) => ({
    id,
    label: rowLabel,
    value: value ?? '',
    changeUrl: changeUrl(step)
  })
  const cyaLabel = (key) => text(ctx, `cya.rows.${key}`)
  const rows = [
    row(
      'site-name',
      label('rows.siteName'),
      item.siteName,
      NEW_SITE_STEPS.siteName
    ),
    row(
      'location',
      label('fieldLabels.location'),
      orsFullAddressLine(answers),
      NEW_SITE_STEPS.location
    ),
    row(
      'contact-name',
      label('fieldLabels.contactName'),
      answers.contactName,
      NEW_SITE_STEPS.contactDetails
    ),
    row(
      'contact-email',
      label('fieldLabels.contactEmail'),
      answers.contactEmail,
      NEW_SITE_STEPS.contactDetails
    ),
    row(
      'contact-phone',
      label('fieldLabels.contactPhone'),
      answers.contactPhone,
      NEW_SITE_STEPS.contactDetails
    ),
    row(
      'recycling-operations',
      label('rows.recyclingOperation'),
      (answers.operationCodes ?? []).join(', '),
      NEW_SITE_STEPS.recyclingOperations
    ),
    row(
      'basel-codes',
      cyaLabel('baselCodes'),
      (answers.baselOecdCodes ?? []).join(', '),
      NEW_SITE_STEPS.baselCodes
    ),
    row(
      'repatriated-loads',
      cyaLabel('repatriatedLoads'),
      answers.rejectedLoadsArrangements,
      NEW_SITE_STEPS.repatriatedLoads
    )
  ]
  if (needsConditionsOfExport(ctx) || answers.conditionsOfExport != null) {
    rows.push(
      row(
        'conditions-of-export',
        cyaLabel('conditionsOfExport'),
        conditionsOfExportValue(ctx, answers.conditionsOfExport),
        NEW_SITE_STEPS.conditionsOfExport
      )
    )
  }
  return rows
}

function interimRows(ctx) {
  return interimAdditions(ctx.item).map((change, index) => ({
    key: `interim-site-${index}`,
    line: interimLine(change.proposed),
    changeUrl: newSiteInterimSiteUrl(
      ctx.request.params,
      ctx.item.itemId,
      change.changeId,
      ctx.currentLocale
    ),
    removeUrl: `${newSiteInterimSiteUrl(
      ctx.request.params,
      ctx.item.itemId,
      change.changeId,
      ctx.currentLocale
    )}/remove`
  }))
}

export const checkYourAnswersController = withLoaded(null, (ctx, h) => {
  const { t, request } = ctx
  return h.view(VIEWS.checkYourAnswers, {
    pageTitle: text(ctx, 'cya.heading'),
    heading: text(ctx, 'cya.heading'),
    backLink: stepUrl(ctx, lastStep(ctx)),
    rows: cyaRows(ctx),
    interimSites: interimRows(ctx),
    addInterimSiteUrl: newSiteInterimSiteUrl(
      request.params,
      ctx.item.itemId,
      null,
      ctx.currentLocale
    ),
    notProvided: text(ctx, 'cya.notProvided'),
    changeLabel: t('pages.manageOverseasSites.change'),
    continueButton: t('common.continue'),
    continueUrl: changeApplicationUrl(request.params, ctx.currentLocale),
    cancelLink: t('pages.manageOverseasSites.cancel'),
    cancelUrl: overseasSitesUrl(request.params, ctx.currentLocale)
  })
})

// --- Remove -------------------------------------------------------------------

// From the change application: takes the new ORS out of the draft, which goes
// with it when it was the last change.
export const removeController = withLoaded(null, async (ctx, h) => {
  try {
    await accreditationChangesService.removeNewSite(
      ...registrationKey(ctx),
      ctx.item.itemId
    )
  } catch (err) {
    if (!leavesTheJourney(err)) {
      throw err
    }
  }
  return h.redirect(changeApplicationUrl(ctx.request.params, ctx.currentLocale))
})
