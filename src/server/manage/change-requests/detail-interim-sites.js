import {
  CHANGE_TYPES,
  canChangeInterimSites,
  isNewOrs,
  isOrsUpdate
} from '../../common/constants/changeRequests.js'
import { hasValue } from '../../common/helpers/hasValue.js'
import { allInterimSites } from '../../common/helpers/interimSites.js'
import {
  interimChangeTag,
  interimLine
} from '../../accreditation/manage-overseas-sites/update/view-model.js'
import { findQueriedInterimSite } from './respond/load.js'
import { respondUrl } from './respond/urls.js'

// The interim sites of an item's details page: their lines, tags and, for a
// queried item, the response's add, change, remove and undo links (AC02B).

export function interimSiteLine(interimSite) {
  return [
    interimSite.siteName,
    interimSite.country,
    (interimSite.operationCodes ?? []).join(', ')
  ]
    .filter(Boolean)
    .join(', ')
}

// The operator's own edits to an interim site over the ORS's record of it.
export function withInterimValues(interimSite, item) {
  const values = item.query?.interimSites?.find(
    (queried) => String(queried.siteId) === String(interimSite.siteId)
  )?.values
  const merged = { ...interimSite }
  for (const [field, value] of Object.entries(values ?? {})) {
    if (hasValue(value)) {
      // The query's answers carry the recycling operations as one comma list.
      merged[field] =
        field === 'operationCodes' && typeof value === 'string'
          ? value
              .split(',')
              .map((code) => code.trim())
              .filter(Boolean)
              .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
          : value
    }
  }
  return merged
}

/**
 * The interim sites a queried item adds, as its open query lists them
 * (by their add change's id, with the operator's answers over the details
 * they were submitted with), so they can be answered like the ORS's own.
 */
export const queriedAddedInterimSites = (item) =>
  (item.query?.interimSites ?? [])
    .filter((queried) => queried.changeId != null)
    .map((queried) => ({
      ...queried.values,
      siteId: queried.changeId,
      country: queried.country,
      operationCodes: queried.operationCodes
    }))

// Interim site changes are an Update approved ORS's, an
// Add registered ORS's and a New approved ORS's (all additions, numbered only
// when granted); an Update registered ORS keeps listing the ORS's interim
// sites. A queried item keeps the list, whose sites the operator answers.
export const listsInterimChanges = (item, respond) =>
  ((isOrsUpdate(item) && item.selected) ||
    item.changeType === CHANGE_TYPES.addOverseasSite ||
    (isNewOrs(item) && item.selected)) &&
  !respond

/**
 * An ORS update's interim site changes, tagged as the Update approved
 * ORS details page tags them: changes and removals first, then additions. A
 * granted removal is gone from the ORS, so the change's own details name it,
 * and the ORS's record only stands in when the change has none.
 */
export function interimChangeRows(site, item, t) {
  const changes = item.interimSiteChanges ?? []
  const ordered = [
    ...changes.filter((change) => change.action !== 'add'),
    ...changes.filter((change) => change.action === 'add')
  ]
  return ordered.map((change) => {
    const details =
      change.proposed ??
      change.previous ??
      allInterimSites(site).find(
        (interim) => String(interim.siteId) === String(change.interimSiteId)
      ) ??
      {}
    return {
      key: `interim-change-${change.changeId}`,
      line: interimLine(details),
      tag: interimChangeTag(t, change.action)
    }
  })
}

const responseUrl = (respond, itemId, currentLocale, path) =>
  respondUrl(respond.params, itemId, currentLocale, `response/${path}`)

/**
 * AC02B: what the operator can do to one interim site of a queried item:
 * remove the ORS's own, or change or remove one added in the response (an
 * addition the regulator holds is answered as before, and removed here too).
 */
export function interimSiteActions({
  item,
  respond,
  interimSite,
  currentLocale,
  t
}) {
  if (!respond || !canChangeInterimSites(item)) {
    return {}
  }
  const queried = findQueriedInterimSite(item, interimSite.siteId)
  if (!queried) {
    return {}
  }
  const url = (path) =>
    responseUrl(respond, respond.itemId, currentLocale, path)
  if (queried.changeId == null) {
    return {
      removeUrl: url(`interim-sites/${queried.siteId}/remove`)
    }
  }
  return {
    ...(queried.inResponse && {
      changeUrl: url(`interim-site-changes/${queried.changeId}`),
      tag: interimChangeTag(t, 'add')
    }),
    removeUrl: url(`interim-site-changes/${queried.changeId}/remove`)
  }
}

/**
 * AC02B: the response's "Add an interim site" link and the interim sites it
 * removes, each with an undo.
 */
export function interimSiteResponse({ item, respond, currentLocale, t }) {
  if (!respond || !canChangeInterimSites(item)) {
    return {}
  }
  const url = (path) =>
    responseUrl(respond, respond.itemId, currentLocale, path)
  return {
    addInterimSiteUrl: url('interim-sites/new'),
    removedInterimSites: (item.query?.removedInterimSites ?? []).map(
      (removed) => ({
        key: removed.changeId,
        line: interimLine(removed),
        tag: interimChangeTag(t, 'remove'),
        undoUrl: url(`interim-site-changes/${removed.changeId}/undo`)
      })
    )
  }
}
