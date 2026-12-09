// RA-492: API_STUB_ENABLED stand-in for the backend's accreditation-changes
// API (in-year requests to add registered ORSs to a granted accreditation),
// following the backend contract: one InProgress draft per approved
// application holding many sites, Submitted on declaration, charged the ORS
// fee per site.
// Sites come from the stub application itself, so any Approved exporter in
// the stub org docs (org 50019 is seeded for it) can be used locally.
// RA-697: each site on a request is an item with its own id, type and
// status; a tonnage band upgrade request has one tonnageBandUpgrade item and
// no sites. A site is pending only while an item for it is active, and a
// granted reprocessor's view lists its requests but no sites. Org 50018's
// accreditations start with the backend dev seed's requests
// (stub-change-request-seed.js).
// RA-697: a registration-only operator's view is read by organisation,
// registration and material (GET only), with the registration's ORSs as
// Registered sites; org 50021 starts with the backend dev seed's requests.
// RA-697 task 014: an accreditation's GET also lists its registration's
// registration-only requests for its material and year (pending counts them),
// but its active request is only ever its own draft.
// RA-682: an accredited ORS's details and interim sites can be changed as an
// update-overseas-site item, which is free: only adds are charged, and a
// request of updates alone is an update-overseas-site request.

import { randomUUID } from 'node:crypto'

import {
  CHANGE_TYPES,
  ITEM_STATUSES,
  ORS_UPDATE_DETAIL_FIELDS,
  SITE_ACCREDITATION_STATUSES,
  isOrsUpdate,
  isOrsWithdrawal,
  orsUpdateDetailsOf
} from './constants/changeRequests.js'
import { APPROVED_STATUS } from './constants/applicationStatuses.js'
import { statusCodes } from './constants/status-codes.js'
import { isItemForSite } from './helpers/changeRequestSite.js'
import { currentYear } from './helpers/currentYear.js'
import { requiresConditionsOfExport } from './helpers/overseasSiteAnswerValidation.js'
import { QUERIED_ITEM_ROUTES } from './stub-queried-items.js'
import { interimSiteChangeHandlers } from './stub-interim-site-changes.js'
import {
  seededStubChangeRequests,
  seededStubRegistrationChangeRequests
} from './stub-change-request-seed.js'
import {
  buildView,
  isActive,
  isUpdate
} from './stub-accreditation-changes-view.js'
import {
  LOCKABLE,
  changedLockedOrsFields,
  lockedFieldsOf,
  storedAnswer
} from './stub-ors-answers.js'

const REGISTRATION_RE =
  /^\/api\/v1\/accreditation-changes\/([^/]+)\/registrations\/([^/]+)\/([^/]+)(\/.*)?$/
const CHANGES_RE = /^\/api\/v1\/accreditation-changes\/([^/]+)\/([^/]+)(\/.*)?$/

const state = new Map()

// RA-739: Case Management's references, counted per year in process as the
// backend's StubCaseWorkingApiAdapter does, restarting at 1 with the app.
const IYC_SEQ_DIGITS = 5
const SUB_SEQ_DIGITS = 4
const referenceSequences = new Map()

function nextReference(prefix, year, digits) {
  const key = `${prefix}-${year}`
  const next = (referenceSequences.get(key) ?? 0) + 1
  referenceSequences.set(key, next)
  return `${key}-${String(next).padStart(digits, '0')}`
}

function stubError(status, message, response) {
  return Object.assign(new Error(message), { status, response })
}

