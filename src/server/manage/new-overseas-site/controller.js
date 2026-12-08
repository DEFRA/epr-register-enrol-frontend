import { statusCodes } from '../../common/constants/status-codes.js'
import { COUNTRIES } from '../../common/data/countries.js'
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
  applicableCodesForMaterialType,
  validateBaselCodes,
  validateOrsContactDetails,
  validateRecyclingOperationCodes,
  validateRepatriatedLoads,
  validateSiteName
} from '../../common/helpers/overseasSiteAnswerValidation.js'
import {
  buildViewData as buildBaselViewData,
  readBaselCodesForm
} from '../../accreditation/add-overseas-site/basel-convention-and-oecd-code/controller.js'
import { buildViewData as buildRepatriatedLoadsViewData } from '../../accreditation/add-overseas-site/repatriated-loads/controller.js'
import { buildViewData as buildConditionsViewData } from '../../accreditation/add-overseas-site/conditions-of-export/controller.js'
import {
  besUploadsOf,
  isFieldAskedFor
} from '../../accreditation/manage-overseas-sites/view-model.js'
import { orsFullAddressLine } from '../../common/helpers/orsAddress.js'
import { loadChangeApplication } from '../change-application/controller.js'
import { manageCaption } from '../helpers/manage-page.js'
import {
  NEW_SITE_STEPS,
  changeApplicationUrl,
  newSiteStepUrl,
  overseasSitesUrl
} from '../helpers/manage-urls.js'
import { newSiteInterimSection } from './interim-section.js'

// RA-659: adding a brand-new ORS to the registration, on the manage path for
// any registered exporter, accredited or not. Each step saves to the
// registration's draft, so the operator can leave and come back: the name
// starts the ORS, then location, contact and recycling operations, then check
// your answers. The pages are the add-overseas-site journey's, with its
// validation.
//
// RA-667: with a current-year approved accreditation, recycling operations
// are followed by "add it to an existing accreditation?". Yes (the item's
// selected) goes on through RA-492's accreditation answers: Basel codes,
// rejected loads, conditions of export (steel and aluminium only) and BES
// evidence (only when the site needs it). Which steps an item has, and so
// each step's back and next, follow from journey().

const FROM_CYA = 'check-your-answers'

