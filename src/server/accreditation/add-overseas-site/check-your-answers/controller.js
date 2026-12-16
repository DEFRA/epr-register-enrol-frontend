import { getLocaleAndTranslator } from '../../../common/helpers/get-locale-translator.js'
import { accreditationApiService } from '../../../common/helpers/accreditationApiService.js'
import { ACCREDITATION_SESSION_KEYS } from '../../../common/constants/accreditationSessionKeys.js'
import { statusCodes } from '../../../common/constants/status-codes.js'
import { guardOverseasSiteWizardEntry } from '../../../common/helpers/overseasSiteWizardGuard.js'
import {
  getAddOrsSession,
  setAddOrsSession,
  clearAddOrsSession
} from '../../../common/helpers/addOverseasSiteSession.js'
import {
  resetAddInterimSiteSession,
  setAddInterimSiteSession
} from '../../../common/helpers/addInterimSiteSession.js'
import { formatSiteAddress } from '../../../common/helpers/formatSiteAddress.js'
import { clearReturnToSiteCya } from '../../../common/helpers/besReturnToSiteCya.js'
import {
  accessSectionStatus,
  guardSectionWrite
} from '../../../common/helpers/queriedSectionAccess.js'
import { buildSiteBesEvidence, hasPendingSiteChange } from './bes-evidence.js'
import { annotateRows, buildRows } from './rows.js'
import { logStructuredError } from '../../../common/helpers/logging/log-structured-error.js'
import { describeSiteSaveValidationError } from '../../../common/helpers/logging/describe-site-save-validation-error.js'
import { activeInterimSites } from '../../../common/helpers/interimSites.js'
import { findIncompleteAnswers } from '../../../common/helpers/overseasSiteCompleteness.js'
import { logUnsavedSite } from '../../../common/helpers/incompleteSitesLog.js'

const ORS_SUCCESS_FLASH = 'orsSuccess'
const ORS_PROMOTE_SUCCESS_FLASH = 'orsPromoteSuccess'
const ORS_EDIT_SUCCESS_FLASH = 'orsEditSuccess'

const ADD_INTERIM_SITE_ACTION = 'addInterimSite'
const DELETE_BASEL_CODE_ACTION_PREFIX = 'deleteBaselCode-'
const DELETE_BES_FILE_ACTION_PREFIX = 'deleteBesFile-'

function selectOrsUrl(applicationId) {
  return `/accreditation/select-overseas-sites/${applicationId}`
}

function addInterimSiteCountryUrl(applicationId) {
  return `/accreditation/add-interim-site/${applicationId}/country`
}

function repatriatedLoadsUrl(applicationId) {
  return `/accreditation/add-overseas-site/${applicationId}/repatriated-loads`
}

function conditionsOfExportUrl(applicationId) {
  return `/accreditation/add-overseas-site/${applicationId}/conditions-of-export`
}

function cyaUrl(applicationId) {
  return `/accreditation/add-overseas-site/${applicationId}/check-your-answers`
}

function renderPage(h, viewData) {
  return h.view(
    'accreditation/add-overseas-site/check-your-answers/index',
    viewData
  )
}

function summariseInterimSite(site) {
  return {
    siteName: site.siteName,
    location: formatSiteAddress(site),
    contactName: site.contactName,
    contactEmail: site.contactEmail,
    contactPhone: site.contactPhone,
    recyclingOperation: (site.operationCodes ?? []).join(', ')
  }
}

// The saved record behind the site being included or changed: its interim sites
// (read-only here; they are changed from the site list) and BES evidence come
// from it. A failure to load it must not stop the operator reviewing and saving
// the site itself.
async function loadSavedSite(request, organisationId, applicationId, session) {
  const siteId = session.editingSiteId ?? session.promotingSiteId
  if (siteId == null) {
    return {}
  }
  try {
    const application = await accreditationApiService.getApplication(
      organisationId,
      applicationId
    )
    const site = application?.overseasSites?.sites?.find(
      (candidate) => candidate.siteId === siteId
    )
    return { application, site }
  } catch (err) {
    request.server.logger.warn(
      { err },
      `Could not load the saved site for the check-your-answers summary, application ${applicationId}`
    )
    return {}
  }
}

async function loadSavedSiteViewData(
  request,
  t,
  organisationId,
  applicationId,
  session
) {
  const { application, site } = await loadSavedSite(
    request,
    organisationId,
    applicationId,
    session
  )
  return {
    interimSites: activeInterimSites(site).map(summariseInterimSite),
    besEvidence: buildSiteBesEvidence(
      t,
      application,
      site,
      applicationId,
      session
    )
  }
}

