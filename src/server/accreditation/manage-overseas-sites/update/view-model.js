import {
  ITEM_STATUSES,
  SITE_ACCREDITATION_STATUSES,
  isOrsUpdate,
  orsUpdateDetailsOf
} from '../../../common/constants/changeRequests.js'
import { formatSiteAddress } from '../../../common/helpers/formatSiteAddress.js'
import { activeInterimSites } from '../../../common/helpers/interimSites.js'
import { besEvidenceRequired } from '../../../common/helpers/besEvidence.js'
import { hasValue } from '../../../common/helpers/hasValue.js'
import {
  findRequestSite,
  findSite,
  grantedBesUploads,
  isFieldAskedFor,
  siteDetailRows
} from '../view-model.js'
import {
  updateBesEvidenceFileDeleteUrl,
  updateBesEvidenceUrl,
  updateStepUrl
} from '../urls.js'
import { ANSWER_STEP_FOR_FIELD, STEP_FOR_ROW } from './steps.js'

// RA-682: view models for changing an accredited ORS's details, built from
// the backend's AccreditationChangesView. An ORS in the draft as an
// update-overseas-site item shows its proposed details; otherwise its own.

export function updateText(t, key, params) {
  return t(`pages.updateOverseasSite.${key}`, params)
}

/**
 * The accredited ORS and where it stands: in the draft as an update (its
 * proposed details apply), held by a submitted request (AC03: read only), or
 * free to change. Null when the site is not an accredited ORS of this
 * accreditation.
 */
export function resolveUpdate(view, siteId) {
  const entry = findSite(view, siteId)
  if (entry?.accreditationStatus !== SITE_ACCREDITATION_STATUSES.approved) {
    return null
  }
  const item = findRequestSite(view, siteId)
  const inDraft = isOrsUpdate(item)
  return {
    entry,
    item: inDraft ? item : null,
    pending: entry.pendingRequestStatus === ITEM_STATUSES.submitted,
    details: inDraft ? item.proposed : orsUpdateDetailsOf(entry.site)
  }
}

const ROW_LABELS = {
  'site-name': 'rows.orsName',
  'recycling-operation': 'rows.recyclingOperations'
}

// Every address line and the town, so a change to any of them shows. An ORS
// with only a one-line siteAddress (which ends with its country) shows that
// until an address is proposed.
function locationValue(site) {
  return site.addressLine1
    ? formatSiteAddress(site)
    : (site.siteAddress ?? formatSiteAddress(site))
}

// RA-847: never blank, so a row with no Upload isn't read as missing evidence.
// "Not provided" reads as on the change request detail page.
function besEvidenceValue(t, files, required) {
  if (files.length) {
    return files.map(({ filename }) => filename).join(', ')
  }
  return required
    ? t('pages.manageChangeRequests.detail.notProvided')
    : t('pages.uploadEvidenceList.notRequiredEu')
}

/**
 * RA-682: BES evidence can't be amended, but new evidence can be uploaded. The
 * ORS's own files are shown and can't be removed; the update's can be.
 */
function besEvidenceRow({ t, applicationId, update }) {
  const { entry, item, pending } = update
  const { held, added } = grantedBesUploads(entry.site, item)
  const file =
    (deleteUrl) =>
    ({ fileId, filename }) => ({
      fileId,
      filename,
      deleteUrl: deleteUrl?.(fileId) ?? null
    })
  const files = [
    ...held.map(file(null)),
    ...added.map(
      file(
        pending
          ? null
          : (fileId) =>
              updateBesEvidenceFileDeleteUrl(
                applicationId,
                entry.siteId,
                fileId
              )
      )
    )
  ]
  const required = besEvidenceRequired(entry.site)
  return {
    id: 'bes-evidence',
    label: t('pages.manageOverseasSites.rows.besEvidence'),
    value: besEvidenceValue(t, files, required),
    files,
    action:
      pending || !required
        ? null
        : {
            href: updateBesEvidenceUrl(applicationId, entry.siteId),
            text: updateText(t, 'besEvidence.upload')
          }
  }
}

const answerOr = (answer, held) => (hasValue(answer) ? answer : held)

/**
 * RA-935: the ORS's accreditation answers as the update leaves them: what it
 * adds where the ORS holds none, else the ORS's own, and the rejected loads
 * arrangements it proposes. Country and coordinates are the ORS's (AC02).
 */
function updateAnswers({ entry, item, details }) {
  const site = entry.site
  const effective = item?.effective ?? {}
  return {
    country: site.country,
    coordinates: site.coordinates,
    operationCodes: answerOr(effective.operationCodes, site.operationCodes),
    baselCodes: answerOr(effective.baselCodes, entry.heldBaselCodes),
    rejectedLoadsArrangements:
      details.repatriatedLoads ?? site.repatriatedLoads,
    conditionsOfExport: answerOr(
      effective.conditionsOfExport,
      site.conditionsOfExport
    )
  }
}

/**
 * RA-935: an answer the ORS holds none of can be added, and stays changeable
 * once added. It is missing until the update adds it: before the update is
 * started, every one that can be added is.
 */
