import { statusCodes } from '../../common/constants/status-codes.js'
import {
  isRegisteredOrsUpdate,
  updateHasChanges
} from '../../common/constants/changeRequests.js'
import { accreditationChangesService } from '../../common/helpers/accreditationChangesService.js'
import { isItemForSite } from '../../common/helpers/changeRequestSite.js'
import { orsFullAddressLine } from '../../common/helpers/orsAddress.js'
import { loadChangeApplication } from '../change-application/controller.js'
import { manageCaption } from '../helpers/manage-page.js'
import {
  UPDATE_ORS_STEPS,
  changeApplicationUrl,
  overseasSitesUrl,
  updateRegisteredOrsStepUrl,
  updateRegisteredOrsUrl
} from '../helpers/manage-urls.js'
import {
  STEPS,
  bodyFor,
  refusalErrors,
  text
} from '../new-overseas-site/steps.js'
import { FLASH_ORS_PROBLEM } from '../overseas-sites/controller.js'

// RA-683: changing a registered ORS's details, on the registration's draft
// whether or not the operator is accredited. The details page shows the ORS
// with a Change link per detail; each goes to RA-659's question page for it
// and on to check your answers, then the change application. Every detail can
// change, and nothing is charged. The ORS is started on the draft by its first
// saved change, so looking at the page changes nothing. RA-935: as the
// approved ORS's page, Save and continue only once the update changes
// something.

const CANCEL_KEY = 'pages.manageOverseasSites.cancel'

const VIEWS = {
  details: 'manage/update-registered-ors/details',
  checkYourAnswers: 'manage/new-overseas-site/check-your-answers'
}

const registrationKey = ({ context }) => [
  context.reExOrganisationId,
  context.registrationId,
  context.materialType
]

const isRegisteredUpdateFor = (item, site) =>
  isRegisteredOrsUpdate(item) && isItemForSite(item, site)

function formatDate(value) {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
      })
    : ''
}

// The registered ORS the operator can change, and the draft's update of it, if
// started; null when it is not one, or another change (or a submitted request)
// holds it.
function findChangeable(view, draft, orsId) {
  const entry = (view?.sites ?? []).find(
    (candidate) => String(candidate.site?.orsId) === String(orsId)
  )
  if (!entry || entry.site.selected === true) {
    return null
  }
  const item =
    (draft?.sites ?? []).find((candidate) =>
      isRegisteredUpdateFor(candidate, entry.site)
    ) ?? null
  return !item && (entry.pendingRequestStatus ?? null) !== null
    ? null
    : { entry, item }
}

// The page's context: the manage page's, the registered ORS (404-equivalent
// redirect to the manage page when it is not one the operator can change) and
// the draft's update of it, if started.
async function load(request, h) {
  const loaded = await loadChangeApplication(request, h, {
    draft: true,
    view: true
  })
  if (loaded.response) {
    return loaded
  }
  const { t, currentLocale, context, draft, view } = loaded
  const sitesUrl = overseasSitesUrl(request.params, currentLocale)
  const { orsId } = request.params
  const found = findChangeable(view, draft, orsId)
  if (!found) {
    return { response: h.redirect(sitesUrl) }
  }
  const { entry, item } = found
  request.app.applicationHeader = { captionText: manageCaption(context, t) }
  const ctx = {
    request,
    t,
    currentLocale,
    context,
    site: entry.site,
    item,
    sitesUrl,
    // What the shared question pages read: the update's proposed details, or
    // the ORS's own until it is started.
    details: item?.proposed ?? entry.site
  }
  return { ctx }
}

const stepUrl = (ctx, step) =>
  updateRegisteredOrsStepUrl(
    ctx.request.params,
    ctx.site.orsId,
    step,
    ctx.currentLocale
  )

const detailsUrl = (ctx) =>
  updateRegisteredOrsUrl(ctx.request.params, ctx.site.orsId, ctx.currentLocale)

const stepItem = (ctx) => ({
  siteName: ctx.details.siteName,
  answers: ctx.details
})

function linksFor(ctx) {
  return {
    continueButton: ctx.t('common.continue'),
    cancelLink: ctx.t(CANCEL_KEY),
    backLink: detailsUrl(ctx),
    cancelUrl: ctx.sitesUrl
  }
}

async function ensureStarted(ctx) {
  if (!ctx.item) {
    await accreditationChangesService.addSiteUpdate(
      ...registrationKey(ctx),
      ctx.site.siteId
    )
  }
}

async function save(ctx, step, values) {
  await ensureStarted(ctx)
  await accreditationChangesService.patchSiteUpdate(
    ...registrationKey(ctx),
    ctx.site.siteId,
    bodyFor(step, values)
  )
}

const toChangeApplication = (ctx, h) =>
  h.redirect(changeApplicationUrl(ctx.request.params, ctx.currentLocale))

// A refusal the page can do nothing about: another change holds the ORS, or
// the regulator may already hold the draft.
const gone = (err) =>
  err.status === statusCodes.notFound || err.status === statusCodes.conflict

// The operator's own action was refused: log it, and tell them on the manage
// page rather than dropping it silently.
function refused(ctx, h, err, problem) {
  ctx.request.logger.error(
    `Registered ORS update refused: ${problem} status=${err.status} orsId=${ctx.site.orsId} registrationId=${ctx.context.registrationId}`
  )
  ctx.request.yar.flash(FLASH_ORS_PROBLEM, pageText(ctx, `problem.${problem}`))
  return h.redirect(ctx.sitesUrl)
}

