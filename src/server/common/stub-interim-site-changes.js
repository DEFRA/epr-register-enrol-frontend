// RA-682: the stub's interim site changes on an ORS update, as the backend
// keeps them. Split from stub-accreditation-changes.js, whose draft and
// request helpers they are given.
import { randomUUID } from 'node:crypto'

import { statusCodes } from './constants/status-codes.js'
import { sameValue } from './stub-accreditation-changes-view.js'

export function interimSiteChangeHandlers({
  draftUpdate,
  activeInterimSite,
  currentRequest,
  stubError
}) {
  // One change per interim site: a later change or removal replaces it, and a
  // change back to what the interim site holds drops it, as the backend does.
  function setInterimChange(ctx, siteId, interimSiteId, change) {
    const entry = draftUpdate(ctx, siteId)
    const interim = activeInterimSite(ctx, entry, interimSiteId)
    const unchanged =
      change.action === 'change' &&
      Object.entries(change.proposed).every(([field, value]) =>
        sameValue(value, interim[field])
      )
    entry.interimSiteChanges = [
      ...entry.interimSiteChanges.filter(
        (c) => c.interimSiteId !== interim.siteId
      ),
      ...(unchanged
        ? []
        : [
            { changeId: randomUUID(), interimSiteId: interim.siteId, ...change }
          ])
    ]
    return currentRequest(ctx)
  }

  function addInterimSite(ctx, siteId) {
    const entry = draftUpdate(ctx, siteId)
    entry.interimSiteChanges.push({
      changeId: randomUUID(),
      action: 'add',
      interimSiteId: null,
      proposed: { ...ctx.body }
    })
    return currentRequest(ctx)
  }

  function interimChange(ctx, siteId, changeId) {
    const entry = draftUpdate(ctx, siteId)
    const change = entry.interimSiteChanges.find((c) => c.changeId === changeId)
    if (!change) {
      throw stubError(statusCodes.notFound, 'Interim site change not found')
    }
    return { entry, change }
  }

  function changeInterimSiteAddition(ctx, siteId, changeId) {
    const { change } = interimChange(ctx, siteId, changeId)
    change.proposed = { ...ctx.body }
    return currentRequest(ctx)
  }

  function undoInterimSiteChange(ctx, siteId, changeId) {
    const { entry, change } = interimChange(ctx, siteId, changeId)
    entry.interimSiteChanges = entry.interimSiteChanges.filter(
      (c) => c !== change
    )
    return currentRequest(ctx)
  }

  return {
    setInterimChange,
    addInterimSite,
    changeInterimSiteAddition,
    undoInterimSiteChange
  }
}
