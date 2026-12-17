import { ACCREDITATION_SESSION_KEYS } from '../constants/accreditationSessionKeys.js'

// RA-903: an operator who leaves a site's check-your-answers page to upload or
// amend BES evidence is brought back to it. Only ids are held in the session;
// the URL is always built here.
export const FROM_SITE_CYA = 'site-cya'

const EVIDENCE_PAGE_PATH =
  /^(?:\/[a-z]{2})?\/accreditation\/(?:upload-bes-evidence|cya-evidence-for-overseas-site)\/([^/]+)\/([^/]+)(?:\/amend\/[^/]+)?$/

export function siteCyaUrl(applicationId) {
  return `/accreditation/add-overseas-site/${applicationId}/check-your-answers`
}

export function setReturnToSiteCya(request, applicationId, siteId) {
  if (request.query?.from === FROM_SITE_CYA) {
    request.yar.set(ACCREDITATION_SESSION_KEYS.besReturnToSiteCya, {
      applicationId,
      siteId: String(siteId)
    })
  }
}

// The marker only counts while the add-site wizard is still changing that
// site, so one left behind by an abandoned visit can't send the operator to a
// check-your-answers page for something else.
export function returnsToSiteCya(request, applicationId, siteId) {
  const value = request.yar.get(ACCREDITATION_SESSION_KEYS.besReturnToSiteCya)
  const editingSiteId = request.yar.get(
    ACCREDITATION_SESSION_KEYS.addOverseasSite
  )?.editingSiteId
  return (
    value?.applicationId === applicationId &&
    value?.siteId === String(siteId) &&
    editingSiteId != null &&
    String(editingSiteId) === String(siteId)
  )
}

export function clearReturnToSiteCya(request) {
  // Only when set: an unconditional clear would write a new session.
  if (request.yar.get(ACCREDITATION_SESSION_KEYS.besReturnToSiteCya)) {
    request.yar.clear(ACCREDITATION_SESSION_KEYS.besReturnToSiteCya)
  }
}

// Points the Back link of the upload, amend and evidence check-your-answers
// pages at the site's check-your-answers page, however the page was rendered.
export const besEvidenceReturnToSiteCya = {
  plugin: {
    name: 'besEvidenceReturnToSiteCya',
    register(server) {
      server.ext('onPreResponse', (request, h) => {
        const { response } = request
        const match = EVIDENCE_PAGE_PATH.exec(request.path)
        if (
          match &&
          response.variety === 'view' &&
          response.source?.context &&
          returnsToSiteCya(request, match[1], match[2])
        ) {
          response.source.context.backLink = siteCyaUrl(match[1])
        }
        return h.continue
      })
    }
  }
}
