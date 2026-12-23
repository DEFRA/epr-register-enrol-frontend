import { getLocaleAndTranslator } from '../../../common/helpers/get-locale-translator.js'
import { statusCodes } from '../../../common/constants/status-codes.js'
import {
  CHANGE_TYPES,
  MISSING_CHANGES,
  updateHasChanges
} from '../../../common/constants/changeRequests.js'
import { logStructuredError } from '../../../common/helpers/logging/log-structured-error.js'
import {
  accreditationChangesService,
  conflictMessage,
  validationErrors
} from '../../../common/helpers/accreditationChangesService.js'
import { loadView, redirectToManageSites } from '../controller.js'
import { organisationIdFrom } from '../session.js'
import { refusedFields } from '../refusals.js'
import {
  continueUpdateUrl,
  manageSitesUrl,
  updateInterimUrls,
  updateUrl
} from '../urls.js'
import {
  buildDetailRows,
  buildInterimRows,
  resolveUpdate,
  updateText
} from './view-model.js'
import { UPDATED_KEYS } from './steps.js'

export const VIEWS = {
  details: 'accreditation/manage-overseas-sites/update/details',
  step: 'accreditation/manage-overseas-sites/update/step'
}

/**
 * The accredited ORS for the route, or a redirect to Manage ORS when it isn't
 * one. With `editable`, an ORS held by a submitted request (AC03) goes back to
 * its details page, which shows it read only.
 */
export async function loadUpdate(request, h, { editable = false } = {}) {
  const { applicationId, siteId } = request.params
  const view = await loadView(request)
  const update = resolveUpdate(view, siteId)
  if (!update) {
    return { redirect: await redirectToManageSites(request, h, view) }
  }
  if (editable && update.pending) {
    return { redirect: h.redirect(updateUrl(applicationId, siteId)) }
  }
  return { view, update }
}

export function handler(options, run) {
  return {
    async handler(request, h) {
      const loaded = await loadUpdate(request, h, options)
      if (loaded.redirect) {
        return loaded.redirect
      }
      return run(request, h, getLocaleAndTranslator(request), loaded)
    }
  }
}

// After a failed first save the update item holds nothing, so it comes back
// out rather than show the ORS as Draft with no change. AddSite returns
// an item another tab started too, so it is taken out only while it is still
// empty.
export async function takeOutEmptyItem(
  request,
  organisationId,
  applicationId,
  siteId
) {
  try {
    const item = resolveUpdate(await loadView(request), siteId)?.item
    if (!item?.missingFields?.includes(MISSING_CHANGES)) {
      return
    }
    await accreditationChangesService.removeSite(
      organisationId,
      applicationId,
      siteId
    )
  } catch (err) {
    logStructuredError(
      request.logger,
      err,
      { applicationId, siteId },
      'Could not take an empty ORS update back out of the draft'
    )
  }
}

/**
 * Runs a save's backend `call`. Returns null when it saved, the backend's field
 * errors on a 400, its message on a 409 (a concurrent edit, or a change already
 * sent), or a redirect to `redirectUrl` on any of the `redirectOn` statuses,
 * when what it saves to has gone. Anything else is thrown.
 */
export async function savedOrRefused(h, call, { redirectOn, redirectUrl }) {
  try {
    await call()
    return null
  } catch (err) {
    if (err.status === statusCodes.badRequest) {
      return { errors: validationErrors(err) }
    }
    if (err.status === statusCodes.conflict) {
      return { message: conflictMessage(err) }
    }
    if (redirectOn.includes(err.status)) {
      return { redirect: h.redirect(redirectUrl) }
    }
    throw err
  }
}

/**
 * Starts the ORS's update item if the draft doesn't hold it yet, then runs
 * `call`. Returns as `savedOrRefused` does, with a redirect when the ORS has
 * gone.
 */
export async function saveChange(request, h, update, call) {
  const { applicationId, siteId } = request.params
  const organisationId = organisationIdFrom(request)
  return savedOrRefused(
    h,
    async () => {
      let started = false
      try {
        if (!update.item) {
          await accreditationChangesService.addSite(
            organisationId,
            applicationId,
            siteId,
            CHANGE_TYPES.updateOverseasSite
          )
          started = true
        }
        await call(organisationId, applicationId, siteId)
      } catch (err) {
        if (started) {
          await takeOutEmptyItem(request, organisationId, applicationId, siteId)
        }
        throw err
      }
    },
    {
      redirectOn: [statusCodes.notFound],
      redirectUrl: updateUrl(applicationId, siteId)
    }
  )
}