function addedAnswers({ entry, item }) {
  const addable = new Set(entry.addableFields ?? [])
  return {
    step: (field) => (addable.has(field) ? ANSWER_STEP_FOR_FIELD[field] : null),
    missing: (field) =>
      item ? (item.missingFields ?? []).includes(field) : addable.has(field)
  }
}

/**
 * The ORS's summary rows, as RA-492's summary builds them, with the update's
 * details in place of the ORS's own. Editable rows link to their step; a
 * pending ORS has no actions.
 */
export function buildDetailRows({ t, applicationId, update, materialType }) {
  const { entry, details, pending } = update
  const site = entry.site
  const shown = { ...site, ...details }
  const added = addedAnswers(update)
  const rows = siteDetailRows(t, shown, updateAnswers(update))
    // RA-682: conditions of export apply to steel and aluminium only.
    .filter(({ field }) => isFieldAskedFor(field, materialType))
    .map(({ id, field, label, value }) => {
      const step = STEP_FOR_ROW[id] ?? added.step(field)
      return {
        id,
        label: ROW_LABELS[id] ? updateText(t, ROW_LABELS[id]) : label,
        value: id === 'location' ? locationValue(shown) : value,
        missing: !pending && Boolean(field) && added.missing(field),
        action:
          step && !pending
            ? {
                href: updateStepUrl(applicationId, entry.siteId, step),
                text: t('pages.manageOverseasSites.change')
              }
            : null
      }
    })
  return [...rows, besEvidenceRow({ t, applicationId, update })]
}

const INTERIM_TAGS = {
  change: { key: 'interim.changed', colour: 'blue' },
  add: { key: 'interim.new', colour: 'turquoise' },
  remove: { key: 'interim.toBeRemoved', colour: 'red' }
}

/** The "Changed" / "New" / "To be removed" tag for an interim site change. */
export function interimChangeTag(t, action) {
  const tag = INTERIM_TAGS[action]
  return tag ? { text: updateText(t, tag.key), colour: tag.colour } : null
}

/** An interim site on one line: its name, country and operation codes. */
export function interimLine(details) {
  return [details.siteName, details.country, ...(details.operationCodes ?? [])]
    .filter(Boolean)
    .join(', ')
}

const NO_INTERIM_ACTIONS = {
  changeUrl: null,
  removeUrl: null,
  undoUrl: null,
  restoreUrl: null
}

function existingInterimActions(interimSiteId, change, urls) {
  const undo = () => `${urls.addition(change.changeId)}/undo`
  if (change?.action === 'remove') {
    return { ...NO_INTERIM_ACTIONS, restoreUrl: undo() }
  }
  return {
    ...NO_INTERIM_ACTIONS,
    changeUrl: urls.existing(interimSiteId),
    removeUrl: `${urls.existing(interimSiteId)}/remove`,
    undoUrl: change?.action === 'change' ? undo() : null
  }
}

/**
 * AC04: the ORS's interim sites as the update would leave them: each active
 * one, changed or marked for removal, then the ones being added. Each says
 * what the operator can do with it, none when the ORS is pending.
 * Undo only reverts a change, Add puts back a removed site, and an added
 * site is taken out with Remove. `urls` (urls.js's updateInterimUrls or
 * addInterimUrls) say where each action goes.
 */
export function buildInterimRows({ t, update, urls }) {
  const { entry, item, pending } = update
  const tag = (state) => interimChangeTag(t, state)
  const changes = item?.interimSiteChanges ?? []
  const changeFor = (interimSiteId) =>
    changes.find((c) => String(c.interimSiteId) === String(interimSiteId))
  const existing = activeInterimSites(entry.site).map((interim) => {
    const change = changeFor(interim.siteId)
    return {
      key: `interim-${interim.siteId}`,
      line: interimLine(change?.proposed ?? interim),
      tag: tag(change?.action ?? 'unchanged'),
      ...(pending
        ? NO_INTERIM_ACTIONS
        : existingInterimActions(interim.siteId, change, urls))
    }
  })
  const added = changes
    .filter((change) => change.action === 'add')
    .map((change) => ({
      key: `interim-new-${change.changeId}`,
      line: interimLine(change.proposed),
      tag: tag('add'),
      changeUrl: pending ? null : urls.addition(change.changeId),
      removeUrl: pending ? null : `${urls.addition(change.changeId)}/remove`,
      undoUrl: null,
      restoreUrl: null
    }))
  return [...existing, ...added]
}

export function interimFields(update, interimSiteId) {
  const interim = activeInterimSites(update.entry.site).find(
    (site) => String(site.siteId) === String(interimSiteId)
  )
  if (!interim) {
    return null
  }
  const change = update.item?.interimSiteChanges?.find(
    (c) => String(c.interimSiteId) === String(interimSiteId)
  )
  return change?.action === 'change' ? change.proposed : interim
}

export function interimAddition(update, changeId) {
  return update.item?.interimSiteChanges?.find(
    (c) => c.changeId === changeId && c.action === 'add'
  )
}
