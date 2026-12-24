import { siteListUrl } from '../../common/helpers/besEvidence.js'
import { clearReturnToSiteCya } from '../../common/helpers/besReturnToSiteCya.js'

// The evidence for each site is managed from the site's check-your-answers
// page, in a query as well as outside one, so this page no longer exists. The
// route stays so that an old link or bookmark still lands on the site list.
export const uploadEvidenceListGetController = {
  handler(request, h) {
    clearReturnToSiteCya(request)
    return h.redirect(siteListUrl(request.params.applicationId))
  }
}
