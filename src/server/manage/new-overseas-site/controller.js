import { statusCodes } from '../../common/constants/status-codes.js'
import {
  ITEM_STATUSES,
  isNewOrs
} from '../../common/constants/changeRequests.js'
import {
  accreditationChangesService,
  conflictMessage
} from '../../common/helpers/accreditationChangesService.js'
import { logStructuredError } from '../../common/helpers/logging/log-structured-error.js'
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
import { STEPS, bodyFor, refusalErrors, text } from './steps.js'

// RA-659: adding a brand-new ORS to the registration, on the manage path for
// any registered exporter, accredited or not. Each step saves to the
// registration's draft, so the operator can leave and come back: the name
// starts the ORS, then location, contact and recycling operations, then check
// your answers. The pages are the add-overseas-site journey's, with its
// validation.
//
// With a current-year approved accreditation, recycling operations
// are followed by "add it to an existing accreditation?". Yes (the item's
// selected) goes on through the add-to-accreditation answers: Basel codes,
// rejected loads, conditions of export (steel and aluminium only) and BES
// evidence (RA-902: offered to every site; required only when the rule says so). Which steps an item has, and so
// each step's back and next, follow from journey(). The steps themselves are
// steps.js's.

const FROM_CYA = 'check-your-answers'

const CHECK_YOUR_ANSWERS_VIEW = 'manage/new-overseas-site/check-your-answers'

const registrationKey = ({ context }) => [
  context.reExOrganisationId,
  context.registrationId,
  context.materialType
]

// --- The journey --------------------------------------------------------------

/**
 * The steps the item has, in order. The accreditation question only
 * with a current-year approved accreditation; the accreditation answers only
 * once the item is selected, conditions of export only for steel and
 * aluminium, and BES evidence when the site is offered it (RA-902: required or
 * optional). A draft never
 * asked the question (started before it was added) is not selected, so has none.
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
    // RA-902: offered whether or not the rule requires it; only a required
    // one is missing, so an optional step never holds the operator.
    if (item.besEvidenceRequired || item.besEvidenceOffered) {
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

// The accreditation answers the backend reports missing, as the step
// that gives each, and the question itself while unanswered.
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

// Saves the step, and returns the item as saved: the backend's view of it,
// else as the step takes it to be.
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
 * Runs a step's handler once the page's context loads, with its links.
 * A step the item doesn't have (the accreditation question without an
 * approved accreditation, an accreditation answer on a site not added to it,
 * conditions of export for other materials, BES evidence not offered for the
 * site) goes to check your answers.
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
        // RA-902: a Yes the backend refuses (409: the accreditation can't take
        // the site, or another change holds it) says so on the question
        // instead of dropping the operator on the change application.
        if (
          name === NEW_SITE_STEPS.addToAccreditation &&
          err.status === statusCodes.conflict
        ) {
          logStructuredError(
            ctx.request.logger,
            err,
            { itemId: ctx.item?.itemId },
            'Add a new ORS to the accreditation refused'
          )
          return step
            .render(h, ctx, values, {
              addToAccreditation:
                conflictMessage(err) ??
                ctx.t('pages.manageOverseasSites.saveRefused')
            })
            .code(statusCodes.conflict)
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

const BES_EVIDENCE_ROW = 'bes-evidence'

// RA-902: the row each answer the backend reports missing is shown on.
const MISSING_FIELD_ROWS = {
  siteName: 'site-name',
  addressLine1: 'location',
  townOrCity: 'location',
  country: 'location',
  coordinates: 'coordinates',
  contactName: 'contact-name',
  contactEmail: 'contact-email',
  operationCodes: 'recycling-operations',
  baselCodes: 'basel-codes',
  rejectedLoadsArrangements: 'rejected-loads',
  conditionsOfExport: 'conditions-of-export',
  besEvidence: BES_EVIDENCE_ROW
}

// A row the backend reports missing is tagged; one with nothing to show reads
// "Add information", as Route B's summary does. Optional BES evidence, offered
// but not required, reads the same without the tag.
function markMissing(ctx, rows) {
  const missing = new Set(
    (ctx.item.missingFields ?? []).map((field) => MISSING_FIELD_ROWS[field])
  )
  return rows.map((entry) => {
    const hasValue = Boolean(entry.files?.length || entry.value)
    const isMissing = missing.has(entry.id)
    const invites = !hasValue && (isMissing || entry.id === BES_EVIDENCE_ROW)
    return {
      ...entry,
      missing: isMissing,
      actionLabel: ctx.t(
        invites
          ? 'pages.manageOverseasSites.addInformation'
          : 'pages.manageOverseasSites.change'
      )
    }
  })
}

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
  const rows = [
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
  return markMissing(ctx, rows)
}

// A site added to the accreditation lists its accreditation answers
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
        BES_EVIDENCE_ROW,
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

// A site added to the accreditation goes on to the change application
// only once its accreditation answers are complete; until then Continue goes
// to the first one missing. So does a site that hasn't answered the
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
 * Check your answers for the loaded item. `errors` ({ row, text })
 * are a change refused from it (an interim site's remove, a BES file's), each
 * linked to its row.
 */
export function renderCheckYourAnswers(ctx, h, errors = []) {
  const { t, request } = ctx
  return h.view(CHECK_YOUR_ANSWERS_VIEW, {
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
