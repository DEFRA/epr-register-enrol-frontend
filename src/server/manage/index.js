import Joi from 'joi'

import { manageRouteOptions } from './helpers/manage-page.js'
import { PAYMENT_RETURN_TOKEN } from './helpers/manage-urls.js'
import { manageRegistrationAccreditationController } from './registration-accreditation/controller.js'
import { manageOverseasSitesController } from './overseas-sites/controller.js'
import { manageChangeRequestsController } from './change-requests/controller.js'
import { manageChangeRequestDetailController } from './change-requests/detail-controller.js'
import { MAX_FILE_BYTES } from '../accreditation/upload-bes-evidence/controller.js'
import { provideUploadStatusFromSession } from '../common/helpers/upload/provide-upload-status.js'
import {
  RESPOND_BES_UPLOAD_SESSION_KEY,
  besDeleteController,
  besGetController,
  besPostController,
  besStatusController,
  besUploadUrl,
  requireUploadForItem
} from './change-requests/respond/bes.js'
import {
  declarationGetController,
  declarationPostController
} from './change-requests/respond/declaration.js'
import { interimSiteController } from './change-requests/respond/interim-site.js'
import { queriedInterimSitesPage } from './change-requests/respond/interim-sites.js'
import {
  changeApplicationGetController,
  changeApplicationPostController,
  declarationGetController as changeApplicationDeclarationGetController,
  declarationPostController as changeApplicationDeclarationPostController,
  paymentGetController as changeApplicationPaymentController,
  submittedGetController as changeApplicationSubmittedController
} from './change-application/controller.js'
import {
  interimStepControllers,
  orsStepControllers
} from './change-requests/respond/steps.js'
import { answerStepControllers } from './change-requests/respond/answers.js'
import {
  checkYourAnswersController as newSiteCheckYourAnswersController,
  newSiteStepControllers,
  removeController as newSiteRemoveController
} from './new-overseas-site/controller.js'
import {
  besEvidenceFileDeleteController as newSiteBesDeleteController,
  besEvidenceGetController as newSiteBesGetController,
  besEvidencePostController as newSiteBesPostController,
  besEvidenceStatusController as newSiteBesStatusController,
  besEvidenceStatusPre as newSiteBesStatusPre
} from './new-overseas-site/bes.js'
import { newSiteInterimPage } from './new-overseas-site/interim.js'
import {
  checkYourAnswersController as updateOrsCheckYourAnswersController,
  detailsController as updateOrsDetailsController,
  detailsPostController as updateOrsDetailsPostController,
  removeController as updateOrsRemoveController,
  updateStepControllers
} from './update-registered-ors/controller.js'
import {
  bandGetController as upgradeTonnageBandGetController,
  bandPostController as upgradeTonnageBandPostController,
  cancelController as upgradeTonnageCancelController,
  declarationGetController as upgradeTonnageDeclarationGetController,
  declarationPostController as upgradeTonnageDeclarationPostController,
  entryController as upgradeTonnageEntryController,
  reviewGetController as upgradeTonnageReviewGetController,
  reviewPostController as upgradeTonnageReviewPostController,
  topBandController as upgradeTonnageTopBandController
} from './upgrade-tonnage/controller.js'
import {
  payGetController,
  payPostController
} from '../accreditation/manage-overseas-sites/pay-controller.js'
import { bankTransferGetController } from '../accreditation/manage-overseas-sites/bank-transfer-controller.js'
import {
  applicationGetController,
  paymentReturnController,
  paymentSummaryGetController
} from '../accreditation/manage-overseas-sites/payment-outcome-controller.js'

// RA-425: Re/Ex's material page links to MANAGE_PATH, the manage registration
// and accreditation page. RA-739: keyed by the registration number, not ReEx's
// registration id, so Re/Ex must link with the number.
const MANAGE_PATH =
  '/manage/{organisationId}/{registrationNumber}/{materialType}'

// RA-697: a malformed itemId is a bad request (Hapi's default for invalid
// params), as on RA-492's routes.
const itemRouteOptions = {
  ...manageRouteOptions,
  validate: {
    params: Joi.object({
      language: Joi.string(),
      organisationId: Joi.string().required(),
      registrationNumber: Joi.string().required(),
      materialType: Joi.string().required(),
      itemId: Joi.string().guid().required(),
      // An existing interim site's id, or an added one's change id.
      interimSiteId: Joi.alternatives(
        Joi.number().integer().positive(),
        Joi.string().guid()
      ),
      fileId: Joi.string()
    })
  }
}

const interimRouteOptions = {
  ...itemRouteOptions,
  validate: {
    ...itemRouteOptions.validate,
    params: itemRouteOptions.validate.params.keys({
      changeId: Joi.string().guid()
    })
  }
}

const MULTIPART_OVERHEAD_BYTES = 1024 * 1024

// RA-698: the file plus the form's other fields, as the BES upload routes.
const uploadOptions = {
  ...itemRouteOptions,
  payload: {
    maxBytes: MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES,
    output: 'data',
    parse: true,
    multipart: { output: 'annotated' }
  }
}

