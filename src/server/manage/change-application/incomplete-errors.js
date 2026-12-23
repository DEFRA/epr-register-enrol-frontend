import {
  isRegisteredOrsUpdate,
  updateHasChanges
} from '../../common/constants/changeRequests.js'
import { manageSitesText } from '../../accreditation/manage-overseas-sites/view-model.js'
import { updateRegisteredOrsUrl } from '../helpers/manage-urls.js'

// RA-935: an update that changes nothing says so, even when it also lacks
// answers (the backend lists both), because adding one is itself a change.
// Links to the ORS's page where it is changed rather than to its check your
// answers.
function noChangesError(site, { t, params, currentLocale, itemHref }) {
  return {
    href: isRegisteredOrsUpdate(site)
      ? updateRegisteredOrsUrl(params, site.orsId, currentLocale)
      : itemHref(site),
    testId: `error-request-${site.orsId}`,
    text: manageSitesText(t, 'requests.noChanges', {
      site: site.siteName,
      orsId: site.orsId
    })
  }
}

function missingInformationError(site, { t, itemHref }) {
  return {
    href: itemHref(site),
    testId: `error-request-${site.orsId ?? site.itemId}`,
    // RA-659: a new ORS has no ORS id yet.
    text: site.orsId
      ? manageSitesText(t, 'requests.incomplete', {
          site: site.siteName,
          orsId: site.orsId
        })
      : manageSitesText(t, 'requests.incompleteNewSite', {
          site: site.siteName
        })
  }
}

/**
 * The requests page's error summary entries for its incomplete items.
 * `itemHref(site)` is the item's own page.
 */
export function incompleteErrors(incomplete, options) {
  return incomplete.map((site) =>
    updateHasChanges(site)
      ? missingInformationError(site, options)
      : noChangesError(site, options)
  )
}
