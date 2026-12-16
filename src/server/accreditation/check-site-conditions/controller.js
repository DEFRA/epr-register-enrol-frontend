import { getLocaleAndTranslator } from '../../common/helpers/get-locale-translator.js'
import { ACCREDITATION_SESSION_KEYS } from '../../common/constants/accreditationSessionKeys.js'
import { queryTaskListUrl } from '../../common/helpers/accreditationUrls.js'
import {
  resolveQueriedSectionAccess,
  accessSectionStatus
} from '../../common/helpers/queriedSectionAccess.js'
import { fetchApplicationOrRenderError } from '../../common/helpers/fetchApplicationOrRenderError.js'

function taskListUrl(applicationId) {
  return `/accreditation/task-list/${applicationId}`
}

function renderPage(h, viewData) {
  return h.view('accreditation/check-site-conditions/index', viewData)
}

function buildViewData(
  t,
  applicationId,
  siteId,
  siteName,
  error,
  readOnly = false,
  isQueriedApplication = false
) {
  return {
    pageTitle: t('pages.checkSiteConditions.title'),
    heading: `${t('pages.checkSiteConditions.heading')}`,
    siteName,
    backLink: `/accreditation/cya-evidence-for-overseas-site/${applicationId}/${siteId}`,
    error,
    readOnly,
    isQueriedApplication
  }
}

export const checkSiteConditionsGetController = {
  async handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const organisationId = request.yar.get(
      ACCREDITATION_SESSION_KEYS.organisationId
    )
    const { applicationId, siteId } = request.params
    const siteIdInt = parseInt(siteId, 10)

    const { application, errorResponse } = await fetchApplicationOrRenderError({
      request,
      organisationId,
      applicationId,
      renderErrorResponse: () =>
        renderPage(
          h,
          buildViewData(
            t,
            applicationId,
            siteId,
            '',
            t('pages.checkSiteConditions.loadError')
          )
        ).code(500)
    })
    if (errorResponse) {
      return errorResponse
    }

    const { blocked, readOnly } = resolveQueriedSectionAccess(
      application,
      accessSectionStatus(application, 'besEvidence')
    )
    if (blocked) {
      return h.redirect(queryTaskListUrl(applicationId))
    }

    const site = application.overseasSites?.sites?.find(
      (s) => s.siteId === siteIdInt
    )
    const siteName = site?.siteName ?? ''

    return renderPage(
      h,
      buildViewData(
        t,
        applicationId,
        siteId,
        siteName,
        null,
        readOnly,
        application.applicationStatus === 'Queried'
      )
    )
  }
}

export const checkSiteConditionsPostController = {
  async handler(request, h) {
    const { applicationId } = request.params
    return h.redirect(taskListUrl(applicationId))
  }
}
