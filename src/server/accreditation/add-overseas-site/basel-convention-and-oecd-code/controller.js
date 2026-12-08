import { getLocaleAndTranslator } from '../../../common/helpers/get-locale-translator.js'
import { ACCREDITATION_SESSION_KEYS } from '../../../common/constants/accreditationSessionKeys.js'
import { guardOverseasSiteWizardEntry } from '../../../common/helpers/overseasSiteWizardGuard.js'
import {
  getAddOrsSession,
  setAddOrsSession
} from '../../../common/helpers/addOverseasSiteSession.js'
import { BASEL_OECD_CODES } from '../../../common/data/baselOecdCodes.js'
import { validateBaselCodes } from '../../../common/helpers/overseasSiteAnswerValidation.js'

const MAX_CODES = 3
const GUIDANCE_LINK_URL =
  'https://www.gov.uk/government/publications/waste-shipments-regulation-wsr-consolidated-waste-list'

function selectOrsUrl(applicationId) {
  return `/accreditation/select-overseas-sites/${applicationId}`
}

function recyclingOperationUrl(applicationId) {
  return `/accreditation/add-overseas-site/${applicationId}/recycling-operation-details`
}

function repatriatedLoadsUrl(applicationId) {
  return `/accreditation/add-overseas-site/${applicationId}/repatriated-loads`
}

function renderPage(h, viewData) {
  return h.view(
    'accreditation/add-overseas-site/basel-convention-and-oecd-code/index',
    viewData
  )
}

export function buildViewData(t, applicationId, values, errors) {
  const codes = values.map((value, index) => ({
    index,
    value,
    error: errors[index]
  }))

  return {
    pageTitle: t('pages.addOverseasSite.baselAndOecdCodes.title'),
    heading: t('pages.addOverseasSite.baselAndOecdCodes.heading'),
    codeLabel: t('pages.addOverseasSite.baselAndOecdCodes.codeLabel'),
    hint: t('pages.addOverseasSite.baselAndOecdCodes.hint'),
    chooseOption: t('pages.addOverseasSite.baselAndOecdCodes.chooseOption'),
    noMatchesFound: t('pages.addOverseasSite.baselAndOecdCodes.noMatchesFound'),
    errorSummaryTitle: t('common.errorSummaryTitle'),
    guidanceLinkUrl: GUIDANCE_LINK_URL,
    guidanceLinkText: t(
      'pages.addOverseasSite.baselAndOecdCodes.guidanceLinkText'
    ),
    addCodeButtonLabel: t(
      'pages.addOverseasSite.baselAndOecdCodes.addCodeButton'
    ),
    removeCodeButtonLabel: t(
      'pages.addOverseasSite.baselAndOecdCodes.removeCodeButton'
    ),
    continueButton: t('pages.addOverseasSite.siteName.continueButton'),
    cancelLink: t('pages.addOverseasSite.siteName.cancelLink'),
    backLink: recyclingOperationUrl(applicationId),
    cancelUrl: selectOrsUrl(applicationId),
    baselOecdCodes: BASEL_OECD_CODES,
    codes,
    visibleCount: values.length,
    canAddMore: values.length < MAX_CODES,
    canRemove: values.length > 1,
    errors
  }
}

function fieldsFromPayload(payload, visibleCount) {
  return Array.from({ length: visibleCount }, (_, i) =>
    (payload?.[`code-${i}`] ?? '').trim().toUpperCase()
  )
}

/**
 * The page's posted codes and what its button asks for. "Add another code"
 * and "Remove" only change the fields shown (`edited`, with the fields to
 * show again); Continue (`edited` false) submits `values`. Shared with
 * the in-year add-to-accreditation Basel codes step.
 */
export function readBaselCodesForm(payload) {
  const action = payload?.action ?? 'continue'
  const rawVisibleCount = Number.parseInt(payload?.visibleCount, 10)
  const visibleCount = Math.min(
    Math.max(Number.isNaN(rawVisibleCount) ? 1 : rawVisibleCount, 1),
    MAX_CODES
  )
  const values = fieldsFromPayload(payload, visibleCount)

  if (action === 'addCode') {
    return {
      edited: true,
      values: values.length < MAX_CODES ? [...values, ''] : values
    }
  }
  if (action.startsWith('removeCode-')) {
    const removeIndex = Number.parseInt(action.replace('removeCode-', ''), 10)
    const kept = values.filter((_, i) => i !== removeIndex)
    return { edited: true, values: kept.length > 0 ? kept : [''] }
  }
  return { edited: false, values }
}

export const addOrsBaselCodeGetController = {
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

    const session = getAddOrsSession(request)
    const codes = session.baselAndOecdCodes ?? []
    const values = codes.length > 0 ? codes : ['']
    return renderPage(h, buildViewData(t, applicationId, values, {}))
  }
}

export const addOrsBaselCodePostController = {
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

    const { edited, values } = readBaselCodesForm(request.payload)
    if (edited) {
      return renderPage(h, buildViewData(t, applicationId, values, {}))
    }

    const errors = validateBaselCodes(values, t)

    if (Object.keys(errors).length > 0) {
      return renderPage(
        h,
        buildViewData(t, applicationId, values, errors)
      ).code(400)
    }

    const baselAndOecdCodes = values.filter(Boolean)
    setAddOrsSession(request, { baselAndOecdCodes })
    return h.redirect(repatriatedLoadsUrl(applicationId))
  }
}