// RA-486: the last wizard step before this page depends on materialType —
// Steel/Aluminium sites also visit conditions-of-export, everyone else goes
// straight from repatriated-loads to here. Mirrors the same conditional
// used to decide whether the conditionsOfExport row is shown above.
//
// RA-636: when the wizard was entered from the ORS list (Change or Add To
// Accreditation), Back returns to that list instead.
function cyaBackLink(applicationId, session) {
  if (session.editingSiteId != null || session.promotingSiteId != null) {
    return selectOrsUrl(applicationId)
  }
  return session.conditionsOfExport != null
    ? conditionsOfExportUrl(applicationId)
    : repatriatedLoadsUrl(applicationId)
}

function buildViewData(
  t,
  applicationId,
  session,
  error,
  { materialType, issues = [], interimSites = [], besEvidence = null } = {}
) {
  const { rows, errorSummary } = annotateRows(
    buildRows(t, applicationId, session, materialType),
    issues
  )
  return {
    pageTitle: t('pages.addOverseasSite.cya.title'),
    heading: t('pages.addOverseasSite.cya.heading'),
    submitButton: t('pages.addOverseasSite.cya.submitButton'),
    addInterimSiteButton: t('pages.addOverseasSite.cya.addInterimSiteButton'),
    cancelLink: t('pages.addOverseasSite.cya.cancelLink'),
    backLink: cyaBackLink(applicationId, session),
    cancelUrl: selectOrsUrl(applicationId),
    rows,
    errorSummary,
    interimSites,
    besEvidence,
    interimSitesHeading: t('pages.addOverseasSite.cya.interimSitesHeading'),
    interimSiteLabels: {
      location: t('pages.addInterimSite.cya.rows.location'),
      contactName: t('pages.addInterimSite.cya.rows.contactName'),
      contactEmail: t('pages.addInterimSite.cya.rows.contactEmail'),
      contactPhone: t('pages.addInterimSite.cya.rows.contactPhone'),
      recyclingOperation: t('pages.addInterimSite.cya.rows.recyclingOperation')
    },
    notProvidedLabel: t('pages.addOverseasSite.cya.notProvided'),
    changeLabel: t('pages.addOverseasSite.cya.changeLink'),
    removeCodeLabel: t('pages.addOverseasSite.cya.removeCode'),
    noCodesEnteredLabel: t('pages.addOverseasSite.cya.noCodesEntered'),
    error
  }
}

// RA-482: shared by both createOverseasSite and promoteOverseasSite -- their payload shapes
// converged once orsId (the one field that differed) moved to server-side generation.
// Promoting a registered site keeps its existing orsId/siteId server-side either way, so
// this payload never carries them for that path either.
function buildSitePayload(session) {
  const codes = session.baselAndOecdCodes ?? []
  return {
    siteName: session.siteName,
    addressLine1: session.addressLine1,
    addressLine2: session.addressLine2 ?? null,
    townOrCity: session.townOrCity,
    country: session.country,
    coordinates: session.coordinates ?? null,
    contactName: session.siteContactName,
    contactEmail: session.siteContactEmail,
    contactPhone: session.siteContactPhone ?? null,
    operationCodes: session.recyclingOperationCodes ?? [],
    code1: codes[0] ?? null,
    code2: codes[1] ?? null,
    code3: codes[2] ?? null,
    repatriatedLoads: session.repatriatedLoads,
    conditionsOfExport: session.conditionsOfExport ?? null
  }
}

// Extracted from addOrsCyaPostController (SonarCloud cognitive complexity):
// pulls the "delete one Basel/OECD code row" action fully out of the POST
// handler's own branching, since it's a self-contained session mutation with
// no dependency on the rest of the handler's flow.
function handleDeleteBaselCode(request, h, session, action, applicationId) {
  const codeIndex = Number.parseInt(
    action.replace(DELETE_BASEL_CODE_ACTION_PREFIX, ''),
    10
  )
  const codes = [...(session.baselAndOecdCodes ?? [])]
  if (!Number.isNaN(codeIndex) && codeIndex >= 0 && codeIndex < codes.length) {
    codes.splice(codeIndex, 1)
    setAddOrsSession(request, { baselAndOecdCodes: codes })
  }
  return h.redirect(cyaUrl(applicationId))
}

