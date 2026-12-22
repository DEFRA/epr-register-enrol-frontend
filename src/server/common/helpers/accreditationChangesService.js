import { apiClient } from '../api-client.js'

// RA-492: client for the backend's accreditation-changes API (see the
// backend's AccreditationChanges endpoints). apiClient throws on a non-OK
// response with error.status set; callers decide what each status means.

const base = (organisationId, applicationId) =>
  `/api/v1/accreditation-changes/${encodeURIComponent(organisationId)}/${encodeURIComponent(applicationId)}`

const registration = (organisationId, registrationId, materialType) =>
  `/api/v1/accreditation-changes/${encodeURIComponent(organisationId)}/registrations/${encodeURIComponent(registrationId)}/${encodeURIComponent(materialType)}`

const current = (organisationId, applicationId) =>
  `${base(organisationId, applicationId)}/requests/current`

// RA-698: a queried item sits in a submitted request, so its routes are keyed
// by the item, not by the draft. Its scope is the accreditation's id or,
// for a new ORS (which isn't on an accreditation until it is granted)
// the registration as `{ registrationId, materialType }`.
const item = (organisationId, scope, itemId) =>
  `${
    typeof scope === 'object' && scope !== null
      ? registration(organisationId, scope.registrationId, scope.materialType)
      : base(organisationId, scope)
  }/items/${encodeURIComponent(itemId)}`

/**
 * RA-697: one change within a request. A site entry on a request's `sites`
 * carries these alongside its RA-492 fields; a tonnage band upgrade request
 * has no sites and one `tonnageBandUpgrade` item, which adds `requestedBand`.
 *
 * @typedef {object} ChangeRequestItem
 * @property {string} itemId
 * @property {string} changeType - one of CHANGE_TYPES
 * @property {string} status - InProgress, Submitted, Queried, Updated,
 *   DulyMade, Approved, Rejected or Withdrawn
 * @property {string|null} validFrom
 * @property {string|null} withdrawnAt
 */

const tonnageUpgrade = (organisationId, applicationId) =>
  `${base(organisationId, applicationId)}/tonnage-band-upgrade`

const tonnageDraft = (organisationId, applicationId) =>
  `${tonnageUpgrade(organisationId, applicationId)}/requests/current`