function stepController(name) {
  const step = STEPS[name]
  const run = (action) => ({
    async handler(request, h) {
      const { ctx, response } = await load(request, h)
      if (response) {
        return response
      }
      ctx.links = linksFor(ctx)
      return action(ctx, h)
    }
  })
  return {
    get: run((ctx, h) => step.render(h, ctx, step.read(stepItem(ctx)), {})),
    post: run(async (ctx, h) => {
      const values = step.parse(ctx.request.payload)
      const invalid = (found) =>
        step.render(h, ctx, values, found).code(statusCodes.badRequest)
      const errors = step.validate(ctx, values)
      if (Object.keys(errors).length > 0) {
        return invalid(errors)
      }
      try {
        await save(ctx, step, values)
      } catch (err) {
        if (err.status === statusCodes.badRequest) {
          return invalid(refusalErrors(ctx, step, err))
        }
        if (gone(err)) {
          return refused(ctx, h, err, 'save')
        }
        throw err
      }
      return h.redirect(stepUrl(ctx, UPDATE_ORS_STEPS.checkYourAnswers))
    })
  }
}

// Only the registered ORS's own details: the accreditation answers are a new
// ORS's.
const DETAIL_STEPS = [
  UPDATE_ORS_STEPS.siteName,
  UPDATE_ORS_STEPS.location,
  UPDATE_ORS_STEPS.contactDetails,
  UPDATE_ORS_STEPS.recyclingOperations
]

export const updateStepControllers = Object.fromEntries(
  DETAIL_STEPS.map((name) => [name, stepController(name)])
)

// --- Details page ---------------------------------------------------------------

function detailRows(ctx) {
  const { details } = ctx
  const label = (key) => ctx.t(`pages.manageChangeRequests.respond.${key}`)
  const row = (id, rowLabel, value, step) => ({
    id,
    label: rowLabel,
    value: value ?? '',
    changeUrl: stepUrl(ctx, step)
  })
  return [
    row(
      'site-name',
      label('rows.siteName'),
      details.siteName,
      UPDATE_ORS_STEPS.siteName
    ),
    row(
      'location',
      label('fieldLabels.location'),
      orsFullAddressLine(details),
      UPDATE_ORS_STEPS.location
    ),
    row(
      'contact-name',
      label('fieldLabels.contactName'),
      details.contactName,
      UPDATE_ORS_STEPS.contactDetails
    ),
    row(
      'contact-email',
      label('fieldLabels.contactEmail'),
      details.contactEmail,
      UPDATE_ORS_STEPS.contactDetails
    ),
    row(
      'contact-phone',
      label('fieldLabels.contactPhone'),
      details.contactPhone,
      UPDATE_ORS_STEPS.contactDetails
    ),
    row(
      'recycling-operations',
      label('rows.recyclingOperation'),
      (details.operationCodes ?? []).join(', '),
      UPDATE_ORS_STEPS.recyclingOperations
    )
  ]
}

const pageText = (ctx, key, values) =>
  ctx.t(`pages.updateRegisteredOrs.${key}`, values)

export const detailsController = {
  async handler(request, h) {
    const { ctx, response } = await load(request, h)
    if (response) {
      return response
    }
    return h.view(VIEWS.details, {
      pageTitle: pageText(ctx, 'title'),
      heading: pageText(ctx, 'heading'),
      backLink: ctx.sitesUrl,
      header: [
        {
          id: 'location',
          label: pageText(ctx, 'header.location'),
          value: ctx.site.country ?? ''
        },
        {
          id: 'site-id',
          label: pageText(ctx, 'header.siteId'),
          value: ctx.site.orsId ?? ''
        },
        {
          id: 'date-added',
          label: pageText(ctx, 'header.dateAdded'),
          value: formatDate(ctx.site.validFrom)
        }
      ],
      rows: detailRows(ctx),
      notProvided: pageText(ctx, 'notProvided'),
      changeLabel: ctx.t('pages.manageOverseasSites.change'),
      continueButton: updateHasChanges(ctx.item)
        ? pageText(ctx, 'saveAndContinue')
        : null,
      cancelLink: ctx.t(CANCEL_KEY),
      cancelUrl: ctx.sitesUrl
    })
  }
}

export const detailsPostController = {
  async handler(request, h) {
    const { ctx, response } = await load(request, h)
    if (response) {
      return response
    }
    return h.redirect(
      updateHasChanges(ctx.item)
        ? stepUrl(ctx, UPDATE_ORS_STEPS.checkYourAnswers)
        : detailsUrl(ctx)
    )
  }
}

// --- Check your answers ---------------------------------------------------------

export const checkYourAnswersController = {
  async handler(request, h) {
    const { ctx, response } = await load(request, h)
    if (response) {
      return response
    }
    if (!ctx.item) {
      return h.redirect(detailsUrl(ctx))
    }
    return h.view(VIEWS.checkYourAnswers, {
      pageTitle: text(ctx, 'cya.heading'),
      heading: text(ctx, 'cya.heading'),
      backLink: detailsUrl(ctx),
      rows: detailRows(ctx),
      notProvided: text(ctx, 'cya.notProvided'),
      changeLabel: ctx.t('pages.manageOverseasSites.change'),
      continueButton: ctx.t('common.continue'),
      continueUrl: changeApplicationUrl(request.params, ctx.currentLocale),
      cancelLink: ctx.t(CANCEL_KEY),
      cancelUrl: ctx.sitesUrl
    })
  }
}

// --- Remove ---------------------------------------------------------------------

export const removeController = {
  async handler(request, h) {
    const { ctx, response } = await load(request, h)
    if (response) {
      return response
    }
    if (ctx.item) {
      try {
        await accreditationChangesService.removeSiteUpdate(
          ...registrationKey(ctx),
          ctx.site.siteId
        )
      } catch (err) {
        if (!gone(err)) {
          throw err
        }
        return refused(ctx, h, err, 'remove')
      }
    }
    return toChangeApplication(ctx, h)
  }
}
