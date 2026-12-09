// The change-request stub's in-process stores, one per accreditation or
// registration, each holding its one InProgress draft and its submitted
// requests. Split from stub-accreditation-changes.js.

import { randomUUID } from 'node:crypto'

import { CHANGE_TYPES, ITEM_STATUSES } from './constants/changeRequests.js'

const state = new Map()

export function stubError(status, message, response) {
  return Object.assign(new Error(message), { status, response })
}

export function stateFor(key, initialRequests = () => []) {
  if (!state.has(key)) {
    const store = { draft: null, submitted: [] }
    for (const request of initialRequests()) {
      storeRequest(store, request)
    }
    state.set(key, store)
  }
  return state.get(key)
}

function newItem(changeType, item = {}) {
  return {
    itemId: randomUUID(),
    changeType,
    status: ITEM_STATUSES.inProgress,
    validFrom: null,
    withdrawnAt: null,
    caseManagementReference: null,
    ...item
  }
}

export function newSiteItem(entry) {
  return {
    // RA-812: only an ORS item has a valid to date, as on the backend.
    ...newItem(CHANGE_TYPES.addOverseasSite, { validTo: null, ...entry }),
    selected: entry.selected ?? false,
    answers: entry.answers ?? {},
    besEvidenceUploads: entry.besEvidenceUploads ?? []
  }
}

export function storeRequest(store, request) {
  const now = new Date().toISOString()
  const seeded = {
    createdAt: now,
    updatedAt: request.createdAt ?? now,
    submittedAt: null,
    submittedBy: null,
    submissionReference: null,
    ...request,
    sites: (request.sites ?? []).map(newSiteItem),
    tonnageBandUpgrade: request.tonnageBandUpgrade
      ? newItem(CHANGE_TYPES.upgradeTonnageBand, request.tonnageBandUpgrade)
      : null
  }
  if (seeded.status === ITEM_STATUSES.inProgress) {
    store.draft = seeded
  } else {
    store.submitted.push(seeded)
  }
}

/**
 * Stores a change request for `${orgId}/${appId}` as the backend's seed
 * would: a Submitted (or later) request, or the one InProgress draft.
 */
export function seedStubChangeRequest(key, request) {
  storeRequest(stateFor(key), request)
}
