import Joi from 'joi'

import { manageRouteOptions } from '../../manage/helpers/manage-page.js'
import { MAX_FILE_BYTES } from '../upload-bes-evidence/controller.js'
import { PAYMENT_RETURN_TOKEN } from './urls.js'
import {
  addSiteToRequestController,
  addToAccreditationGetController,
  addToAccreditationPostController,
  applicationRedirectController,
  bankTransferRedirectController,
  cancelAddToAccreditationController,
  removeBesEvidenceFileController,
  declarationRedirectController,
  paymentReturnRedirectController,
  paymentSummaryRedirectController,
  payRedirectController,
  requestsRedirectController,
  submittedRedirectController
} from './controller.js'
import {
  besEvidenceStatusPre,
  besEvidenceGetController,
  besEvidencePostController,
  besEvidenceStatusController,
  baselCodesGetController,
  baselCodesPostController,
  conditionsOfExportGetController,
  conditionsOfExportPostController,
  locationGetController,
  locationPostController,
  recyclingOperationGetController,
  recyclingOperationPostController,
  rejectedLoadsGetController,
  rejectedLoadsPostController
} from './steps-controller.js'
import {
  cancelUpdateController,
  continueController as continueUpdateController,
  detailsGetController,
  stepGetController,
  stepPostController
} from './update/controller.js'
import { updateInterimSitePage } from './update/interim-controller.js'
import { addInterimSitePage } from './add-interim-controller.js'
import {
  besEvidenceFileDeleteController as updateBesFileDeleteController,
  besEvidenceGetController as updateBesGetController,
  besEvidencePostController as updateBesPostController,
  besEvidenceStatusController as updateBesStatusController,
  besEvidenceStatusPre as updateBesStatusPre
} from './update/bes-controller.js'
import { answerStepControllers } from './update/answers-controller.js'
import { STEP_NAMES, UPDATED_KEYS } from './update/steps.js'
import {
  withdrawGetController,
  withdrawPostController
} from './withdraw-controller.js'

const BASE = '/accreditation/manage-overseas-sites/{applicationId}'
const SITE = `${BASE}/add/{siteId}`
const UPDATE = `${BASE}/update/{siteId}`
const WITHDRAW = `${BASE}/withdraw/{siteId}`

const MULTIPART_OVERHEAD_BYTES = 1024 * 1024

// A malformed id in the URL is a bad request (Hapi's default for invalid
// params). siteId is converted to the integer the backend uses.
const routeOptions = {
  ...manageRouteOptions,
  validate: {
    params: Joi.object({
      language: Joi.string(),
      applicationId: Joi.string().required(),
      siteId: Joi.number().integer().positive(),
      fileId: Joi.string()
    })
  }
}

// RA-492: in-year change pages, so behind RA-425's inYearChangesEnabled flag
// (404 before auth when off) and for operators only, as the /manage pages.
const uploadOptions = {
  ...routeOptions,
  payload: {
    // The file plus the form's other fields, as the upload-bes-evidence route.
    maxBytes: MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES,
    output: 'data',
    parse: true,
    multipart: { output: 'annotated' }
  }
}

const statusOptions = {
  ...routeOptions,
  pre: besEvidenceStatusPre
}

// `updated` names the success banner's translation key, so only known ones pass.
const updateOptions = {
  ...routeOptions,
  validate: {
    ...routeOptions.validate,
    params: routeOptions.validate.params.keys({
      interimSiteId: Joi.number().integer().positive(),
      changeId: Joi.string().guid(),
      step: Joi.string().valid(...STEP_NAMES)
    }),
    query: Joi.object({
      updated: Joi.string().valid(...Object.keys(UPDATED_KEYS))
    }).unknown()
  }
}

// The interim pages' ids, without the update's banner query.
const interimOptions = {
  ...routeOptions,
  validate: {
    ...routeOptions.validate,
    params: routeOptions.validate.params.keys({
      interimSiteId: Joi.number().integer().positive(),
      changeId: Joi.string().guid()
    })
  }
}

const updateUploadOptions = { ...updateOptions, payload: uploadOptions.payload }
const updateStatusOptions = {
  ...updateOptions,
  pre: updateBesStatusPre
}

// The request the declaration just submitted. A value that is not an id is
// refused; an id that matches no submitted request falls back to the newest.
const submittedOptions = {
  ...routeOptions,
  validate: {
    ...routeOptions.validate,
    query: Joi.object({ request: Joi.string().guid() }).unknown()
  }
}

// RA-719: GOV.UK Pay's return to us carries only our own opaque token.
const paymentReturnOptions = {
  ...submittedOptions,
  validate: {
    ...routeOptions.validate,
    params: routeOptions.validate.params.keys({
      token: Joi.string().pattern(PAYMENT_RETURN_TOKEN).required()
    })
  }
}

