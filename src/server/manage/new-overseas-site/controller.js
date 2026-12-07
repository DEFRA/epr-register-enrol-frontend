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
  validateOrsContactDetails,
  validateRecyclingOperationCodes,
  validateSiteName
} from '../../common/helpers/overseasSiteAnswerValidation.js'
import { orsFullAddressLine } from '../../common/helpers/orsAddress.js'
import { loadChangeApplication } from '../change-application/controller.js'
import { manageCaption } from '../helpers/manage-page.js'
import {
  NEW_SITE_STEPS,
  changeApplicationUrl,
  newSiteStepUrl,
  overseasSitesUrl
} from '../helpers/manage-urls.js'

// RA-659: adding a brand-new ORS to the registration, on the manage path for
// any registered exporter, accredited or not. Each step saves to the
// registration's draft, so the operator can leave and come back: the name
// starts the ORS, then location, contact and recycling operations, then check
// your answers. Figma's "add to an existing accreditation?" page is left out
// (RA-667). The pages are the add-overseas-site journey's, with its
// validation.

const FROM_CYA = 'check-your-answers'

const VIEWS = {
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

export const trimmed = (payload, key) => {
  const value = payload?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

function codesFrom(raw) {
  const values = Array.isArray(raw) ? raw : [raw]
  return values
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean)
}

export const text = (ctx, key) => ctx.t(`pages.addOverseasSite.${key}`)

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

export const STEPS = {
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
function backFor(ctx, step, sitesUrl) {
  if (!ctx.item) {
    return sitesUrl
  }
  if (isFromCya(ctx.request)) {
    return stepUrl(ctx, NEW_SITE_STEPS.checkYourAnswers)
  }
  return step.previous ? stepUrl(ctx, step.previous) : sitesUrl
}

function linksFor(ctx, step) {
  const sitesUrl = overseasSitesUrl(ctx.request.params, ctx.currentLocale)
  return {
    continueButton: ctx.t('common.continue'),
    cancelLink: ctx.t('pages.manageOverseasSites.cancel'),
    backLink: backFor(ctx, step, sitesUrl),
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
 * change application's refusals, or, for an item no longer in the draft, the
 * change application.
 */
async function load(request, h) {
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
  return { ctx: { request, t, currentLocale, context, item } }
}

// The form's errors from the backend's refusal: against each field it names,
// or the first field when it names none.
export function refusalErrors(ctx, step, err) {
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

export const bodyFor = (step, values) =>
  Object.fromEntries(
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

function stepControllers(name) {
  const step = STEPS[name]
  const run = (action) => ({
    async handler(request, h) {
      const { ctx, response } = await load(request, h)
      if (response) {
        return response
      }
      ctx.links = linksFor(ctx, step)
      return action(ctx, h)
    }
  })

  return {
    get: run((ctx, h) => step.render(h, ctx, step.read(ctx.item), {})),
    post: run(async (ctx, h) => {
      const values = step.parse(ctx.request.payload)
      const invalid = (stepErrors) =>
        step.render(h, ctx, values, stepErrors).code(statusCodes.badRequest)

      const errors = step.validate(ctx, values)
      if (Object.keys(errors).length > 0) {
        return invalid(errors)
      }
      let itemId
      try {
        itemId = await save(ctx, step, values)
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
        : step.next
      return h.redirect(
        newSiteStepUrl(ctx.request.params, itemId, next, ctx.currentLocale)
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
    )
  ]
}

export const checkYourAnswersController = {
  async handler(request, h) {
    const { ctx, response } = await load(request, h)
    if (response) {
      return response
    }
    const { t } = ctx
    return h.view(VIEWS.checkYourAnswers, {
      pageTitle: text(ctx, 'cya.heading'),
      heading: text(ctx, 'cya.heading'),
      backLink: stepUrl(ctx, NEW_SITE_STEPS.recyclingOperations),
      rows: cyaRows(ctx),
      notProvided: text(ctx, 'cya.notProvided'),
      changeLabel: t('pages.manageOverseasSites.change'),
      continueButton: t('common.continue'),
      continueUrl: changeApplicationUrl(request.params, ctx.currentLocale),
      cancelLink: t('pages.manageOverseasSites.cancel'),
      cancelUrl: overseasSitesUrl(request.params, ctx.currentLocale)
    })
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