/**
 * The backend calls for an accredited ORS's interim sites, keyed by the
 * route's siteId. An approved ORS update and a registered ORS being added to
 * the accreditation both make them, through the same backend routes.
 */
export const siteInterimCalls = Object.freeze({
  add: ({ organisationId, params }, body) =>
    accreditationChangesService.addInterimSite(
      organisationId,
      params.applicationId,
      params.siteId,
      body
    ),
  change: ({ organisationId, params }, interimSiteId, body) =>
    accreditationChangesService.changeInterimSite(
      organisationId,
      params.applicationId,
      params.siteId,
      interimSiteId,
      body
    ),
  remove: ({ organisationId, params }, interimSiteId) =>
    accreditationChangesService.removeInterimSite(
      organisationId,
      params.applicationId,
      params.siteId,
      interimSiteId
    ),
  changeAddition: ({ organisationId, params }, changeId, body) =>
    accreditationChangesService.changeInterimSiteAddition(
      organisationId,
      params.applicationId,
      params.siteId,
      changeId,
      body
    ),
  // Taking an addition out and undoing a change or removal all drop the
  // draft entry.
  removeAddition: ({ organisationId, params }, changeId) =>
    accreditationChangesService.undoInterimSiteChange(
      organisationId,
      params.applicationId,
      params.siteId,
      changeId
    ),
  undo: ({ organisationId, params }, changeId) =>
    accreditationChangesService.undoInterimSiteChange(
      organisationId,
      params.applicationId,
      params.siteId,
      changeId
    )
})

/**
 * A refused save, for its form: a 400's messages against the fields it names
 * (or the first field), a 409's message for the whole page, as it is about
 * the request rather than any one field.
 */
export function refused(t, result, names) {
  return result.errors
    ? { errors: refusedFields(t, result.errors, names) }
    : {
        errors: {},
        pageError: result.message ?? t('pages.manageOverseasSites.saveRefused')
      }
}

export function trimmedFields(payload, names) {
  return Object.fromEntries(
    names.map((name) => [name, String(payload?.[name] ?? '').trim()])
  )
}

export function refusedStatus(result) {
  return result.errors ? statusCodes.badRequest : statusCodes.conflict
}

export function errorList(errors, pageError) {
  return [
    ...(pageError ? [{ href: null, text: pageError }] : []),
    ...Object.entries(errors).map(([name, text]) => ({
      href: `#${name}`,
      text
    }))
  ]
}

// --- Site details (Figma screens 3 and 5) -----------------------------------

export function statusOf({ pending, item }) {
  if (pending) {
    return 'pending'
  }
  return item ? 'inProgress' : 'approved'
}

export function detailRowsFor(request, { t }, { view, update }) {
  return buildDetailRows({
    t,
    applicationId: request.params.applicationId,
    update,
    materialType: view.materialType
  })
}

/**
 * The ORS's details page. `error` is the page's problem, as text, or as
 * `{ text, href }` when it is about one row.
 */
export function detailsView(
  h,
  request,
  { t, currentLocale },
  loaded,
  error = null
) {
  const { applicationId } = request.params
  const { view, update } = loaded
  const { entry, item, pending } = update
  const problem = typeof error === 'string' ? { text: error } : error
  const updated = request.query?.updated
  const name = `${entry.site.siteName} (${entry.orsId})`
  return h.view(VIEWS.details, {
    pageTitle: name,
    heading: name,
    backLink: manageSitesUrl(view, currentLocale),
    manageSitesUrl: manageSitesUrl(view, currentLocale),
    status: statusOf(update),
    validFrom: entry.site.validFrom ?? null,
    successBanner:
      updated && !error
        ? updateText(t, `updated.${UPDATED_KEYS[updated]}`)
        : null,
    error: problem,
    rows: detailRowsFor(request, { t }, loaded),
    interimSites: buildInterimRows({
      t,
      update,
      urls: updateInterimUrls(applicationId, entry.siteId)
    }),
    addInterimSiteUrl: pending
      ? null
      : updateInterimUrls(applicationId, entry.siteId).new,
    continueUrl: updateHasChanges(item)
      ? continueUpdateUrl(applicationId, entry.siteId)
      : null,
    pending
  })
}

export function refusedOnDetails(h, request, locale, loaded, result) {
  return detailsView(
    h,
    request,
    locale,
    loaded,
    result.message ?? locale.t('pages.manageOverseasSites.saveRefused')
  ).code(refusedStatus(result))
}
