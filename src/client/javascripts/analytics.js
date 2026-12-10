// Does what Google Tag Manager's inline snippet does, which the CSP refuses.
// The server only renders the container id for a visitor who has accepted
// analytics cookies, so no id means no consent and nothing loads.
const GTM_LIBRARY = 'https://www.googletagmanager.com/gtm.js'

export function startTagManager() {
  const containerId = document
    .querySelector('meta[name="analytics-gtm-container-id"]')
    ?.getAttribute('content')

  if (!containerId) {
    return
  }

  const src = `${GTM_LIBRARY}?id=${encodeURIComponent(containerId)}`

  if (document.querySelector(`script[src="${src}"]`)) {
    return
  }

  window.dataLayer = window.dataLayer ?? []
  window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' })

  const tag = document.createElement('script')
  tag.async = true
  tag.src = src
  document.head.appendChild(tag)
}

// RA-844: every card payment outcome renders at the same return URL, so page
// views can't tell them apart. The outcome page marks its heading with
// data-outcome and this tells GA4 which one it was. Only the known values are
// sent, so nothing else on the page can reach analytics.
const PAYMENT_OUTCOMES = new Set([
  'success',
  'declined',
  'cancelled',
  'failed',
  'not-applied',
  'unknown'
])

export function reportPaymentOutcome() {
  const outcome = document
    .querySelector('[data-outcome]')
    ?.getAttribute('data-outcome')

  if (!window.dataLayer || !PAYMENT_OUTCOMES.has(outcome)) {
    return
  }

  window.dataLayer.push({ event: 'payment_outcome', payment_outcome: outcome })
}

startTagManager()
reportPaymentOutcome()
