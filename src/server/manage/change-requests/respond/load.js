import Boom from '@hapi/boom'

import {
  ITEM_STATUSES,
  isRegistrationScopedOrs
} from '../../../common/constants/changeRequests.js'
import { isItemForSite } from '../../../common/helpers/changeRequestSite.js'
import { fetchChangeRequestsView } from '../../helpers/change-requests-view.js'
import {
  loadManagePage,
  manageCaption,
  serviceProblem
} from '../../helpers/manage-page.js'
import { findItem } from '../change-request-items.js'
import { respondUrl } from './urls.js'

// A problem shown on the item's page after a respond page sends the operator
// back to it.
export const FLASH_PROBLEM = 'changeRequestProblem'

// RA-884: statuses an item can move to once its query is closed under the
// operator (a determination, or a withdrawal).
const QUERY_CLOSED_STATUSES = new Set([
  ITEM_STATUSES.dulyMade,
  ITEM_STATUSES.approved,
  ITEM_STATUSES.rejected,
  ITEM_STATUSES.withdrawn
])

/**
 * RA-884: back to the item's page with the not-queried message, for a reply
 * to a query that is no longer open.
 */
export function notQueriedResponse(ctx, h) {
  ctx.request.yar.flash(
    FLASH_PROBLEM,
    ctx.t('pages.queryDeclaration.validation.notQueriedError')
  )
  return h.redirect(ctx.itemUrl)
}

// The backend's names for an ORS's fields, where the site record's differ.
const SITE_FIELD = { rejectedLoadsArrangements: 'repatriatedLoads' }

/**
 * The value of one of the queried ORS's editable fields: the item's own
 * answer over the ORS's value.
 */
export function orsValue(ctx, field) {
  const fromItem = ctx.item.effective?.[field]
  if (fromItem !== undefined && fromItem !== null) {
    return fromItem
  }
  return ctx.entry?.site?.[SITE_FIELD[field] ?? field] ?? ''
}

/**
 * The id an interim site of the query is addressed by: an existing one's
 * siteId, or the change id of one the item adds, which has no siteId
 * until it is granted.
 */
export const queriedInterimId = (site) => site.changeId ?? site.siteId

/** The item's `query` entry for one of the ORS's interim sites, or undefined. */
export function findQueriedInterimSite(item, interimSiteId) {
  return item.query?.interimSites?.find(
    (site) => String(queriedInterimId(site)) === String(interimSiteId)
  )
}

/**
 * Whether the operator answers the found item's query on the item routes: not
 * a tonnage band upgrade's, and a registration-only operator only a new or
 * registered ORS's (RA-856). Also the in-year change applications list's, for
 * its Queried rows' View (RA-884).
 */
export function isAnswerableHere(found, context) {
  if (!found || found.isTonnage) {
    return false
  }
  return !context.isRegistrationOnly || isRegistrationScopedOrs(found.item)
}

/**
 * Where the item is answered (`itemScope`) and what a BES upload's object key
 * is filed under (`uploadScopeId`): the accreditation, or the registration of
 * a new ORS or of an update of a registered ORS (RA-856).
 */
function scopesOf(item, context) {
  if (isRegistrationScopedOrs(item)) {
    return {
      itemScope: {
        registrationId: context.registrationId,
        materialType: context.materialType
      },
      uploadScopeId: context.registrationId
    }
  }
  const { applicationId } = context.application
  return { itemScope: applicationId, uploadScopeId: applicationId }
}

/**
 * RA-698: what every queried-item page needs, or `{ response }` when the page
 * must not render. A page is for the operator's own Queried ORS item only:
 * anything else (a tonnage item, an unknown item) is a 404, and an item that
 * is no longer Queried goes back to its own page, which is read only: with
 * the not-queried message when its query has been closed (RA-884).
 *
 * A new ORS isn't on an accreditation until it is granted, and an update of a
 * registered ORS (RA-856) is on none, so each is answered on the registration's
 * routes (`itemScope`), and a registration-only operator can answer one. Any
 * other registration-only item has no accreditation to answer on, so is a 404.
 */
export async function loadQueriedItem(request, h) {
  const { context, t, currentLocale, response } = await loadManagePage(
    request,
    h,
    { allowRegistrationOnly: true }
  )
  if (response) {
    return { response }
  }
  const view = await fetchChangeRequestsView(request, context)
  if (!view) {
    return { response: serviceProblem(request, h, t) }
  }
  const found = findItem(view.requests ?? [], request.params.itemId)
  if (!isAnswerableHere(found, context)) {
    throw Boom.notFound()
  }

  const { item } = found
  const { itemScope, uploadScopeId } = scopesOf(item, context)
  const itemUrl = respondUrl(request.params, item.itemId, currentLocale)
  if (QUERY_CLOSED_STATUSES.has(item.status)) {
    return { response: notQueriedResponse({ request, t, itemUrl }, h) }
  }
  if (item.status !== ITEM_STATUSES.queried || !item.query) {
    return { response: h.redirect(itemUrl) }
  }

  // The shared step templates caption themselves from here.
  request.app.applicationHeader = { captionText: manageCaption(context, t) }

  return {
    ctx: {
      request,
      t,
      currentLocale,
      context,
      view,
      item,
      entry: view.sites?.find((site) => isItemForSite(item, site)),
      itemUrl,
      params: request.params,
      organisationId: context.reExOrganisationId,
      applicationId: context.application?.applicationId ?? null,
      itemScope,
      uploadScopeId
    }
  }
}
