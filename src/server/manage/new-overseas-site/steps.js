import { countrySelectOptions } from '../../common/data/countries.js'
import { validationErrors } from '../../common/helpers/accreditationChangesService.js'
import {
  trimCoordinates,
  validateSiteLocationForm
} from '../../common/helpers/overseasSiteLocationValidation.js'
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
import { NEW_SITE_STEPS } from '../helpers/manage-urls.js'

// The new ORS journey's steps (controller.js): each step's fields, as the
// form and the backend name them, and how it reads, validates, saves and
// renders them. Shared with the registered ORS update.

const VIEWS = {
  addToAccreditation: 'manage/new-overseas-site/add-to-accreditation',
  baselCodes:
    'accreditation/add-overseas-site/basel-convention-and-oecd-code/index',
  rejectedLoads: 'accreditation/add-overseas-site/repatriated-loads/index',
  conditions: 'accreditation/add-overseas-site/conditions-of-export/index',
  siteName: 'accreditation/add-overseas-site/site-name/index',
  location: 'accreditation/add-overseas-site/site-location/index',
  contact: 'accreditation/add-overseas-site/site-contact-details/index',
  recycling: 'accreditation/add-overseas-site/recycling-operation-details/index'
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

// ASP.NET may send a ValidationProblem's error keys in either case.
function apiErrorFor(errors, field) {
  const key = Object.keys(errors).find(
    (name) => name.toLowerCase() === field.toLowerCase()
  )
  return key ? [errors[key]].flat().find(Boolean) : null
}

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
      })
  },

  [NEW_SITE_STEPS.location]: {
    fields: Object.fromEntries(LOCATION_FIELDS.map((field) => [field, field])),
    read: (item) =>
      Object.fromEntries(
        LOCATION_FIELDS.map((field) => [field, item.answers?.[field] ?? ''])
      ),
    parse: (payload) => {
      const values = Object.fromEntries(
        LOCATION_FIELDS.map((field) => [field, trimmed(payload, field)])
      )
      return { ...values, coordinates: trimCoordinates(values.coordinates) }
    },
    validate: (ctx, values) =>
      validateSiteLocationForm(ctx.t, values, ctx.item?.answers?.country),
    render: (h, ctx, fields, errors) => {
      const { countries, selected } = countrySelectOptions(
        fields.country,
        ctx.item?.answers?.country
      )
      return h.view(VIEWS.location, {
        pageTitle: text(ctx, 'siteLocation.title'),
        heading: text(ctx, 'siteLocation.heading'),
        ...ctx.links,
        countries,
        fields: { ...fields, country: selected },
        errors
      })
    }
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

  [NEW_SITE_STEPS.addToAccreditation]: {
    fields: { addToAccreditation: 'selected' },
    // An unanswered question pre-selects neither radio, not No.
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
  step.body
    ? step.body(values)
    : Object.fromEntries(
        Object.entries(step.fields).map(([formKey, apiKey]) => [
          apiKey,
          values[formKey]
        ])
      )