function stateFor(key, initialRequests = () => []) {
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

function newSiteItem(entry) {
  return {
    // RA-812: only an ORS item has a valid to date, as on the backend.
    ...newItem(CHANGE_TYPES.addOverseasSite, { validTo: null, ...entry }),
    selected: entry.selected ?? false,
    answers: entry.answers ?? {},
    besEvidenceUploads: entry.besEvidenceUploads ?? []
  }
}

function setItemStatuses(request, status) {
  for (const item of [...request.sites, request.tonnageBandUpgrade]) {
    if (item) {
      item.status = status
    }
  }
}

function storeRequest(store, request) {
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

function siteOf(ctx, siteId) {
  return ctx.application.overseasSites.sites.find(
    (site) => site.siteId === Number(siteId)
  )
}

function draftSite(ctx, siteId) {
  const entry = ctx.store.draft?.sites.find(
    (site) => site.siteId === Number(siteId)
  )
  if (!entry) {
    throw stubError(statusCodes.notFound, 'Site not in the draft')
  }
  return entry
}

const currentRequest = (ctx) => ctx.view().activeRequest

function newUpdateItem(site) {
  return newSiteItem({
    changeType: CHANGE_TYPES.updateOverseasSite,
    siteId: site.siteId,
    proposed: orsUpdateDetailsOf(site),
    selected: site.selected !== false,
    interimSiteChanges: []
  })
}

function addSite(ctx) {
  const target = siteOf(ctx, ctx.body?.siteId)
  if (!target) {
    throw stubError(statusCodes.notFound, 'Site not found')
  }
  const updating = isOrsUpdate(ctx.body)
  const withdrawing = isOrsWithdrawal(ctx.body)
  const listed = ctx.view().sites.find((s) => s.siteId === target.siteId)
  const accredited =
    listed.accreditationStatus === SITE_ACCREDITATION_STATUSES.approved
  // RA-697: only one change per ORS can be active, so a registration-only
  // request counts too, its draft included: that draft is never this
  // accreditation's own, so the site can't join it here.
  const registrationOnly = registrationStore(ctx.orgId, ctx.application)
  const awaitingDecision = [
    ...ctx.store.submitted,
    ...(registrationOnly?.submitted ?? []),
    registrationOnly?.draft
  ]
    .filter(Boolean)
    .some((request) =>
      request.sites.some(
        (item) => isActive(item) && isItemForSite(item, target)
      )
    )
  // An update or a withdrawal is of an accredited ORS; an add is of a registered one.
  if (accredited !== (updating || withdrawing) || awaitingDecision) {
    throw stubError(statusCodes.conflict, 'Site cannot be added')
  }
  const inDraft = ctx.store.draft?.sites.find((s) => s.siteId === target.siteId)
  // RA-676 Q8: an ORS with another change in the draft can't be withdrawn, nor
  // changed while it is to be withdrawn.
  if (inDraft && inDraft.changeType !== changeTypeOf(ctx.body)) {
    throw stubError(
      statusCodes.conflict,
      'Site has another change in the draft'
    )
  }
  if (!ctx.store.draft) {
    storeRequest(ctx.store, {
      requestId: randomUUID(),
      status: ITEM_STATUSES.inProgress
    })
  }
  if (!inDraft) {
    ctx.store.draft.sites.push(newDraftItem(target, { updating, withdrawing }))
  }
  return currentRequest(ctx)
}

const changeTypeOf = (body) => body?.changeType ?? CHANGE_TYPES.addOverseasSite

// A withdrawal has no answers, details or evidence to hold.
function newDraftItem(site, { updating, withdrawing }) {
  if (withdrawing) {
    return newSiteItem({
      changeType: CHANGE_TYPES.withdrawOverseasSite,
      siteId: site.siteId
    })
  }
  return updating ? newUpdateItem(site) : newSiteItem({ siteId: site.siteId })
}

function removeSite(ctx, siteId) {
  draftSite(ctx, siteId)
  ctx.store.draft.sites = ctx.store.draft.sites.filter(
    (s) => s.siteId !== Number(siteId)
  )
  if (ctx.store.draft.sites.length === 0) {
    ctx.store.draft = null
  }
  return currentRequest(ctx)
}

const validationFailed = (errors) =>
  stubError(statusCodes.badRequest, 'Validation failed', { errors })

function patchSite(ctx, siteId) {
  const entry = draftSite(ctx, siteId)
  // As the backend: a withdrawal holds nothing to change.
  if (isOrsWithdrawal(entry)) {
    throw stubError(statusCodes.conflict, 'A withdrawal has nothing to change')
  }
  const site = siteOf(ctx, entry.siteId)
  if (isUpdate(entry)) {
    const changedLocked = changedLockedOrsFields(site, ctx.body)
    if (Object.keys(changedLocked).length > 0) {
      throw validationFailed(changedLocked)
    }
    for (const field of ORS_UPDATE_DETAIL_FIELDS) {
      if (ctx.body?.[field] !== undefined) {
        entry.proposed[field] = ctx.body[field] || null
      }
    }
    return currentRequest(ctx)
  }
  // As the backend's ConditionsOfExportRule.
  if (
    ctx.body?.conditionsOfExport != null &&
    !requiresConditionsOfExport(ctx.application.materialType)
  ) {
    throw validationFailed({
      conditionsOfExport: [
        "Conditions of export only apply to steel and aluminium, so can't be answered for this material."
      ]
    })
  }
  const locked = new Set(lockedFieldsOf(site))
  const answers = Object.entries(ctx.body ?? {}).filter(
    ([field, value]) => LOCKABLE.includes(field) && value != null
  )
  const errors = Object.fromEntries(
    answers
      .filter(([field]) => locked.has(field))
      .map(([field]) => [field, [`${field} is already recorded on the ORS`]])
  )
  if (Object.keys(errors).length > 0) {
    throw validationFailed(errors)
  }
  for (const [field, value] of answers) {
    entry.answers[field] = storedAnswer(field, value)
  }
  return currentRequest(ctx)
}

async function addBesEvidenceFile(ctx, siteId) {
  const entry = draftSite(ctx, siteId)
  const status = await ctx.deps.getUploadStatus(
    ctx.orgId,
    ctx.appId,
    ctx.body.fileUploadId
  )
  entry.besEvidenceUploads.push({
    fileId: ctx.body.fileUploadId,
    filename: status.form.file.filename,
    scanStatus: 'Clean',
    besEvidenceValidFromDate: ctx.body.besEvidenceValidFromDate ?? null,
    besEvidenceExpiryDate: ctx.body.besEvidenceExpiryDate ?? null
  })
  return currentRequest(ctx)
}

function deleteBesEvidenceFile(ctx, siteId, fileId) {
  const entry = draftSite(ctx, siteId)
  const remaining = entry.besEvidenceUploads.filter(
    (file) => file.fileId !== fileId
  )
  if (remaining.length === entry.besEvidenceUploads.length) {
    throw stubError(statusCodes.notFound, 'File not found')
  }
  entry.besEvidenceUploads = remaining
  return currentRequest(ctx)
}

function draftUpdate(ctx, siteId) {
  const entry = draftSite(ctx, siteId)
  if (!isUpdate(entry)) {
    throw stubError(statusCodes.notFound, 'Not an ORS update')
  }
  return entry
}

function activeInterimSite(ctx, entry, interimSiteId) {
  const interim = siteOf(ctx, entry.siteId).interimSites?.find(
    (site) => site.siteId === Number(interimSiteId)
  )
  if (!interim) {
    throw stubError(statusCodes.notFound, 'Interim site not found')
  }
  return interim
}

// RA-682: the interim site changes of an ORS update.
const {
  setInterimChange,
  addInterimSite,
  changeInterimSiteAddition,
  undoInterimSiteChange
} = interimSiteChangeHandlers({
  draftUpdate,
  activeInterimSite,
  currentRequest,
  stubError
})

function submit(ctx) {
  const { store } = ctx
  if (!store.draft) {
    throw stubError(statusCodes.notFound, 'No draft')
  }
  if (!currentRequest(ctx).isComplete) {
    throw stubError(statusCodes.unprocessableEntity, 'Incomplete')
  }
  store.draft.status = ITEM_STATUSES.submitted
  setItemStatuses(store.draft, ITEM_STATUSES.submitted)
  store.draft.submittedAt = new Date().toISOString()
  store.draft.submittedBy = {
    fullName: ctx.body.fullName,
    jobTitle: ctx.body.jobTitle,
    email: ctx.body.email ?? null
  }
  store.draft.paymentReference = ctx.body.paymentReference ?? null
  const { year } = ctx.application
  store.draft.submissionReference = nextReference('SUB', year, SUB_SEQ_DIGITS)
  for (const site of store.draft.sites) {
    site.caseManagementReference = nextReference(
      'IYC-ORS',
      year,
      IYC_SEQ_DIGITS
    )
  }
  store.submitted.push(store.draft)
  store.draft = null
  return ctx.view().requests[0]
}

const SITE_PATH = String.raw`/requests/current/sites/(\d+)`
const INTERIM_PATH = String.raw`${SITE_PATH}/interim-sites/(\d+)`
const INTERIM_CHANGE_PATH = `${SITE_PATH}/interim-site-changes/([^/]+)`

const ROUTES = [
  ['get', '', (ctx) => ctx.mergedView()],
  ['post', '/requests/current/sites', addSite],
  ['delete', SITE_PATH, removeSite],
  ['patch', SITE_PATH, patchSite],
  [
    'post',
    '/requests/current/bes-evidence/initiate',
    (ctx) => ctx.deps.initiateUpload(ctx.orgId, ctx.appId, ctx.body)
  ],
  ['post', `${SITE_PATH}/bes-evidence/files`, addBesEvidenceFile],
  ['delete', `${SITE_PATH}/bes-evidence/files/([^/]+)`, deleteBesEvidenceFile],
  ['post', `${SITE_PATH}/interim-sites`, addInterimSite],
  [
    'patch',
    INTERIM_PATH,
    (ctx, siteId, interimSiteId) =>
      setInterimChange(ctx, siteId, interimSiteId, {
        action: 'change',
        proposed: { ...ctx.body }
      })
  ],
  [
    'delete',
    INTERIM_PATH,
    (ctx, siteId, interimSiteId) =>
      setInterimChange(ctx, siteId, interimSiteId, {
        action: 'remove',
        proposed: null
      })
  ],
  ['patch', INTERIM_CHANGE_PATH, changeInterimSiteAddition],
  ['delete', INTERIM_CHANGE_PATH, undoInterimSiteChange],
  ['post', '/requests/current/submit', submit],
  ...QUERIED_ITEM_ROUTES
].map(([method, path, handle]) => ({
  method,
  pattern: new RegExp(`^${path}$`),
  handle
}))

async function grantedApplication(deps, orgId, appId, method) {
  const application = await deps.getApplication(orgId, appId)
  if (!application) {
    throw stubError(statusCodes.notFound, 'Application not found')
  }
  if (application.applicationStatus !== APPROVED_STATUS) {
    throw stubError(
      statusCodes.conflict,
      'Application is not a granted accreditation'
    )
  }
  if (method !== 'get' && !application.isExporter) {
    throw stubError(
      statusCodes.conflict,
      'Application is not a granted exporter accreditation'
    )
  }
  return application
}

// Read by the registration GET and merged into the accreditation GET.
function registrationState(orgId, registrationId, materialType, year, sites) {
  return stateFor(
    `${orgId}/registrations/${registrationId}/${materialType}/${year}`,
    () =>
      seededStubRegistrationChangeRequests(orgId, registrationId, sites, year)
  )
}

// The registration's one draft, read against its accreditation's
// ORSs when it has one (whose store holds it) or else the registration's. No
// writes or submit: those are always tested through the real backend.
async function registrationDraft(
  deps,
  { orgId, registrationId, year },
  registrationView
) {
  const application = await deps.getRegistrationAccreditation(
    orgId,
    registrationId,
    year
  )
  const accreditationDraft = application
    ? buildView(
        orgId,
        String(application.id),
        application,
        stateFor(`${orgId}/${application.id}`, () =>
          seededStubChangeRequests(orgId, String(application.id), application)
        )
      ).activeRequest
    : null
  const draft = accreditationDraft ?? registrationView.activeRequest
  if (!draft) {
    throw stubError(statusCodes.notFound, 'No draft')
  }
  return draft
}

async function registrationChanges(method, endpoint, deps) {
  const [, orgId, registrationId, material, rest = ''] =
    REGISTRATION_RE.exec(endpoint)
  if (method !== 'get' || !['', '/requests/current'].includes(rest)) {
    throw stubError(
      statusCodes.notFound,
      `No stub for ${method.toUpperCase()} ${endpoint}`
    )
  }
  const registration = await deps.getRegistration(orgId, registrationId)
  if (registration?.materialType.toLowerCase() !== material.toLowerCase()) {
    throw stubError(statusCodes.notFound, 'Registration not found')
  }
  if (registration.status !== APPROVED_STATUS) {
    throw stubError(statusCodes.conflict, 'Registration is not Approved')
  }
  const year = currentYear()
  const sites = registration.isExporter ? registration.sites : []
  const store = registrationState(
    orgId,
    registrationId,
    registration.materialType,
    year,
    sites
  )
  const view = buildView(
    orgId,
    null,
    {
      isExporter: registration.isExporter,
      overseasSites: { sites },
      organisationName: registration.organisationName,
      registrationId,
      registrationReference: registration.registrationNumber,
      materialType: registration.materialType,
      year
    },
    store
  )
  return rest === ''
    ? view
    : registrationDraft(deps, { orgId, registrationId, year }, view)
}

function registrationStore(orgId, application) {
  const { registrationId, materialType, year } = application
  if (!registrationId) {
    return null
  }
  return registrationState(
    orgId,
    registrationId,
    materialType,
    year,
    application.overseasSites?.sites ?? []
  )
}

/**
 * Handles one accreditation-changes call.
 *
 * @param {object} deps - { getApplication(orgId, appId) -> application or
 *   null, initiateUpload(orgId, appId, body), getUploadStatus(orgId, appId,
 *   fileUploadId), getRegistration(orgId, registrationId) -> the
 *   registration status with its registered ORSs (`sites`), or null }
 */
export async function stubAccreditationChanges(method, endpoint, body, deps) {
  if (REGISTRATION_RE.test(endpoint)) {
    return registrationChanges(method, endpoint, deps)
  }
  const [, orgId, appId, rest = ''] = CHANGES_RE.exec(endpoint)
  const application = await grantedApplication(deps, orgId, appId, method)
  const key = `${orgId}/${appId}`
  const store = stateFor(key, () =>
    seededStubChangeRequests(orgId, appId, application)
  )
  const ctx = {
    orgId,
    appId,
    key,
    application,
    store,
    body,
    deps,
    view: () => buildView(orgId, appId, application, store),
    // Only the GET merges: every write acts on the accreditation's own requests.
    mergedView: () =>
      buildView(
        orgId,
        appId,
        application,
        store,
        registrationStore(orgId, application)
      )
  }
  for (const route of ROUTES) {
    const match = route.method === method ? route.pattern.exec(rest) : null
    if (match) {
      return route.handle(ctx, ...match.slice(1))
    }
  }
  throw stubError(
    statusCodes.notFound,
    `No stub for ${method.toUpperCase()} ${endpoint}`
  )
}