// RA-492: in-year request to add registered ORSs to a granted accreditation.
function route(method, path, controller, options = routeOptions) {
  return { method, path, options, ...controller }
}

const ROUTES = [
  route('POST', `${BASE}/sites/{siteId}`, addSiteToRequestController),
  route('GET', SITE, addToAccreditationGetController),
  route('POST', SITE, addToAccreditationPostController),
  route('POST', `${SITE}/cancel`, cancelAddToAccreditationController),
  route('GET', `${SITE}/location`, locationGetController),
  route('POST', `${SITE}/location`, locationPostController),
  route('GET', `${SITE}/recycling-operation`, recyclingOperationGetController),
  route(
    'POST',
    `${SITE}/recycling-operation`,
    recyclingOperationPostController
  ),
  route('GET', `${SITE}/basel-codes`, baselCodesGetController),
  route('POST', `${SITE}/basel-codes`, baselCodesPostController),
  route('GET', `${SITE}/rejected-loads`, rejectedLoadsGetController),
  route('POST', `${SITE}/rejected-loads`, rejectedLoadsPostController),
  route('GET', `${SITE}/conditions-of-export`, conditionsOfExportGetController),
  route(
    'POST',
    `${SITE}/conditions-of-export`,
    conditionsOfExportPostController
  ),
  route('GET', `${SITE}/bes-evidence`, besEvidenceGetController),
  route(
    'POST',
    `${SITE}/bes-evidence/{fileId}/delete`,
    removeBesEvidenceFileController
  ),
  route(
    'POST',
    `${SITE}/bes-evidence`,
    besEvidencePostController,
    uploadOptions
  ),
  route(
    'GET',
    `${SITE}/bes-evidence/status`,
    besEvidenceStatusController,
    statusOptions
  ),
  // RA-659: the change application, its declaration and RA-600's
  // payment pages moved to the manage path; the old addresses redirect there.
  route('GET', `${BASE}/requests`, requestsRedirectController),
  route('POST', `${BASE}/requests`, requestsRedirectController),
  route('GET', `${BASE}/declaration`, declarationRedirectController),
  route('POST', `${BASE}/declaration`, declarationRedirectController),
  route(
    'GET',
    `${BASE}/payment`,
    bankTransferRedirectController,
    submittedOptions
  ),
  route('GET', `${BASE}/pay`, payRedirectController, submittedOptions),
  route('POST', `${BASE}/pay`, payRedirectController, submittedOptions),
  route(
    'GET',
    `${BASE}/payment/return/{token}`,
    paymentReturnRedirectController,
    paymentReturnOptions
  ),
  route(
    'GET',
    `${BASE}/submitted`,
    submittedRedirectController,
    submittedOptions
  ),
  // RA-676: withdrawing an approved ORS.
  route('GET', WITHDRAW, withdrawGetController),
  route('POST', WITHDRAW, withdrawPostController),
  route(
    'GET',
    `${BASE}/application`,
    applicationRedirectController,
    submittedOptions
  ),
  route(
    'GET',
    `${BASE}/payment-summary`,
    paymentSummaryRedirectController,
    submittedOptions
  ),
  route('GET', UPDATE, detailsGetController, updateOptions),
  route('GET', `${UPDATE}/continue`, continueUpdateController, updateOptions),
  route('POST', `${UPDATE}/cancel`, cancelUpdateController, updateOptions),
  // RA-935: these literal paths win over the generic steps' {step}.
  ...Object.entries(answerStepControllers).flatMap(([slug, { get, post }]) => [
    route('GET', `${UPDATE}/details/${slug}`, get, updateOptions),
    route('POST', `${UPDATE}/details/${slug}`, post, updateOptions)
  ]),
  route('GET', `${UPDATE}/details/{step}`, stepGetController, updateOptions),
  route('POST', `${UPDATE}/details/{step}`, stepPostController, updateOptions),
  route('GET', `${UPDATE}/bes-evidence`, updateBesGetController, updateOptions),
  route(
    'POST',
    `${UPDATE}/bes-evidence`,
    updateBesPostController,
    updateUploadOptions
  ),
  route(
    'GET',
    `${UPDATE}/bes-evidence/status`,
    updateBesStatusController,
    updateStatusOptions
  ),
  route(
    'POST',
    `${UPDATE}/bes-evidence/{fileId}/delete`,
    updateBesFileDeleteController,
    updateOptions
  ),
  ...updateInterimSitePage.routes(UPDATE, updateOptions),
  ...addInterimSitePage.routes(SITE, interimOptions)
]

export const manageOverseasSites = {
  plugin: {
    name: 'manage-overseas-sites',
    register(server) {
      for (const prefix of ['', '/{language}']) {
        server.route(
          ROUTES.map((definition) => ({
            ...definition,
            path: prefix + definition.path
          }))
        )
      }
    }
  }
}
