import { afterEach, describe, expect, test, vi } from 'vitest'

import { apiClient } from '../../common/api-client.js'
import { SUBMISSION_STATES, loadSubmissionStates } from './submission-states.js'

const VIEW_URL = '/api/v1/accreditation-changes/reex-org-123/app-current'
const STATUS_URL = `${VIEW_URL}/payment-status`

const exporterContext = {
  isExporter: true,
  isRegistrationOnly: false,
  reExOrganisationId: 'reex-org-123',
  registrationId: 'REG001',
  materialType: 'Plastic',
  application: { applicationId: 'app-current' }
}

const fakeRequest = () => ({ logger: { error: vi.fn(), warn: vi.fn() } })

const submitted = (requestId, overrides = {}) => ({
  requestId,
  status: 'Submitted',
  submissionReference: `SUB-${requestId}`,
  sites: [{ itemId: `${requestId}-1`, status: 'Submitted' }],
  tonnageBandUpgrade: null,
  ...overrides
})

const draft = {
  requestId: 'r-draft',
  status: 'InProgress',
  submissionReference: null,
  sites: [{ itemId: 'd-1', status: 'InProgress' }],
  tonnageBandUpgrade: null
}

function mockBackend({ view, statuses }) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url === STATUS_URL) {
      if (statuses instanceof Error) {
        throw statuses
      }
      return statuses
    }
    if (url === VIEW_URL) {
      if (view instanceof Error) {
        throw view
      }
      return view
    }
    throw new Error(`unexpected GET ${url}`)
  })
}

describe('loadSubmissionStates (RA-875)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('sorts the in-progress request as a draft', async () => {
    mockBackend({ view: { requests: [draft] }, statuses: [] })

    const { submissions } = await loadSubmissionStates(
      fakeRequest(),
      exporterContext
    )

    expect(submissions.get('r-draft').state).toBe(SUBMISSION_STATES.draft)
  })

  test.each([
    ['Outstanding', SUBMISSION_STATES.submittedUnpaid],
    ['InProgress', SUBMISSION_STATES.submittedUnpaid],
    ['Unknown', SUBMISSION_STATES.submittedUnpaid],
    ['Paid', SUBMISSION_STATES.submittedPaid],
    ['PayingByBankTransfer', SUBMISSION_STATES.submittedPaid],
    ['NotCharged', SUBMISSION_STATES.submittedPaid]
  ])(
    'sorts a submitted request whose payment state is %s as %s',
    async (paymentState, expected) => {
      mockBackend({
        view: { requests: [submitted('r-1')] },
        statuses: [{ requestId: 'r-1', state: paymentState }]
      })

      const { submissions } = await loadSubmissionStates(
        fakeRequest(),
        exporterContext
      )

      expect(submissions.get('r-1').state).toBe(expected)
    }
  )

  test("gives each request's submission reference, none for the draft", async () => {
    mockBackend({
      view: { requests: [draft, submitted('r-1')] },
      statuses: [{ requestId: 'r-1', state: 'Paid' }]
    })

    const { submissions } = await loadSubmissionStates(
      fakeRequest(),
      exporterContext
    )

    expect(submissions.get('r-1').request.submissionReference).toBe('SUB-r-1')
    expect(submissions.get('r-draft').request.submissionReference).toBeNull()
  })

  test('returns the view it sorted', async () => {
    const view = { requests: [draft, submitted('r-1')] }
    mockBackend({ view, statuses: [] })

    const result = await loadSubmissionStates(fakeRequest(), exporterContext)

    expect(result.view).toEqual(view)
    expect(result.paymentStatusesFailed).toBe(false)
  })

  test('flags a payment status outage, leaving submitted requests unsorted and the draft a draft', async () => {
    mockBackend({
      view: { requests: [draft, submitted('r-1')] },
      statuses: new Error('payment status down')
    })
    const request = fakeRequest()

    const { submissions, paymentStatusesFailed } = await loadSubmissionStates(
      request,
      exporterContext
    )

    expect(paymentStatusesFailed).toBe(true)
    expect(submissions.get('r-1').state).toBeNull()
    expect(submissions.get('r-draft').state).toBe(SUBMISSION_STATES.draft)
    expect(request.logger.error).toHaveBeenCalled()
  })

  test('gives a null view and no submissions when the change requests cannot be read', async () => {
    mockBackend({ view: new Error('view down'), statuses: [] })

    const result = await loadSubmissionStates(fakeRequest(), exporterContext)

    expect(result.view).toBeNull()
    expect(result.submissions.size).toBe(0)
  })

  test("counts a registration-only operator's submissions, never charged, as paid without reading payment statuses", async () => {
    const spy = vi
      .spyOn(apiClient, 'get')
      .mockResolvedValue({ requests: [submitted('r-1')] })

    const { submissions, paymentStatusesFailed } = await loadSubmissionStates(
      fakeRequest(),
      { ...exporterContext, isRegistrationOnly: true, application: null }
    )

    expect(submissions.get('r-1').state).toBe(SUBMISSION_STATES.submittedPaid)
    expect(paymentStatusesFailed).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0][0]).not.toMatch(/payment-status/)
  })
})