export const accreditationChangesService = {
  /**
   * RA-497: where the accreditation's tonnage band upgrade stands, for the
   * Upgrade tonnage link: `{ state, requestId, currentBand, higherBands }`
   * with state None, Draft, Unpaid, Pending or TopBand. 409 when the
   * accreditation can't be upgraded (not current-year, or no band).
   */
  getTonnageUpgradeState(organisationId, applicationId) {
    return apiClient.get(tonnageUpgrade(organisationId, applicationId))
  },

  /** RA-497: the tonnage band upgrade draft; 404 when there is none. */
  getTonnageUpgradeDraft(organisationId, applicationId) {
    return apiClient.get(tonnageDraft(organisationId, applicationId))
  },

  /**
   * RA-497: starts the draft with `{ requestedBand }`. 400
   * (`errors.requestedBand`) for a band that isn't higher, 409 when no
   * upgrade can start.
   */
  startTonnageUpgrade(organisationId, applicationId, requestedBand) {
    return apiClient.post(tonnageDraft(organisationId, applicationId), {
      requestedBand
    })
  },

  /** RA-497: changes the draft's band; fails as startTonnageUpgrade does. */
  changeTonnageUpgradeBand(organisationId, applicationId, requestedBand) {
    return apiClient.patch(tonnageDraft(organisationId, applicationId), {
      requestedBand
    })
  },

  /** RA-497: cancels the draft. 404 without one, 409 once CM may hold it. */
  cancelTonnageUpgrade(organisationId, applicationId) {
    return apiClient.delete(tonnageDraft(organisationId, applicationId))
  },

  /**
   * RA-497: submits the draft with the declaration and payment reference.
   * 404 without a draft, 409 when it can no longer go, 422 for a request
   * holding sites, 503 when Case Management fails (the draft is kept).
   */
  submitTonnageUpgrade(organisationId, applicationId, body) {
    return apiClient.post(
      `${tonnageDraft(organisationId, applicationId)}/submit`,
      body,
      { timeout: 20000 }
    )
  },

  /**
   * The accreditation's sites (none for a reprocessor), its draft
   * (`activeRequest`), every request newest first (`requests`, each with
   * `sites` items and a nullable `tonnageBandUpgrade`), and `pendingOrsIds`.
   * A site's `pendingRequestId` and `pendingRequestStatus` come from a request
   * with an active item for it; the status is that request's lifecycle
   * status (InProgress or Submitted).
   */
  getView(organisationId, applicationId) {
    return apiClient.get(base(organisationId, applicationId))
  },

  /**
   * RA-697: a registration-only operator's view, in the same shape with a
   * null applicationId and accreditationReference: the registration's
   * registered ORSs (none for a reprocessor). RA-659: and every request of
   * the registration and material, whichever accreditation (if any) its items
   * belong to. Read only.
   */
  getRegistrationView(organisationId, registrationId, materialType) {
    return apiClient.get(
      registration(organisationId, registrationId, materialType)
    )
  },

  /**
   * RA-659: the registration's one draft, whichever accreditation (if any)
   * its items belong to, read against that accreditation's ORSs or else the
   * registration's. 404 when there is none.
   */
  getRegistrationDraft(organisationId, registrationId, materialType) {
    return apiClient.get(
      `${registration(organisationId, registrationId, materialType)}/requests/current`
    )
  },

  /** RA-659: submits the registration's draft, as submit does. */
  submitForRegistration(organisationId, registrationId, materialType, body) {
    return apiClient.post(
      `${registration(organisationId, registrationId, materialType)}/requests/current/submit`,
      body,
      { timeout: 20000 }
    )
  },

  /**
   * RA-659: starts a new ORS on the registration's draft (starting the draft
   * if there is none) with `{ siteName }`. Resolves to `{ itemId, request }`.
   * 400 for an invalid value, 409 for a reprocessor or a draft the regulator
   * may already hold.
   */
  addNewSite(organisationId, registrationId, materialType, body) {
    return apiClient.post(
      `${registration(organisationId, registrationId, materialType)}/requests/current/new-sites`,
      body
    )
  },

  /**
   * RA-659: saves a step of a new ORS. A partial body: a field left out stays
   * as it is, and an optional one sent blank is cleared. 400 for an invalid
   * value, 404 for no such new ORS in the draft.
   */
  patchNewSite(organisationId, registrationId, materialType, itemId, body) {
    return apiClient.patch(
      `${registration(organisationId, registrationId, materialType)}/requests/current/new-sites/${encodeURIComponent(itemId)}`,
      body
    )
  },

  /** RA-659: takes a new ORS out of the draft; 204 when that empties it. */
  removeNewSite(organisationId, registrationId, materialType, itemId) {
    return apiClient.delete(
      `${registration(organisationId, registrationId, materialType)}/requests/current/new-sites/${encodeURIComponent(itemId)}`
    )
  },

  newSiteBesEvidenceInitiateUrl(
    organisationId,
    registrationId,
    materialType,
    itemId
  ) {
    return `${registration(organisationId, registrationId, materialType)}/requests/current/new-sites/${encodeURIComponent(itemId)}/bes-evidence/initiate`
  },

  addNewSiteBesFile(
    organisationId,
    registrationId,
    materialType,
    itemId,
    body
  ) {
    return apiClient.post(
      `${registration(organisationId, registrationId, materialType)}/requests/current/new-sites/${encodeURIComponent(itemId)}/bes-evidence/files`,
      body
    )
  },

  /**
   * A new approved ORS's interim sites, keyed by its item: add, then
   * edit or remove (the draft entry goes) an added one. 422 when the new ORS
   * isn't being added to the accreditation.
   */
  addNewSiteInterim(
    organisationId,
    registrationId,
    materialType,
    itemId,
    body
  ) {
    return apiClient.post(
      `${registration(organisationId, registrationId, materialType)}/requests/current/new-sites/${encodeURIComponent(itemId)}/interim-sites`,
      body
    )
  },

  changeNewSiteInterim(
    organisationId,
    registrationId,
    materialType,
    itemId,
    changeId,
    body
  ) {
    return apiClient.patch(
      `${registration(organisationId, registrationId, materialType)}/requests/current/new-sites/${encodeURIComponent(itemId)}/interim-site-changes/${encodeURIComponent(changeId)}`,
      body
    )
  },

  removeNewSiteInterim(
    organisationId,
    registrationId,
    materialType,
    itemId,
    changeId
  ) {
    return apiClient.delete(
      `${registration(organisationId, registrationId, materialType)}/requests/current/new-sites/${encodeURIComponent(itemId)}/interim-site-changes/${encodeURIComponent(changeId)}`
    )
  },

  deleteNewSiteBesFile(
    organisationId,
    registrationId,
    materialType,
    itemId,
    fileId
  ) {
    return apiClient.delete(
      `${registration(organisationId, registrationId, materialType)}/requests/current/new-sites/${encodeURIComponent(itemId)}/bes-evidence/files/${encodeURIComponent(fileId)}`
    )
  },

  /**
   * RA-683: starts a change to a registered ORS's details on the registration's
   * draft, by the ORS's site id. Starting one already in the draft returns the
   * draft. 404 for no such ORS, 409 when another change holds it.
   */
  addSiteUpdate(organisationId, registrationId, materialType, siteId) {
    return apiClient.post(
      `${registration(organisationId, registrationId, materialType)}/requests/current/site-updates/${encodeURIComponent(siteId)}`,
      {}
    )
  },

  /**
   * RA-683: saves a step of a registered ORS's update. A partial body, as for
   * a new ORS; every detail can change.
   */
  patchSiteUpdate(organisationId, registrationId, materialType, siteId, body) {
    return apiClient.patch(
      `${registration(organisationId, registrationId, materialType)}/requests/current/site-updates/${encodeURIComponent(siteId)}`,
      body
    )
  },

  /** RA-683: takes a registered ORS's update out of the draft. */
  removeSiteUpdate(organisationId, registrationId, materialType, siteId) {
    return apiClient.delete(
      `${registration(organisationId, registrationId, materialType)}/requests/current/site-updates/${encodeURIComponent(siteId)}`
    )
  },

  /**
   * RA-492: adds a registered ORS to the draft. RA-682: with
   * `CHANGE_TYPES.updateOverseasSite`, starts a change to an accredited ORS's
   * details instead. Starting one already in the draft returns the draft.
   */
  addSite(organisationId, applicationId, siteId, changeType) {
    return apiClient.post(`${current(organisationId, applicationId)}/sites`, {
      siteId,
      ...(changeType ? { changeType } : {})
    })
  },

  // RA-682 AC04: an ORS update's interim site changes.
  addInterimSite(organisationId, applicationId, siteId, body) {
    return apiClient.post(
      `${current(organisationId, applicationId)}/sites/${siteId}/interim-sites`,
      body
    )
  },

  changeInterimSite(
    organisationId,
    applicationId,
    siteId,
    interimSiteId,
    body
  ) {
    return apiClient.patch(
      `${current(organisationId, applicationId)}/sites/${siteId}/interim-sites/${interimSiteId}`,
      body
    )
  },

  removeInterimSite(organisationId, applicationId, siteId, interimSiteId) {
    return apiClient.delete(
      `${current(organisationId, applicationId)}/sites/${siteId}/interim-sites/${interimSiteId}`
    )
  },

  changeInterimSiteAddition(
    organisationId,
    applicationId,
    siteId,
    changeId,
    body
  ) {
    return apiClient.patch(
      `${current(organisationId, applicationId)}/sites/${siteId}/interim-site-changes/${encodeURIComponent(changeId)}`,
      body
    )
  },

  undoInterimSiteChange(organisationId, applicationId, siteId, changeId) {
    return apiClient.delete(
      `${current(organisationId, applicationId)}/sites/${siteId}/interim-site-changes/${encodeURIComponent(changeId)}`
    )
  },

  removeSite(organisationId, applicationId, siteId) {
    return apiClient.delete(
      `${current(organisationId, applicationId)}/sites/${siteId}`
    )
  },

  patchSite(organisationId, applicationId, siteId, body) {
    return apiClient.patch(
      `${current(organisationId, applicationId)}/sites/${siteId}`,
      body
    )
  },

  besEvidenceInitiateUrl(organisationId, applicationId) {
    return `${current(organisationId, applicationId)}/bes-evidence/initiate`
  },

  addBesEvidenceFile(organisationId, applicationId, siteId, body) {
    return apiClient.post(
      `${current(organisationId, applicationId)}/sites/${siteId}/bes-evidence/files`,
      body
    )
  },

  deleteBesEvidenceFile(organisationId, applicationId, siteId, fileId) {
    return apiClient.delete(
      `${current(organisationId, applicationId)}/sites/${siteId}/bes-evidence/files/${encodeURIComponent(fileId)}`
    )
  },

  /**
   * RA-698: changes the editable fields of a Queried item's ORS. A partial
   * body: a field left out stays as it is. 400 for a blank required field or
   * a bad email, 422 for a locked field, 409 when the item is not Queried.
   */
  patchItem(organisationId, applicationId, itemId, body) {
    return apiClient.patch(
      `${item(organisationId, applicationId, itemId)}/answers`,
      body
    )
  },

  /**
   * AC02B (RA-856): adds an interim site in the response to a queried item
   * (201). 422 when the item's type has no interim sites, 409 when the item
   * is not Queried, 400 for invalid details.
   */
  addItemInterimSite(organisationId, scope, itemId, body) {
    return apiClient.post(
      `${item(organisationId, scope, itemId)}/interim-sites`,
      body
    )
  },

  /**
   * AC02B: removes one of the ORS's interim sites in the response (by its
   * site id), or takes back a change made in it (by the change's id: an
   * added site goes, a removal is undone). 404 when nothing matches.
   */
  removeItemInterimSite(organisationId, scope, itemId, interimSiteOrChangeId) {
    return apiClient.delete(
      `${item(organisationId, scope, itemId)}/interim-sites/${encodeURIComponent(interimSiteOrChangeId)}`
    )
  },

  /** RA-698: as patchItem, for one interim site of the queried ORS. */
  patchItemInterimSite(
    organisationId,
    applicationId,
    itemId,
    interimSiteId,
    body
  ) {
    return apiClient.patch(
      `${item(organisationId, applicationId, itemId)}/interim-sites/${encodeURIComponent(interimSiteId)}/answers`,
      body
    )
  },

  /**
   * RA-719: starts a GOV.UK Pay card payment for a submitted, charged request.
   * Answers { paymentId, nextUrl }: send the operator's browser to nextUrl.
   * 409 when already paid, paying by bank transfer, nothing to pay or a
   * payment is in progress; 422 when card payment isn't allowed (regulator,
   * or over the card limit); 503 when GOV.UK Pay can't say how an earlier
   * attempt ended or the payment couldn't be started; 404 for no such request.
   */
  createPayment(organisationId, applicationId, requestId, language = 'en') {
    return apiClient.post(
      `${base(organisationId, applicationId)}/requests/${encodeURIComponent(requestId)}/payments?language=${language === 'cy' ? 'cy' : 'en'}`,
      {},
      { timeout: 20000 }
    )
  },

  /**
   * RA-920: before the bank details, cancels any unfinished GOV.UK Pay card
   * payment for the request, so it can't also be paid in an old tab. 204 when
   * nothing is open or the open attempt was cancelled (including when part of
   * the request is already paid by bank transfer); 409 `already-paid` when the
   * request is fully paid; 409 `payment-in-progress` when a payment is in
   * progress; 503 `payment-status-unknown` when GOV.UK Pay can't say how an
   * attempt ended; 404 for no such request.
   */
  cancelOpenPayment(organisationId, applicationId, requestId) {
    return apiClient.post(
      `${base(organisationId, applicationId)}/requests/${encodeURIComponent(requestId)}/payments/cancel-open`,
      {},
      { timeout: 20000 }
    )
  },

  /**
   * RA-721: the payment the return URL's token names, after the backend has
   * asked GOV.UK Pay for its outcome. When GOV.UK Pay can't be asked, it is
   * the payment as last recorded, still unfinished. 404 for an unknown token.
   */
  getPayment(organisationId, applicationId, token) {
    return apiClient.get(
      `${base(organisationId, applicationId)}/payments/${encodeURIComponent(token)}`,
      { timeout: 20000 }
    )
  },

  /**
   * RA-777: where each submitted request's charge stands (NotCharged,
   * Outstanding, InProgress, PayingByBankTransfer or Paid), without asking
   * GOV.UK Pay.
   */
  getPaymentStatuses(organisationId, applicationId) {
    return apiClient.get(
      `${base(organisationId, applicationId)}/payment-status`
    )
  },

  /**
   * RA-777 AC07: one request's payment status. With verify, the backend asks
   * GOV.UK Pay about any open card attempt first.
   */
  getRequestPaymentStatus(
    organisationId,
    applicationId,
    requestId,
    { verify = false } = {}
  ) {
    return apiClient.get(
      `${base(organisationId, applicationId)}/requests/${encodeURIComponent(requestId)}/payment-status?verify=${verify}`,
      { timeout: 20000 }
    )
  },

  itemBesEvidenceInitiateUrl(organisationId, applicationId, itemId) {
    return `${item(organisationId, applicationId, itemId)}/bes-evidence/initiate`
  },

  addItemBesFile(organisationId, applicationId, itemId, body) {
    return apiClient.post(
      `${item(organisationId, applicationId, itemId)}/bes-evidence/files`,
      body
    )
  },

  /** RA-698: 422 for a file that existed before the query. */
  deleteItemBesFile(organisationId, applicationId, itemId, fileId) {
    return apiClient.delete(
      `${item(organisationId, applicationId, itemId)}/bes-evidence/files/${encodeURIComponent(fileId)}`
    )
  },

  /**
   * RA-698: answers the query. Tells the regulator, then moves the item to
   * Updated; 422 when nothing has changed. As for submit, the backend waits
   * for the regulator's side, so this waits longer than it.
   */
  resubmitItem(organisationId, applicationId, itemId, body) {
    return apiClient.post(
      `${item(organisationId, applicationId, itemId)}/resubmit`,
      body,
      { timeout: 20000 }
    )
  },

  // RA-739: the backend waits up to 15s for Case Management, so this must
  // wait longer or the backend sees a cancelled request instead of a timeout.
  submit(organisationId, applicationId, body) {
    return apiClient.post(
      `${current(organisationId, applicationId)}/submit`,
      body,
      { timeout: 20000 }
    )
  }
}

/**
 * The `errors` map of a 400/422 ValidationProblem. apiClient keeps the
 * response body as text, so it is parsed here; anything unreadable gives an
 * empty map.
 */
export function validationErrors(err) {
  const body = err.response
  try {
    const parsed = typeof body === 'string' ? JSON.parse(body) : body
    return parsed?.errors && typeof parsed.errors === 'object'
      ? parsed.errors
      : {}
  } catch {
    return {}
  }
}

/**
 * The message of a 409: Results.Conflict(string) sends it as a JSON string,
 * a ProblemDetails as its detail. Null when the body is neither.
 */
export function conflictMessage(err) {
  try {
    const body =
      typeof err.response === 'string' ? JSON.parse(err.response) : null
    return typeof body === 'string' ? body : (body?.detail ?? null)
  } catch {
    return null
  }
}
