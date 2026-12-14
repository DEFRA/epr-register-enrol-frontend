import { statusCodes } from '../../../common/constants/status-codes.js'
import { accreditationChangesService } from '../../../common/helpers/accreditationChangesService.js'
import {
  INTERIM_ACTIONS,
  interimSitePage
} from '../../../accreditation/manage-overseas-sites/interim-site-page.js'
import { savedOrRefused } from '../../../accreditation/manage-overseas-sites/update/shared.js'
import { canChangeInterimSites } from '../../../common/constants/changeRequests.js'
import { loadQueriedItem } from './load.js'
import { respondUrl } from './urls.js'
import { FLASH_PROBLEM } from './steps.js'

// AC02B (RA-856): in the response to a query the operator can add, change and
// remove interim sites, for the types that have them (a new approved ORS, a
// registered ORS added to the accreditation, an update of an approved ORS).
// The generalised interim site page, keyed by the queried item.

const service = accreditationChangesService

// The route's `language` keeps the Welsh path.
export const itemUrl = (params) =>
  respondUrl(params, params.itemId, params.language)

async function loadResponse(request, h) {
  const { ctx, response } = await loadQueriedItem(request, h)
  if (response) {
    return { redirect: response }
  }
  if (!canChangeInterimSites(ctx.item)) {
    return { redirect: h.redirect(ctx.itemUrl) }
  }
  return { ctx }
}

// 404/422: the item or site has gone, or its type has no interim sites; 409
// (a refusal shown on the item's page) is the item no longer being Queried.
function save(_request, h, { ctx }, call) {
  return savedOrRefused(h, call, {
    redirectOn: [statusCodes.notFound, statusCodes.unprocessableEntity],
    redirectUrl: ctx.itemUrl
  })
}

// A refused remove or undo shows on the item page it was taken from.
function refusedOnItem(h, request, locale, { ctx }, result) {
  request.yar.flash(
    FLASH_PROBLEM,
    result.message ??
      locale.t('pages.manageChangeRequests.respond.interimSites.refused')
  )
  return h.redirect(ctx.itemUrl)
}

const queriedSite = (ctx, matches) =>
  ctx.item.query?.interimSites?.find(matches) ?? null

const detailsOf = (queried) =>
  queried && {
    ...queried.values,
    country: queried.country,
    operationCodes: queried.operationCodes ?? []
  }

const target = ({ loaded }) => [
  loaded.ctx.organisationId,
  loaded.ctx.itemScope,
  loaded.ctx.item.itemId
]

const patch = (context, interimSiteId, body) =>
  service.patchItemInterimSite(...target(context), interimSiteId, body)

const discard = (context, changeId) =>
  service.removeItemInterimSite(...target(context), changeId)

export const queriedInterimSitesPage = interimSitePage({
  resolver: {
    load: loadResponse,
    existing: ({ ctx }, interimSiteId) =>
      detailsOf(
        queriedSite(
          ctx,
          (site) =>
            site.changeId == null &&
            String(site.siteId) === String(interimSiteId)
        )
      ),
    addition: ({ ctx }, changeId) =>
      detailsOf(queriedSite(ctx, (site) => site.changeId === changeId)),
    // Only a site the operator added in this response can change its country
    // and recycling operations; a submitted addition's stay as they are.
    additionLocked: ({ ctx }, changeId) =>
      !queriedSite(ctx, (site) => site.changeId === changeId)?.inResponse,
    save
  },
  calls: {
    add: (context, body) =>
      service.addItemInterimSite(...target(context), body),
    change: patch,
    changeAddition: patch,
    remove: (context, interimSiteId) => discard(context, interimSiteId),
    removeAddition: discard,
    undo: discard
  },
  urls: {
    back: itemUrl,
    saved: itemUrl
  },
  actions: [
    INTERIM_ACTIONS.add,
    INTERIM_ACTIONS.change,
    INTERIM_ACTIONS.remove,
    INTERIM_ACTIONS.editAddition,
    INTERIM_ACTIONS.removeAddition,
    INTERIM_ACTIONS.undo
  ],
  refusedOnParent: refusedOnItem
})