const VIEWS = {
  addToAccreditation: 'manage/new-overseas-site/add-to-accreditation',
  baselCodes:
    'accreditation/add-overseas-site/basel-convention-and-oecd-code/index',
  rejectedLoads: 'accreditation/add-overseas-site/repatriated-loads/index',
  conditions: 'accreditation/add-overseas-site/conditions-of-export/index',
  siteName: 'accreditation/add-overseas-site/site-name/index',
  location: 'accreditation/add-overseas-site/site-location/index',
  contact: 'accreditation/add-overseas-site/site-contact-details/index',
  recycling:
    'accreditation/add-overseas-site/recycling-operation-details/index',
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

// ASP.NET may send a ValidationProblem's error keys in either case.
function apiErrorFor(errors, field) {
  const key = Object.keys(errors).find(
    (name) => name.toLowerCase() === field.toLowerCase()
  )
  return key ? [errors[key]].flat().find(Boolean) : null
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
      })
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
      })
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
      })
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
      })
  },

  // --- RA-667 ---

  [NEW_SITE_STEPS.addToAccreditation]: {
    fields: { addToAccreditation: 'selected' },
    // po9.19: nothing is selected until the question has been answered.
    read: (item) => ({
      addToAccreditation: item.accreditationAnswered
        ? RADIO_VALUE[Boolean(item.selected)]
        : null
    }),
    parse: (payload) => ({
      addToAccreditation: ['yes', 'no'].includes(payload?.addToAccreditation)
        ? payload.addToAccreditation
        : null
    }),
    validate: (ctx, values) =>
      values.addToAccreditation
        ? {}
        : { addToAccreditation: text(ctx, 'addToAccreditation.required') },
    body: (values) => ({ selected: values.addToAccreditation === 'yes' }),
    // The backend's answer decides the next step; one that sends none is
    // taken as saved.
    assume: (item, values) => ({
      ...item,
      selected: values.addToAccreditation === 'yes',
      accreditationAnswered: true
    }),
    render: (h, ctx, values, errors) =>
      h.view(VIEWS.addToAccreditation, {
        pageTitle: text(ctx, 'addToAccreditation.title'),
        heading: text(ctx, 'addToAccreditation.heading'),
        yesLabel: text(ctx, 'addToAccreditation.yes'),
        noLabel: text(ctx, 'addToAccreditation.no'),
        ...ctx.links,
        selected: values.addToAccreditation,
        error: errors.addToAccreditation ?? null
      })
  },

  [NEW_SITE_STEPS.baselCodes]: {
    // A refusal is shown against the first code.
    fields: { 0: 'baselCodes' },
    read: (item) => {
      const codes = item.answers?.baselCodes ?? []
      return codes.length > 0 ? [...codes] : ['']
    },
    parse: (payload) => readBaselCodesForm(payload).values,
    edited: (payload) => {
      const form = readBaselCodesForm(payload)
      return form.edited ? form.values : null
    },
    validate: (ctx, values) => validateBaselCodes(values, ctx.t),
    body: (values) => ({ baselCodes: values.filter(Boolean) }),
    render: (h, ctx, values, errors) =>
      h.view(VIEWS.baselCodes, {
        ...buildBaselViewData(ctx.t, null, values, errors),
        ...ctx.links
      })
  },

  [NEW_SITE_STEPS.rejectedLoads]: {
    fields: { repatriatedLoads: 'rejectedLoadsArrangements' },
    read: (item) => ({
      repatriatedLoads: item.answers?.rejectedLoadsArrangements ?? ''
    }),
    parse: (payload) => ({
      repatriatedLoads: trimmed(payload, 'repatriatedLoads')
    }),
    validate: (ctx, values) => {
      const invalid = validateRepatriatedLoads(ctx.t, values.repatriatedLoads)
      if (!invalid) {
        return {}
      }
      return invalid.tooManyWords
        ? { repatriatedLoads: invalid.message, tooManyWords: true }
        : { repatriatedLoads: invalid.message }
    },
    render: (h, ctx, values, errors) =>
      h.view(VIEWS.rejectedLoads, {
        ...buildRepatriatedLoadsViewData(
          ctx.t,
          null,
          values.repatriatedLoads,
          errors.repatriatedLoads ?? null,
          errors.tooManyWords ?? false
        ),
        ...ctx.links
      })
  },

  [NEW_SITE_STEPS.conditionsOfExport]: {
    fields: { conditionsOfExport: 'conditionsOfExport' },
    read: (item) => ({
      conditionsOfExport: RADIO_VALUE[item.answers?.conditionsOfExport] ?? null
    }),
    parse: (payload) => ({
      conditionsOfExport: ['yes', 'no'].includes(payload?.conditionsOfExport)
        ? payload.conditionsOfExport
        : null
    }),
    validate: (ctx, values) =>
      values.conditionsOfExport
        ? {}
        : {
            conditionsOfExport: ctx.t(
              'pages.addOverseasSite.conditionsOfExport.validation.required'
            )
          },
    body: (values) => ({
      conditionsOfExport: values.conditionsOfExport === 'yes'
    }),
    render: (h, ctx, values, errors) =>
      h.view(VIEWS.conditions, {
        ...buildConditionsViewData(
          ctx.t,
          null,
          values.conditionsOfExport,
          errors.conditionsOfExport ?? null
        ),
        ...ctx.links
      })
  }
}

// The template's radio values for a saved answer; none selected when unset.
const RADIO_VALUE = { true: 'yes', false: 'no' }

// --- The journey --------------------------------------------------------------

/**
 * The steps the item has, in order. RA-667: the accreditation question only
 * with a current-year approved accreditation; the accreditation answers only
 * once the item is selected, conditions of export only for steel and
 * aluminium, and BES evidence only when the site needs it. A draft never
 * asked the question (started before RA-667) is not selected, so has none.
 */
