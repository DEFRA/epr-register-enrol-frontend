import { config } from '../../../config/config.js'

// Section-key -> translation-key lookup used to build the regulator-query
// banner's templated summary sentence (e.g. "The regulator has identified an
// issue with your sampling and inspection plan."). Mirrors the structure of
// the task-list label mapping in task-list/controller.js and
// query-task-list/controller.js (one entry per accreditation section, keyed
// the same way as the `sectionStatus` fields on the application record) but
// lives here so it can be shared across every page that renders the banner.
export const REGULATOR_QUERY_SECTION_LABEL_KEYS = {
  prns: 'common.regulatorQuery.sectionLabels.prns',
  perns: 'common.regulatorQuery.sectionLabels.perns',
  businessPlan: 'common.regulatorQuery.sectionLabels.businessPlan',
  samplingPlan: 'common.regulatorQuery.sectionLabels.samplingPlan',
  overseasSites: 'common.regulatorQuery.sectionLabels.overseasSites',
  besEvidence: 'common.regulatorQuery.sectionLabels.besEvidence',
  // RA-698: the single label for an ORS and BES evidence query raised together.
  overseasSitesAndBesEvidence:
    'common.regulatorQuery.sectionLabels.overseasSitesAndBesEvidence'
}

/**
 * RA-698: the regulator queries the overseas reprocessing sites and the BES
 * evidence together, so the operator answers them as one task.
 * @param {object} application - the fetched application record
 * @returns {boolean}
 */
export function isCombinedOrsBesQuery(application) {
  return isOrsBesQueried(application)
}

// RA-903: queries raised before RA-698 set only one of the overseas sites and
// BES evidence sections to Queried, but the operator answers them together.
/**
 * @param {object} application - application record from accreditationApiService
 * @returns {boolean} true when either of the pair is Queried
 */
export function isOrsBesQueried(application) {
  return (
    application?.overseasSites?.sectionStatus === 'Queried' ||
    application?.besEvidence?.sectionStatus === 'Queried'
  )
}

/**
 * Builds the templated "The regulator has identified an issue with your
 * {section}." summary sentence for the regulator-query banner. The sentence
 * is built entirely from a frontend-owned section-key -> label lookup — it
 * never depends on officer-authored text or a CM/backend field.
 * @param {string} sectionKey - key into REGULATOR_QUERY_SECTION_LABEL_KEYS (e.g. 'prns')
 * @param {Function} t - translator function from getLocaleAndTranslator
 * @returns {string|null} the summary sentence, or null if sectionKey is unrecognised
 */
export function buildRegulatorQuerySummary(sectionKey, t) {
  const labelKey = REGULATOR_QUERY_SECTION_LABEL_KEYS[sectionKey]
  if (!labelKey) {
    return null
  }
  return `${t('common.regulatorQuery.summaryPrefix')} ${t(labelKey)}.`
}

/**
 * Central gate for whether the regulator-query banner renders at all. Returns
 * false when the REGULATOR_QUERY_TEXT_DISABLED kill switch is on, or when the
 * section isn't in a queried, editable state.
 *
 * RA-590: the officer's free-text note is internal-only and is communicated to
 * the operator outside the application, so this deliberately returns a boolean
 * rather than the note it replaced — the banner still tells the operator the
 * section is queried and still offers the fields-to-update links, it just
 * carries no officer text. It does not read application.query at all.
 *
 * Display-only — callers still run their own applicationStatus/sectionStatus
 * and read-only/blocked checks for everything else (redirects, access control,
 * patch guards).
 * @param {object} application - the fetched application record
 * @param {object} [options]
 * @param {boolean} [options.readOnly] - true when the current section is
 *   viewable but not the one under query (see resolveQueriedSectionAccess)
 * @returns {boolean}
 */
export function isRegulatorQueryBannerVisible(
  application,
  { readOnly = false } = {}
) {
  if (config.get('regulatorQuery.textDisabled')) {
    return false
  }
  return application.applicationStatus === 'Queried' && !readOnly
}
