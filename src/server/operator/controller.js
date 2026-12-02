import { config } from '../../config/config.js'
import { getLocaleAndTranslator } from '../common/helpers/get-locale-translator.js'
import {
  APPLIED_NEXT_YEAR_ORG,
  IN_YEAR_CHANGE_ORG,
  LAPSED_ACCREDITATION_ORG,
  MANAGE_EXPORTER_ORG,
  MANAGE_EXPORTER_ORG_REPROCESSOR,
  NO_CHANGE_REQUESTS_ORG,
  NO_OVERSEAS_SITES_ORG,
  PAYMENT_SCENARIO_ORGS,
  REAPPLY_CURRENT_YEAR_ORG,
  REFUSED_NEXT_YEAR_ORG,
  REGISTRATION_ONLY_ORG,
  exporterRegistrationNumber,
  reprocessorRegistrationNumber
} from '../common/constants/test-orgs.js'
import { currentYear } from '../common/helpers/currentYear.js'
import { manageUrl } from '../manage/helpers/manage-urls.js'

function manageLink(
  { orgId, orgName, material },
  registrationNumber = exporterRegistrationNumber(currentYear(), orgId),
  urlMaterial = null
) {
  const materialType = material.charAt(0).toUpperCase() + material.slice(1)
  return {
    href: manageUrl({
      organisationId: orgId,
      registrationNumber,
      materialType: urlMaterial ?? materialType
    }),
    organisationName: orgName,
    materialType
  }
}

function manageLinks() {
  return {
    // RA-697: the stub API and the backend's dev seed both have it. RA-739:
    // linked as Re/Ex links it, with its organisation read model's material.
    reprocessor: manageLink(
      MANAGE_EXPORTER_ORG_REPROCESSOR,
      reprocessorRegistrationNumber(currentYear()),
      'glass_re_melt'
    ),
    exporter: manageLink(MANAGE_EXPORTER_ORG),
    // RA-492: the in-year add-ORS journey's own exporter.
    inYearChange: manageLink(IN_YEAR_CHANGE_ORG),
    noChangeRequests: manageLink(NO_CHANGE_REQUESTS_ORG),
    // RA-697: registered, never accredited.
    registrationOnly: manageLink(REGISTRATION_ONLY_ORG),
    // RA-697: registered, never accredited, with no registered ORSs.
    noOverseasSites: manageLink(NO_OVERSEAS_SITES_ORG),
    // RA-765: one for each case of the apply banner.
    reapplyCurrentYear: manageLink(REAPPLY_CURRENT_YEAR_ORG),
    appliedNextYear: manageLink(APPLIED_NEXT_YEAR_ORG),
    refusedNextYear: manageLink(REFUSED_NEXT_YEAR_ORG),
    lapsedAccreditation: manageLink(LAPSED_ACCREDITATION_ORG)
  }
}

// RA-600: the GOV.UK Pay manual test orgs, seeded and cleared by the mono
// repo's scripts/payment-test-data.sh.
function paymentScenarioLinks() {
  return PAYMENT_SCENARIO_ORGS.map((org) => ({
    ...manageLink(
      org,
      exporterRegistrationNumber(currentYear(), org.orgId, org.agency)
    ),
    orgId: org.orgId,
    scenario: org.scenario
  }))
}

export const operatorController = {
  handler(request, h) {
    const { t } = getLocaleAndTranslator(request)
    const notification = request.yar.flash('notification')[0] ?? null
    const inYearChangesEnabled = config.get('featureFlags.inYearChangesEnabled')
    return h.view('operator/index', {
      pageTitle: t('pages.operator.title'),
      heading: t('pages.operator.heading'),
      notification,
      inYearChangesEnabled,
      manageLinks: inYearChangesEnabled ? manageLinks() : null,
      paymentScenarios: inYearChangesEnabled ? paymentScenarioLinks() : null
    })
  }
}