export function journey(ctx, item) {
  const steps = [
    NEW_SITE_STEPS.siteName,
    NEW_SITE_STEPS.location,
    NEW_SITE_STEPS.contactDetails,
    NEW_SITE_STEPS.recyclingOperations
  ]
  if (ctx.context.application) {
    steps.push(NEW_SITE_STEPS.addToAccreditation)
  }
  if (item?.selected) {
    steps.push(NEW_SITE_STEPS.baselCodes, NEW_SITE_STEPS.rejectedLoads)
    if (isFieldAskedFor('conditionsOfExport', ctx.context.materialType)) {
      steps.push(NEW_SITE_STEPS.conditionsOfExport)
    }
    if (item.besEvidenceRequired) {
      steps.push(NEW_SITE_STEPS.besEvidence)
    }
  }
  steps.push(NEW_SITE_STEPS.checkYourAnswers)
  return steps
}

function neighbour(ctx, item, step, offset) {
  const steps = journey(ctx, item)
  return steps[steps.indexOf(step) + offset] ?? null
}

export const previousStep = (ctx, item, step) => neighbour(ctx, item, step, -1)

export const nextStep = (ctx, item, step) => neighbour(ctx, item, step, 1)

// RA-667: the accreditation answers the backend reports missing, as the step
// that gives each. po9.19: the question itself, while unanswered.
const MISSING_FIELD_STEPS = {
  addToAccreditation: NEW_SITE_STEPS.addToAccreditation,
  baselCodes: NEW_SITE_STEPS.baselCodes,
  rejectedLoadsArrangements: NEW_SITE_STEPS.rejectedLoads,
  conditionsOfExport: NEW_SITE_STEPS.conditionsOfExport,
  besEvidence: NEW_SITE_STEPS.besEvidence
}

// --- Loading ------------------------------------------------------------------

export const isFromCya = (request) => request.query?.from === FROM_CYA

