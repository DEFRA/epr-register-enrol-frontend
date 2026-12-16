import inert from '@hapi/inert'

import { config } from '../config/config.js'
import { stubCompleteUpload } from './common/stub-api-client.js'
import { statusCodes } from './common/constants/status-codes.js'
import { home } from './home/index.js'
import { contact } from './contact/index.js'
import { cookies } from './cookies/index.js'
import { health } from './health/index.js'
import { authRoutes } from './auth/index.js'
import { operator } from './operator/index.js'
import { operatorAccreditation } from './operator-accreditation/index.js'
import { manage } from './manage/index.js'
import { serveStaticFiles } from './common/helpers/serve-static-files.js'
import { taskList } from './accreditation/task-list/index.js'
import { queryTaskList } from './accreditation/query-task-list/index.js'
import { queryDeclaration } from './accreditation/query-declaration/index.js'
import { withdrawApplication } from './accreditation/withdraw-application/index.js'
import { tonnage } from './accreditation/tonnage/index.js'
import { businessPlan } from './accreditation/business-plan/index.js'
import { businessPlanDetail } from './accreditation/business-plan-detail/index.js'
import { businessPlanCya } from './accreditation/business-plan-cya/index.js'
import { tonnageAuthority } from './accreditation/tonnage-authority/index.js'
import { tonnageCya } from './accreditation/tonnage-cya/index.js'
import { submitDeclaration } from './accreditation/submit-declaration/index.js'
import { submitConfirmation } from './accreditation/submit-confirmation/index.js'
import { samplingPlanUpload } from './accreditation/sampling-plan-upload/index.js'
import { selectOverseasSites } from './accreditation/select-overseas-sites/index.js'
import { confirmOverseasSites } from './accreditation/confirm-overseas-sites/index.js'
import { uploadEvidenceForOverseasSite } from './accreditation/upload-evidence-for-overseas-site/index.js'
import { uploadBesEvidence } from './accreditation/upload-bes-evidence/index.js'
import { uploadMoreEvidence } from './accreditation/upload-more-evidence/index.js'
import { cyaEvidenceForOverseasSite } from './accreditation/cya-evidence-for-overseas-site/index.js'
import { checkSiteConditions } from './accreditation/check-site-conditions/index.js'
import { viewPaymentDetails } from './accreditation/view-payment-details/index.js'
import { manageOverseasSites } from './accreditation/manage-overseas-sites/index.js'
import { addOverseasSiteSiteName } from './accreditation/add-overseas-site/site-name/index.js'
import { addOverseasSiteSiteLocation } from './accreditation/add-overseas-site/site-location/index.js'
import { addOverseasSiteSiteContactDetails } from './accreditation/add-overseas-site/site-contact-details/index.js'
import { addOverseasSiteRecyclingOperationDetails } from './accreditation/add-overseas-site/recycling-operation-details/index.js'
import { addOverseasSiteBaselCode } from './accreditation/add-overseas-site/basel-convention-and-oecd-code/index.js'
import { addOverseasSiteRepatriatedLoads } from './accreditation/add-overseas-site/repatriated-loads/index.js'
import { addOverseasSiteConditionsOfExport } from './accreditation/add-overseas-site/conditions-of-export/index.js'
import { besEvidenceReturnToSiteCya } from './common/helpers/besReturnToSiteCya.js'
import { addOverseasSiteReturnToCya } from './accreditation/add-overseas-site/return-to-cya.js'
import { addOverseasSiteCya } from './accreditation/add-overseas-site/check-your-answers/index.js'
import { addInterimSiteCountry } from './accreditation/add-interim-site/country/index.js'
import { addInterimSiteSiteName } from './accreditation/add-interim-site/site-name/index.js'
import { addInterimSiteSiteLocation } from './accreditation/add-interim-site/site-location/index.js'
import { addInterimSiteSiteContactDetails } from './accreditation/add-interim-site/site-contact-details/index.js'
import { addInterimSiteRecyclingOperationDetails } from './accreditation/add-interim-site/recycling-operation-details/index.js'
import { addInterimSiteCya } from './accreditation/add-interim-site/check-your-answers/index.js'

// Hapi's default payload.maxBytes (1MB) is well under the 20MB MAX_FILE_BYTES enforced by
// sampling-plan-upload/upload-bes-evidence, so any real file over 1MB passed their own
// validation but still 413'd here.
const MAX_STUB_UPLOAD_MB = 20
const MAX_STUB_UPLOAD_BYTES = MAX_STUB_UPLOAD_MB * 1024 * 1024

// Stub CDP upload endpoint, registered only when api.stubEnabled is set.
//
// RA-619: uploads arrive as a multipart form, like they do at cdp-uploader, because a
// filename above U+00FF can't travel in a request header. The 'annotated' output keeps
// each part's filename and headers.
const stubUploadRoute = {
  method: 'POST',
  path: '/api/stub/upload/{fileUploadId}',
  options: {
    auth: false,
    plugins: { crumb: false },
    payload: {
      output: 'data',
      parse: true,
      multipart: { output: 'annotated' },
      maxBytes: MAX_STUB_UPLOAD_BYTES
    }
  },
  handler(request, h) {
    const { fileUploadId } = request.params
    const filePart = request.payload?.file
    if (!filePart?.filename) {
      return h
        .response({ message: 'No file part' })
        .code(statusCodes.badRequest)
    }
    const filename = filePart.filename
    const contentType =
      filePart.headers?.['content-type'] ?? 'application/octet-stream'
    if (!stubCompleteUpload(fileUploadId, { filename, contentType })) {
      return h
        .response({ message: 'Unknown fileUploadId' })
        .code(statusCodes.notFound)
    }
    return h.response({}).code(statusCodes.ok)
  }
}

export const router = {
  plugin: {
    name: 'router',
    async register(server) {
      await server.register([inert])

      // Health-check route. Used by platform to check if service is running, do not remove!
      await server.register([health])

      // Auth routes (login, callback, logout, stub chooser)
      await server.register([authRoutes])

      if (config.get('api.stubEnabled')) {
        server.route(stubUploadRoute)
      }

      // Application specific routes, add your own routes here
      await server.register([
        home,
        contact,
        cookies,
        operator,
        operatorAccreditation,
        manage,
        taskList,
        queryTaskList,
        queryDeclaration,
        withdrawApplication,
        tonnage,
        businessPlan,
        businessPlanDetail,
        businessPlanCya,
        tonnageAuthority,
        tonnageCya,
        submitDeclaration,
        submitConfirmation,
        samplingPlanUpload,
        selectOverseasSites,
        confirmOverseasSites,
        uploadEvidenceForOverseasSite,
        uploadBesEvidence,
        uploadMoreEvidence,
        cyaEvidenceForOverseasSite,
        checkSiteConditions,
        viewPaymentDetails,
        manageOverseasSites,
        addOverseasSiteSiteName,
        addOverseasSiteSiteLocation,
        addOverseasSiteSiteContactDetails,
        addOverseasSiteRecyclingOperationDetails,
        addOverseasSiteBaselCode,
        addOverseasSiteRepatriatedLoads,
        addOverseasSiteConditionsOfExport,
        addOverseasSiteReturnToCya,
        besEvidenceReturnToSiteCya,
        addOverseasSiteCya,
        addInterimSiteCountry,
        addInterimSiteSiteName,
        addInterimSiteSiteLocation,
        addInterimSiteSiteContactDetails,
        addInterimSiteRecyclingOperationDetails,
        addInterimSiteCya
      ])

      // Static assets
      await server.register([serveStaticFiles])
    }
  }
}