const statusOptions = {
  ...itemRouteOptions,
  pre: [
    requireUploadForItem,
    provideUploadStatusFromSession(RESPOND_BES_UPLOAD_SESSION_KEY, besUploadUrl)
  ]
}

// The request the declaration just submitted. A value that is not an id is
// refused; an id that matches no submitted request falls back to the newest.
const submittedOptions = {
  ...manageRouteOptions,
  validate: {
    query: Joi.object({ request: Joi.string().guid() }).unknown()
  }
}

// RA-659: a submitted change application and RA-600's payment pages
// for it, keyed by its change request. A malformed request id or GOV.UK Pay
// return token is a bad request.
const submittedApplicationOptions = {
  ...manageRouteOptions,
  validate: {
    params: Joi.object({
      language: Joi.string(),
      organisationId: Joi.string().required(),
      registrationNumber: Joi.string().required(),
      materialType: Joi.string().required(),
      requestId: Joi.string().guid().required(),
      token: Joi.string().pattern(PAYMENT_RETURN_TOKEN)
    })
  }
}

const ITEM = `${MANAGE_PATH}/change-requests/{itemId}`
const CHANGE_APPLICATION = `${MANAGE_PATH}/change-application`
const INTERIM = `${ITEM}/interim-sites/{interimSiteId}`
// RA-659: a new ORS, started with its name and then keyed by its item.
const NEW_SITE = `${MANAGE_PATH}/new-overseas-site`
const NEW_SITE_ITEM = `${NEW_SITE}/{itemId}`
// RA-683: a registered ORS's details changed, keyed by its ORS id.
const UPDATE_ORS = `${MANAGE_PATH}/update-registered-ors/{orsId}`
const SUBMITTED_APPLICATION = `${MANAGE_PATH}/change-applications/{requestId}`
// RA-497: a tonnage band upgrade of the accreditation.
const UPGRADE_TONNAGE = `${MANAGE_PATH}/upgrade-tonnage`

// RA-698: the operator's response to a queried item: one page per field the
// query leaves open, then the declaration.
const respond = (method, path, controller, options = itemRouteOptions) => ({
  method,
  path,
  controller,
  options
})
const stepRoutes = (path, { get, post }) => [
  respond('GET', path, get),
  respond('POST', path, post)
]

const newSiteRoutes = [
  respond(
    'GET',
    NEW_SITE,
    newSiteStepControllers['site-name'].get,
    manageRouteOptions
  ),
  respond(
    'POST',
    NEW_SITE,
    newSiteStepControllers['site-name'].post,
    manageRouteOptions
  ),
  ...Object.entries(newSiteStepControllers).flatMap(([step, controllers]) =>
    stepRoutes(`${NEW_SITE_ITEM}/${step}`, controllers)
  ),
  respond(
    'GET',
    `${NEW_SITE_ITEM}/check-your-answers`,
    newSiteCheckYourAnswersController
  ),
  respond('POST', `${NEW_SITE_ITEM}/remove`, newSiteRemoveController),
  respond('GET', `${NEW_SITE_ITEM}/bes-evidence`, newSiteBesGetController),
  respond(
    'POST',
    `${NEW_SITE_ITEM}/bes-evidence`,
    newSiteBesPostController,
    uploadOptions
  ),
  respond(
    'GET',
    `${NEW_SITE_ITEM}/bes-evidence/status`,
    newSiteBesStatusController,
    { ...itemRouteOptions, pre: newSiteBesStatusPre }
  ),
  respond(
    'POST',
    `${NEW_SITE_ITEM}/bes-evidence/{fileId}/delete`,
    newSiteBesDeleteController
  ),
  ...newSiteInterimPage
    .routes(NEW_SITE_ITEM, interimRouteOptions)
    .map(({ method, path, handler, options }) => ({
      method,
      path,
      controller: { handler },
      options
    }))
]

const updateOrsRoutes = [
  respond('GET', UPDATE_ORS, updateOrsDetailsController, manageRouteOptions),
  respond(
    'POST',
    UPDATE_ORS,
    updateOrsDetailsPostController,
    manageRouteOptions
  ),
  ...Object.entries(updateStepControllers).flatMap(([step, controllers]) =>
    stepRoutes(`${UPDATE_ORS}/${step}`, controllers).map((route) => ({
      ...route,
      options: manageRouteOptions
    }))
  ),
  respond(
    'GET',
    `${UPDATE_ORS}/check-your-answers`,
    updateOrsCheckYourAnswersController,
    manageRouteOptions
  ),
  respond(
    'POST',
    `${UPDATE_ORS}/remove`,
    updateOrsRemoveController,
    manageRouteOptions
  )
]