async function deleteSiteBesFile({
  request,
  h,
  organisationId,
  applicationId,
  siteId,
  fileId,
  renderError
}) {
  try {
    await accreditationApiService.deleteBesEvidenceFile(
      organisationId,
      applicationId,
      siteId,
      fileId
    )
  } catch (err) {
    logStructuredError(
      request.server.logger,
      err,
      { fileId, applicationId },
      `Error deleting BES evidence file ${fileId} for application ${applicationId}`
    )
    if (err.status === statusCodes.conflict) {
      return h.redirect(selectOrsUrl(applicationId))
    }
    return renderError(
      'pages.cyaEvidenceForSite.validation.deleteError',
      statusCodes.internalServerError
    )
  }
  return h.redirect(cyaUrl(applicationId))
}

// Removes one of the saved site's BES files while answering a query. The
// wizard answers stay in the session, neither saved nor cleared.
async function handleDeleteBesFile({
  request,
  h,
  organisationId,
  applicationId,
  session,
  action
}) {
  const { t } = getLocaleAndTranslator(request)
  const materialType = request.yar.get(ACCREDITATION_SESSION_KEYS.materialType)
  const fileId = action.slice(DELETE_BES_FILE_ACTION_PREFIX.length)
  const { application, site } = await loadSavedSite(
    request,
    organisationId,
    applicationId,
    session
  )

  const renderError = async (errorKey, statusCode) =>
    renderPage(
      h,
      buildViewData(t, applicationId, session, t(errorKey), {
        materialType,
        ...(await loadSavedSiteViewData(
          request,
          t,
          organisationId,
          applicationId,
          session
        ))
      })
    ).code(statusCode)

  if (!application) {
    return renderError(
      'pages.cyaEvidenceForSite.validation.deleteError',
      statusCodes.internalServerError
    )
  }
  if (
    application.applicationStatus !== 'Queried' ||
    !site ||
    hasPendingSiteChange(site, session)
  ) {
    return h.redirect(cyaUrl(applicationId))
  }

  const guardRedirect = guardSectionWrite({
    h,
    application,
    sectionStatus: accessSectionStatus(application, 'besEvidence'),
    applicationId,
    ownPageUrl: cyaUrl(applicationId)
  })
  if (guardRedirect) {
    return guardRedirect
  }

  const uploads = site.besEvidence?.besEvidenceUploads ?? []
  if (!uploads.some((u) => u.fileId === fileId) || uploads.length <= 1) {
    return renderError(
      'pages.cyaEvidenceForSite.validation.cannotDeleteLastFile',
      statusCodes.badRequest
    )
  }

  return deleteSiteBesFile({
    request,
    h,
    organisationId,
    applicationId,
    siteId: site.siteId,
    fileId,
    renderError
  })
}

// The page each "remove" button leads to, or null for any other action.
function handleRemoveAction(args) {
  const { request, h, session, action, applicationId } = args
  if (action.startsWith(DELETE_BASEL_CODE_ACTION_PREFIX)) {
    return handleDeleteBaselCode(request, h, session, action, applicationId)
  }
  if (action.startsWith(DELETE_BES_FILE_ACTION_PREFIX)) {
    return handleDeleteBesFile(args)
  }
  return null
}

export const addOrsCyaGetController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const { applicationId } = request.params
    const organisationId = request.yar.get(
      ACCREDITATION_SESSION_KEYS.organisationId
    )

    const guardRedirect = await guardOverseasSiteWizardEntry({
      h,
      organisationId,
      applicationId,
      fallbackUrl: selectOrsUrl(applicationId)
    })
    if (guardRedirect) {
      return guardRedirect
    }

    // Back on this page, so the evidence pages no longer need to return here.
    clearReturnToSiteCya(request)

    const session = getAddOrsSession(request)
    return renderPage(
      h,
      buildViewData(t, applicationId, session, null, {
        materialType: request.yar.get(ACCREDITATION_SESSION_KEYS.materialType),
        ...(await loadSavedSiteViewData(
          request,
          t,
          organisationId,
          applicationId,
          session
        ))
      })
    )
  }
}

// editingSiteId and promotingSiteId are never both set -- resetAddOrsSession clears the wizard
// session before either entry point seeds its own key -- so these are mutually exclusive. Each
// mode's API method and success-flash key are resolved once here, rather than re-derived
// separately for the API call, the error log label, and the flash key.
const SITE_SAVE_MODES = {
  editing: {
    apiMethod: 'updateOverseasSite',
    successFlash: ORS_EDIT_SUCCESS_FLASH
  },
  promoting: {
    apiMethod: 'promoteOverseasSite',
    successFlash: ORS_PROMOTE_SUCCESS_FLASH
  },
  creating: {
    apiMethod: 'createOverseasSite',
    successFlash: ORS_SUCCESS_FLASH
  }
}