export function stepUrl(ctx, step) {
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
function backFor(ctx, name, sitesUrl) {
  if (!ctx.item) {
    return sitesUrl
  }
  if (isFromCya(ctx.request)) {
    return stepUrl(ctx, NEW_SITE_STEPS.checkYourAnswers)
  }
  const previous = previousStep(ctx, ctx.item, name)
  return previous ? stepUrl(ctx, previous) : sitesUrl
}

export function linksFor(ctx, name) {
  const sitesUrl = overseasSitesUrl(ctx.request.params, ctx.currentLocale)
  return {
    continueButton: ctx.t('common.continue'),
    cancelLink: ctx.t('pages.manageOverseasSites.cancel'),
    backLink: backFor(ctx, name, sitesUrl),
    cancelUrl: sitesUrl
  }
}

export const findNewSite = (draft, itemId) =>
  draft?.sites?.find(
    (site) =>
      isNewOrs(site) &&
      site.status === ITEM_STATUSES.inProgress &&
      String(site.itemId).toLowerCase() === String(itemId).toLowerCase()
  ) ?? null

/**
 * The page's context: the manage page's, and with an itemId the draft's new
 * ORS. Returns { response } instead when the page must not render: the
 * change application's refusals, or, for an item no longer in the draft, the
 * change application.
 */
export async function load(request, h) {
  const { itemId } = request.params
  const loaded = await loadChangeApplication(request, h, {
    draft: Boolean(itemId),
    view: false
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
  return { ctx: { request, t, currentLocale, context, draft, item } }
}

// The form's errors from the backend's refusal: against each field it names,
// or the first field when it names none.
function refusalErrors(ctx, step, err) {
  const apiErrors = validationErrors(err)
  const named = Object.entries(step.fields).filter(([, apiKey]) =>
    apiErrorFor(apiErrors, apiKey)
  )
  const [first] = Object.entries(step.fields)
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

// Saves the step, and returns the item as saved: the backend's view of it,
// else (RA-667) as the step takes it to be.
async function save(ctx, step, values) {
  const body = bodyFor(step, values)
  if (!ctx.item) {
    const created = await accreditationChangesService.addNewSite(
      ...registrationKey(ctx),
      body
    )
    return { itemId: created.itemId }
  }
  const view = await accreditationChangesService.patchNewSite(
    ...registrationKey(ctx),
    ctx.item.itemId,
    body
  )
  return (
    findNewSite(view, ctx.item.itemId) ??
    step.assume?.(ctx.item, values) ??
    ctx.item
  )
}

/**
 * Runs a step's handler once the page's context loads, with its links. RA-667:
 * a step the item doesn't have (the accreditation question without an
 * approved accreditation, an accreditation answer on a site not added to it,
 * conditions of export for other materials, BES evidence the site doesn't
 * need) goes to check your answers.
 */
export function stepHandler(name, action) {
  return {
    async handler(request, h) {
      const { ctx, response } = await load(request, h)
      if (response) {
        return response
      }
      if (ctx.item && !journey(ctx, ctx.item).includes(name)) {
        return h.redirect(stepUrl(ctx, NEW_SITE_STEPS.checkYourAnswers))
      }
      ctx.links = linksFor(ctx, name)
      return action(ctx, h)
    }
  }
}

function stepControllers(name) {
  const step = STEPS[name]
  return {
    get: stepHandler(name, (ctx, h) =>
      step.render(h, ctx, step.read(ctx.item), {})
    ),
    post: stepHandler(name, async (ctx, h) => {
      const edited = step.edited?.(ctx.request.payload)
      if (edited) {
        return step.render(h, ctx, edited, {})
      }
      const values = step.parse(ctx.request.payload)
      const invalid = (stepErrors) =>
        step.render(h, ctx, values, stepErrors).code(statusCodes.badRequest)

      const errors = step.validate(ctx, values)
      if (Object.keys(errors).length > 0) {
        return invalid(errors)
      }
      let saved
      try {
        saved = await save(ctx, step, values)
      } catch (err) {
        if (err.status === statusCodes.badRequest) {
          return invalid(refusalErrors(ctx, step, err))
        }
        // 404: the ORS has gone from the draft. 409: the draft can't take it
        // (the regulator may hold it, or another tab changed it).
        if (
          err.status === statusCodes.notFound ||
          err.status === statusCodes.conflict
        ) {
          return h.redirect(
            changeApplicationUrl(ctx.request.params, ctx.currentLocale)
          )
        }
        throw err
      }
      const next = isFromCya(ctx.request)
        ? NEW_SITE_STEPS.checkYourAnswers
        : nextStep(ctx, saved, name)
      return h.redirect(
        newSiteStepUrl(
          ctx.request.params,
          saved.itemId,
          next,
          ctx.currentLocale
        )
      )
    })
  }
}

export const newSiteStepControllers = Object.fromEntries(
  Object.keys(STEPS).map((name) => [name, stepControllers(name)])
)

// --- Check your answers -------------------------------------------------------

function cyaRows(ctx) {
  const { item } = ctx
  const answers = item.answers ?? {}
  const changeUrl = (step) => `${stepUrl(ctx, step)}?from=${FROM_CYA}`
  const respondLabel = (key) =>
    ctx.t(`pages.manageChangeRequests.respond.${key}`)
  const row = (id, label, value, step) => ({
    id,
    label,
    value: value ?? '',
    step,
    changeUrl: changeUrl(step)
  })
  return [
    row(
      'site-name',
      respondLabel('rows.siteName'),
      item.siteName,
      NEW_SITE_STEPS.siteName
    ),
    row(
      'location',
      respondLabel('fieldLabels.location'),
      orsFullAddressLine(answers),
      NEW_SITE_STEPS.location
    ),
    row(
      'coordinates',
      ctx.t('pages.addOverseasSite.cya.rows.coordinates'),
      answers.coordinates,
      NEW_SITE_STEPS.location
    ),
    row(
      'contact-name',
      respondLabel('fieldLabels.contactName'),
      answers.contactName,
      NEW_SITE_STEPS.contactDetails
    ),
    row(
      'contact-email',
      respondLabel('fieldLabels.contactEmail'),
      answers.contactEmail,
      NEW_SITE_STEPS.contactDetails
    ),
    row(
      'contact-phone',
      respondLabel('fieldLabels.contactPhone'),
      answers.contactPhone,
      NEW_SITE_STEPS.contactDetails
    ),
    row(
      'recycling-operations',
      respondLabel('rows.recyclingOperation'),
      (answers.operationCodes ?? []).join(', '),
      NEW_SITE_STEPS.recyclingOperations
    ),
    ...accreditationRows(ctx, row)
  ]
}

// RA-667: a site added to the accreditation lists its accreditation answers
// too, each on the step the journey gives it. The accreditation question
// itself has no row: it can't be changed from here.
function accreditationRows(ctx, row) {
  const { item } = ctx
  const steps = journey(ctx, item)
  const answers = item.answers ?? {}
  const rowText = (key) => text(ctx, `cya.rows.${key}`)
  const yesNo = { true: ctx.t('common.yes'), false: ctx.t('common.no') }
  return [
    row(
      'basel-codes',
      rowText('baselCodes'),
      (answers.baselCodes ?? []).join(', '),
      NEW_SITE_STEPS.baselCodes
    ),
    row(
      'rejected-loads',
      rowText('repatriatedLoads'),
      answers.rejectedLoadsArrangements,
      NEW_SITE_STEPS.rejectedLoads
    ),
    row(
      'conditions-of-export',
      rowText('conditionsOfExport'),
      yesNo[answers.conditionsOfExport],
      NEW_SITE_STEPS.conditionsOfExport
    ),
    {
      ...row(
        'bes-evidence',
        rowText('besEvidence'),
        besUploadsOf(item)
          .map((file) => file.filename)
          .join(', '),
        NEW_SITE_STEPS.besEvidence
      ),
      files: besUploadsOf(item).map((file) => ({
        fileId: file.fileId,
        filename: file.filename,
        deleteUrl: besFileDeleteUrl(ctx, file.fileId)
      }))
    }
  ].filter((entry) => steps.includes(entry.step))
}

const besFileDeleteUrl = (ctx, fileId) =>
  `${stepUrl(ctx, NEW_SITE_STEPS.besEvidence)}/${encodeURIComponent(fileId)}/delete`

// RA-667: a site added to the accreditation goes on to the change application
// only once its accreditation answers are complete; until then Continue goes
// to the first one missing. po9.19: so does a site that hasn't answered the
// question, where it's asked.
function continueUrlFor(ctx) {
  const missing = (ctx.item.missingFields ?? [])
    .map((field) => MISSING_FIELD_STEPS[field])
    .find((step) => step && journey(ctx, ctx.item).includes(step))
  return missing
    ? stepUrl(ctx, missing)
    : changeApplicationUrl(ctx.request.params, ctx.currentLocale)
}

/**
 * Check your answers for the loaded item. RA-667: `errors` ({ row, text })
 * are a change refused from it (an interim site's remove, a BES file's), each
 * linked to its row.
 */
export function renderCheckYourAnswers(ctx, h, errors = []) {
  const { t, request } = ctx
  return h.view(VIEWS.checkYourAnswers, {
    pageTitle: text(ctx, 'cya.heading'),
    heading: text(ctx, 'cya.heading'),
    backLink: stepUrl(
      ctx,
      previousStep(ctx, ctx.item, NEW_SITE_STEPS.checkYourAnswers)
    ),
    errors,
    rows: cyaRows(ctx),
    interim: newSiteInterimSection(t, ctx.item, request.params),
    notProvided: text(ctx, 'cya.notProvided'),
    changeLabel: t('pages.manageOverseasSites.change'),
    continueButton: t('common.continue'),
    continueUrl: continueUrlFor(ctx),
    cancelLink: t('pages.manageOverseasSites.cancel'),
    cancelUrl: overseasSitesUrl(request.params, ctx.currentLocale)
  })
}

export const checkYourAnswersController = {
  async handler(request, h) {
    const { ctx, response } = await load(request, h)
    return response ?? renderCheckYourAnswers(ctx, h)
  }
}

// --- Remove -------------------------------------------------------------------

// From the change application: takes the new ORS out of the draft, which goes
// with it when it was the last change.
export const removeController = {
  async handler(request, h) {
    const { ctx, response } = await load(request, h)
    if (response) {
      return response
    }
    try {
      await accreditationChangesService.removeNewSite(
        ...registrationKey(ctx),
        ctx.item.itemId
      )
    } catch (err) {
      if (
        err.status !== statusCodes.notFound &&
        err.status !== statusCodes.conflict
      ) {
        throw err
      }
    }
    return h.redirect(changeApplicationUrl(request.params, ctx.currentLocale))
  }
}