const ROUTES = [
  {
    path: MANAGE_PATH,
    controller: manageRegistrationAccreditationController
  },
  {
    path: `${MANAGE_PATH}/overseas-sites`,
    controller: manageOverseasSitesController
  },
  // RA-697: open to reprocessors too, whose changes are tonnage band upgrades.
  {
    path: `${MANAGE_PATH}/change-requests`,
    controller: manageChangeRequestsController
  },
  {
    path: ITEM,
    controller: manageChangeRequestDetailController,
    options: itemRouteOptions
  },
  ...stepRoutes(`${ITEM}/site-name`, orsStepControllers['site-name']),
  ...stepRoutes(`${ITEM}/location`, orsStepControllers.location),
  ...stepRoutes(
    `${ITEM}/contact-details`,
    orsStepControllers['contact-details']
  ),
  ...stepRoutes(`${ITEM}/rejected-loads`, orsStepControllers['rejected-loads']),
  // RA-935: an approved ORS's missing answers.
  ...Object.entries(answerStepControllers).flatMap(([slug, controllers]) =>
    stepRoutes(`${ITEM}/${slug}`, controllers)
  ),
  respond('GET', `${ITEM}/bes-evidence`, besGetController),
  respond('POST', `${ITEM}/bes-evidence`, besPostController, uploadOptions),
  respond(
    'GET',
    `${ITEM}/bes-evidence/status`,
    besStatusController,
    statusOptions
  ),
  respond('POST', `${ITEM}/bes-evidence/{fileId}/delete`, besDeleteController),
  respond('GET', INTERIM, interimSiteController),
  ...stepRoutes(`${INTERIM}/site-name`, interimStepControllers['site-name']),
  ...stepRoutes(`${INTERIM}/location`, interimStepControllers.location),
  ...stepRoutes(
    `${INTERIM}/contact-details`,
    interimStepControllers['contact-details']
  ),
  // AC02B: interim sites added, changed and removed in the response.
  ...queriedInterimSitesPage
    .routes(`${ITEM}/response`, interimRouteOptions)
    .map(({ method, path, handler, options }) => ({
      method,
      path,
      controller: { handler },
      options
    })),
  respond('GET', `${ITEM}/declaration`, declarationGetController),
  respond('POST', `${ITEM}/declaration`, declarationPostController),
  ...newSiteRoutes,
  ...updateOrsRoutes,
  { path: UPGRADE_TONNAGE, controller: upgradeTonnageEntryController },
  {
    path: `${UPGRADE_TONNAGE}/review`,
    controller: upgradeTonnageReviewGetController
  },
  {
    method: 'POST',
    path: `${UPGRADE_TONNAGE}/review`,
    controller: upgradeTonnageReviewPostController
  },
  {
    path: `${UPGRADE_TONNAGE}/declaration`,
    controller: upgradeTonnageDeclarationGetController
  },
  {
    method: 'POST',
    path: `${UPGRADE_TONNAGE}/declaration`,
    controller: upgradeTonnageDeclarationPostController
  },
  {
    method: 'POST',
    path: `${UPGRADE_TONNAGE}/cancel`,
    controller: upgradeTonnageCancelController
  },
  {
    path: `${UPGRADE_TONNAGE}/top-band`,
    controller: upgradeTonnageTopBandController
  },
  {
    path: `${UPGRADE_TONNAGE}/band`,
    controller: upgradeTonnageBandGetController
  },
  {
    method: 'POST',
    path: `${UPGRADE_TONNAGE}/band`,
    controller: upgradeTonnageBandPostController
  },
  {
    path: CHANGE_APPLICATION,
    controller: changeApplicationGetController
  },
  {
    method: 'POST',
    path: CHANGE_APPLICATION,
    controller: changeApplicationPostController
  },
  {
    path: `${CHANGE_APPLICATION}/declaration`,
    controller: changeApplicationDeclarationGetController
  },
  {
    method: 'POST',
    path: `${CHANGE_APPLICATION}/declaration`,
    controller: changeApplicationDeclarationPostController
  },
  {
    path: `${CHANGE_APPLICATION}/payment`,
    controller: changeApplicationPaymentController,
    options: submittedOptions
  },
  {
    path: `${CHANGE_APPLICATION}/submitted`,
    controller: changeApplicationSubmittedController,
    options: submittedOptions
  },
  ...[
    { method: 'GET', suffix: '', controller: applicationGetController },
    { method: 'GET', suffix: '/pay', controller: payGetController },
    { method: 'POST', suffix: '/pay', controller: payPostController },
    {
      method: 'GET',
      suffix: '/bank-transfer',
      controller: bankTransferGetController
    },
    {
      method: 'GET',
      suffix: '/payment/return/{token}',
      controller: paymentReturnController
    },
    {
      method: 'GET',
      suffix: '/payment-summary',
      controller: paymentSummaryGetController
    }
  ].map(({ method, suffix, controller }) =>
    respond(
      method,
      SUBMITTED_APPLICATION + suffix,
      controller,
      submittedApplicationOptions
    )
  )
]

export const manage = {
  plugin: {
    name: 'manage',
    register(server) {
      server.route(
        ROUTES.flatMap(
          ({
            method = 'GET',
            path,
            controller,
            options = manageRouteOptions
          }) =>
            [path, `/{language}${path}`].map((routePath) => ({
              method,
              path: routePath,
              options,
              ...controller
            }))
        )
      )
    }
  }
}