function resolveSiteSaveMode(session) {
  if (session.editingSiteId != null) {
    return 'editing'
  }
  if (session.promotingSiteId != null) {
    return 'promoting'
  }
  return 'creating'
}

async function saveSite(mode, session, organisationId, applicationId) {
  const payload = buildSitePayload(session)
  if (mode === 'editing') {
    return accreditationApiService.updateOverseasSite(
      organisationId,
      applicationId,
      session.editingSiteId,
      payload
    )
  }
  if (mode === 'promoting') {
    return accreditationApiService.promoteOverseasSite(
      organisationId,
      applicationId,
      session.promotingSiteId,
      payload
    )
  }
  // RA-482: orsId is generated server-side now -- savedSite (read from the response below)
  // carries the id the server assigned, so there is nothing to compute here.
  return accreditationApiService.createOverseasSite(
    organisationId,
    applicationId,
    payload
  )
}

// Shows the page again with what is missing named, in place of saving the site.
async function renderIncompleteSite({
  request,
  h,
  t,
  organisationId,
  applicationId,
  session,
  materialType,
  issues
}) {
  logUnsavedSite({
    request,
    organisationId,
    applicationId,
    siteId: session.editingSiteId ?? session.promotingSiteId,
    answers: session,
    materialType
  })
  return renderPage(
    h,
    buildViewData(t, applicationId, session, null, {
      materialType,
      issues,
      ...(await loadSavedSiteViewData(
        request,
        t,
        organisationId,
        applicationId,
        session
      ))
    })
  ).code(statusCodes.badRequest)
}

function handleSiteSaveError({
  request,
  h,
  t,
  err,
  mode,
  session,
  applicationId
}) {
  logStructuredError(
    request.server.logger,
    err,
    { apiMethod: SITE_SAVE_MODES[mode].apiMethod },
    `CYA site save error (${SITE_SAVE_MODES[mode].apiMethod}) for application ${applicationId}${describeSiteSaveValidationError(err, buildSitePayload(session))}`
  )
  // RA-481: a 409 means the application locked between the guard check
  // above and this write landing — send the operator back to the
  // section's own (now read-only) list page rather than a raw error.
  if (err.status === statusCodes.conflict) {
    return h.redirect(selectOrsUrl(applicationId))
  }
  return renderPage(
    h,
    buildViewData(t, applicationId, session, t('common.errorSummaryTitle'))
  ).code(500)
}

export const addOrsCyaPostController = {
  async handler(request, h) {
    const { applicationId } = request.params
    const organisationId = request.yar.get(
      ACCREDITATION_SESSION_KEYS.organisationId
    )

    const guardRedirect = await guardOverseasSiteWizardEntry({
      h,
      organisationId,
      applicationId,
      fallbackUrl: selectOrsUrl(applicationId)
    })
    if (guardRedirect) {
      return guardRedirect
    }

    const session = getAddOrsSession(request)
    const action = request.payload?.action ?? ''

    const removal = handleRemoveAction({
      request,
      h,
      organisationId,
      applicationId,
      session,
      action
    })
    if (removal) {
      return removal
    }

    const { t } = getLocaleAndTranslator(request)

    const materialType = request.yar.get(
      ACCREDITATION_SESSION_KEYS.materialType
    )

    // The site must be complete before it is saved, wherever its answers
    // came from (the operator, or Re/Ex via the site list).
    const issues = findIncompleteAnswers(t, session, materialType)
    if (issues.length > 0) {
      return renderIncompleteSite({
        request,
        h,
        t,
        organisationId,
        applicationId,
        session,
        materialType,
        issues
      })
    }

    const mode = resolveSiteSaveMode(session)

    let savedSite
    try {
      savedSite = await saveSite(mode, session, organisationId, applicationId)
    } catch (err) {
      return handleSiteSaveError({
        request,
        h,
        t,
        err,
        mode,
        session,
        applicationId
      })
    }

    clearAddOrsSession(request)

    if (action === ADD_INTERIM_SITE_ACTION) {
      resetAddInterimSiteSession(request)
      setAddInterimSiteSession(request, { linkedSiteId: savedSite?.siteId })
      return h.redirect(addInterimSiteCountryUrl(applicationId))
    }

    request.yar.flash(SITE_SAVE_MODES[mode].successFlash, true)
    return h.redirect(selectOrsUrl(applicationId))
  }
}
