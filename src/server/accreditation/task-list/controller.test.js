import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  vi,
  beforeEach
} from 'vitest'
import { createServer } from '../../server.js'
import { statusCodes } from '../../common/constants/status-codes.js'
import { apiClient } from '../../common/api-client.js'
import { config } from '../../../config/config.js'
import { buildTaskListViewModel } from './controller.js'

const APPLICATION_ID = 'app-steel-001'
const CURRENT_YEAR = new Date().getFullYear()

const t = (key) => key.split('.').pop()

function makeApplication(overrides = {}) {
  return {
    applicationId: APPLICATION_ID,
    organisationId: 'test-operator-id',
    registrationId: 'reg-abc',
    materialType: 'Steel',
    year: CURRENT_YEAR,
    prns: { sectionStatus: 'NotStarted' },
    businessPlan: { sectionStatus: 'NotStarted' },
    samplingPlan: { sectionStatus: 'NotStarted' },
    ...overrides
  }
}

describe('#buildTaskListViewModel', () => {
  test('all sections NotStarted — tasks tagged Not started, business plan and sampling plan locked', () => {
    const vm = buildTaskListViewModel(makeApplication(), t)

    expect(vm.tasks[0].statusTagText).toBe('Not started')
    expect(vm.tasks[0].locked).toBe(false)
    expect(vm.tasks[0].url).toContain('/tonnage/')

    expect(vm.tasks[1].statusTagText).toBe('Not started')
    expect(vm.tasks[1].locked).toBe(true)
    expect(vm.tasks[1].url).toBeNull()

    expect(vm.tasks[2].statusTagText).toBe('Not started')
    expect(vm.tasks[2].locked).toBe(true)
    expect(vm.tasks[2].url).toBeNull()

    expect(vm.allComplete).toBe(false)
    expect(vm.continueUrl).toBeNull()
  })

  test('PRNs Completed — business plan unlocked, sampling plan still locked', () => {
    const vm = buildTaskListViewModel(
      makeApplication({ prns: { sectionStatus: 'Completed' } }),
      t
    )

    expect(vm.tasks[0].statusTagText).toBe('Completed')
    expect(vm.tasks[0].locked).toBe(false)

    expect(vm.tasks[1].locked).toBe(false)
    expect(vm.tasks[1].url).toContain('/business-plan/')

    expect(vm.tasks[2].locked).toBe(true)
    expect(vm.tasks[2].url).toBeNull()

    expect(vm.allComplete).toBe(false)
  })

  test('PRNs + BusinessPlan Completed — sampling plan unlocked', () => {
    const vm = buildTaskListViewModel(
      makeApplication({
        prns: { sectionStatus: 'Completed' },
        businessPlan: { sectionStatus: 'Completed' }
      }),
      t
    )

    expect(vm.tasks[1].locked).toBe(false)
    expect(vm.tasks[2].locked).toBe(false)
    expect(vm.tasks[2].url).toContain('/sampling-plan/')
    expect(vm.allComplete).toBe(false)
  })

  test('all sections Completed — allComplete true, continueUrl set', () => {
    const vm = buildTaskListViewModel(
      makeApplication({
        prns: { sectionStatus: 'Completed' },
        businessPlan: { sectionStatus: 'Completed' },
        samplingPlan: { sectionStatus: 'Completed' }
      }),
      t
    )

    expect(vm.allComplete).toBe(true)
    expect(vm.continueUrl).toContain('/submit-declaration/')
    expect(vm.tasks.every((task) => !task.locked)).toBe(true)
  })

  test('applicationStatus Submitted — isSubmitted true', () => {
    const vm = buildTaskListViewModel(
      makeApplication({ applicationStatus: 'Submitted' }),
      t
    )

    expect(vm.isSubmitted).toBe(true)
  })

  test('applicationStatus Saved — isSubmitted false', () => {
    const vm = buildTaskListViewModel(
      makeApplication({ applicationStatus: 'Saved' }),
      t
    )

    expect(vm.isSubmitted).toBe(false)
  })

  test('applicationStatus Updated — isSubmitted true', () => {
    const vm = buildTaskListViewModel(
      makeApplication({ applicationStatus: 'Updated' }),
      t
    )

    expect(vm.isSubmitted).toBe(true)
  })

  test('applicationStatus DulyMade — isSubmitted true', () => {
    const vm = buildTaskListViewModel(
      makeApplication({ applicationStatus: 'DulyMade' }),
      t
    )

    expect(vm.isSubmitted).toBe(true)
  })

  test('applicationStatus AwaitingDecision — isSubmitted true', () => {
    const vm = buildTaskListViewModel(
      makeApplication({ applicationStatus: 'AwaitingDecision' }),
      t
    )

    expect(vm.isSubmitted).toBe(true)
  })

  // RA-481: once locked, sections stay viewable read-only (never fully
  // blocked) except the one section that is currently Queried, which stays
  // fully editable — mirrors query-task-list's viewable/locked logic.
  describe('locked application (RA-481)', () => {
    test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
      'keeps every Completed task linked and read-only when locked (%s)',
      (applicationStatus) => {
        const vm = buildTaskListViewModel(
          makeApplication({
            applicationStatus,
            prns: { sectionStatus: 'Completed' },
            businessPlan: { sectionStatus: 'Completed' },
            samplingPlan: { sectionStatus: 'Completed' }
          }),
          t
        )

        vm.tasks.forEach((task) => {
          expect(task.locked).toBe(false)
          expect(task.url).not.toBeNull()
          expect(task.readOnly).toBe(true)
        })
      }
    )

    test('a Queried section stays linked and editable (readOnly false) even while the application is locked', () => {
      const vm = buildTaskListViewModel(
        makeApplication({
          applicationStatus: 'Updated',
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Queried' },
          samplingPlan: { sectionStatus: 'Completed' }
        }),
        t
      )

      const bpTask = vm.tasks.find(
        (task) => task.testId === 'task-business-plan'
      )
      expect(bpTask.locked).toBe(false)
      expect(bpTask.url).toContain('/business-plan/')
      expect(bpTask.readOnly).toBe(false)

      const prnsTask = vm.tasks.find((task) => task.testId === 'task-prns')
      expect(prnsTask.readOnly).toBe(true)
    })

    test('a NotStarted/InProgress section stays locked (no link) even while the application is locked', () => {
      const vm = buildTaskListViewModel(
        makeApplication({
          applicationStatus: 'Submitted',
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'InProgress' },
          samplingPlan: { sectionStatus: 'Completed' }
        }),
        t
      )

      const bpTask = vm.tasks.find(
        (task) => task.testId === 'task-business-plan'
      )
      expect(bpTask.locked).toBe(true)
      expect(bpTask.url).toBeNull()
    })

    test('progression gating (previous section required) no longer applies once locked', () => {
      // Business plan would ordinarily be locked while PRNs isn't Completed,
      // but once the application is locked that progression rule is
      // replaced by the queried/viewable check.
      const vm = buildTaskListViewModel(
        makeApplication({
          applicationStatus: 'Submitted',
          prns: { sectionStatus: 'Queried' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' }
        }),
        t
      )

      const bpTask = vm.tasks.find(
        (task) => task.testId === 'task-business-plan'
      )
      expect(bpTask.locked).toBe(false)
      expect(bpTask.url).toContain('/business-plan/')
    })

    test('exporter: the combined overseas sites and BES evidence task is also read-only-viewable when locked', () => {
      const vm = buildTaskListViewModel(
        makeApplication({
          applicationStatus: 'DulyMade',
          isExporter: true,
          materialType: 'Plastic',
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' },
          overseasSites: { sectionStatus: 'Completed' },
          besEvidence: { sectionStatus: 'Completed' }
        }),
        t
      )

      const task = vm.tasks.find(
        (t) => t.testId === 'task-overseas-sites-bes-evidence'
      )
      expect(task.locked).toBe(false)
      expect(task.readOnly).toBe(true)
    })
  })

  test('viewPaymentDetailsLink contains applicationId', () => {
    const vm = buildTaskListViewModel(makeApplication(), t)

    expect(vm.viewPaymentDetailsLink).toBe(
      `/accreditation/view-payment-details/${APPLICATION_ID}`
    )
  })

  test('PRNs InProgress — tag shows In progress with blue class', () => {
    const vm = buildTaskListViewModel(
      makeApplication({ prns: { sectionStatus: 'InProgress' } }),
      t
    )

    expect(vm.tasks[0].statusTagText).toBe('In progress')
    expect(vm.tasks[0].statusTagClass).toBe('govuk-tag--blue')
  })

  test('PRNs Submitted — tag shows Submitted with blue class', () => {
    const vm = buildTaskListViewModel(
      makeApplication({ prns: { sectionStatus: 'Submitted' } }),
      t
    )

    expect(vm.tasks[0].statusTagText).toBe('Submitted')
    expect(vm.tasks[0].statusTagClass).toBe('govuk-tag--blue')
  })

  test('PRNs Queried — tag shows Queried with yellow class', () => {
    const vm = buildTaskListViewModel(
      makeApplication({ prns: { sectionStatus: 'Queried' } }),
      t
    )

    expect(vm.tasks[0].statusTagText).toBe('Queried')
    expect(vm.tasks[0].statusTagClass).toBe('govuk-tag--yellow')
  })

  // Site/material/operator are no longer duplicated on this page's own
  // heading or metadata — they're shown once, in the persistent
  // application-header (see src/server/common/helpers/applicationHeader.js),
  // so the heading here is just the static "reapply" prompt.
  test('heading is the reapply prompt, not tied to material', () => {
    const vm = buildTaskListViewModel(makeApplication(), t)
    expect(vm.heading).toBe('headingPrefix')
  })

  test('exporter heading uses the exporter-specific prefix', () => {
    const vm = buildTaskListViewModel(makeApplication({ isExporter: true }), t)
    expect(vm.heading).toBe('headingPrefixExporter')
  })

  test('null prns/businessPlan/samplingPlan treated as NotStarted', () => {
    const vm = buildTaskListViewModel(
      makeApplication({
        prns: null,
        businessPlan: null,
        samplingPlan: null
      }),
      t
    )
    expect(vm.allComplete).toBe(false)
    expect(vm.tasks[0].statusTagText).toBe('Not started')
  })

  test('task testId values are set correctly', () => {
    const vm = buildTaskListViewModel(makeApplication(), t)
    expect(vm.tasks[0].testId).toBe('task-prns')
    expect(vm.tasks[1].testId).toBe('task-business-plan')
    expect(vm.tasks[2].testId).toBe('task-sampling-plan')
  })

  test('back link points to /operator-accreditation', () => {
    const vm = buildTaskListViewModel(makeApplication(), t)
    expect(vm.backLink).toBe(
      `/operator-accreditation/test-operator-id/reg-abc/Steel/${CURRENT_YEAR}`
    )
  })

  // RA-459: /operator is a test-only page — the "save and come back later"
  // link always points at the real Re-Ex frontend instead, regardless of
  // TEST_PAGES_DISABLED, so it never dead-ends there. Both values exercised,
  // not just the default, to actually prove the decoupling.
  test.each([true, false])(
    'save-and-come-back link points to the Re-Ex frontend when testPages.disabled is %s',
    (testPagesDisabled) => {
      const realConfigGet = config.get.bind(config)
      const spy = vi.spyOn(config, 'get').mockImplementation((key) => {
        if (key === 'reex.frontendBaseUrl') {
          return 'https://reex.example'
        }
        if (key === 'testPages.disabled') {
          return testPagesDisabled
        }
        return realConfigGet(key)
      })

      const vm = buildTaskListViewModel(makeApplication(), t)
      expect(vm.saveAndComeLaterLink).toBe('https://reex.example')

      spy.mockRestore()
    }
  )

  test('reprocessor: isExporter flag is false', () => {
    const vm = buildTaskListViewModel(makeApplication(), t)
    expect(vm.isExporter).toBe(false)
  })

  describe('exporter journey', () => {
    function makeExporterApp(overrides = {}) {
      return makeApplication({
        isExporter: true,
        materialType: 'Plastic',
        overseasSites: { sectionStatus: 'NotStarted' },
        besEvidence: { sectionStatus: 'NotStarted' },
        ...overrides
      })
    }

    test('builds 4 tasks, the sites and BES evidence being one', () => {
      const vm = buildTaskListViewModel(makeExporterApp(), t)
      expect(vm.tasks).toHaveLength(4)
      expect(vm.tasks[3].testId).toBe('task-overseas-sites-bes-evidence')
      expect(vm.tasks[3].label).toBe('overseasSitesAndBesEvidence')
    })

    test('the combined task is locked when sampling plan not complete', () => {
      const vm = buildTaskListViewModel(makeExporterApp(), t)
      expect(vm.tasks[3].locked).toBe(true)
      expect(vm.tasks[3].url).toBeNull()
    })

    test('the combined task is unlocked when sampling plan complete', () => {
      const vm = buildTaskListViewModel(
        makeExporterApp({
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' }
        }),
        t
      )
      expect(vm.tasks[3].locked).toBe(false)
      expect(vm.tasks[3].url).toContain('/select-overseas-sites/')
    })

    test.each([
      ['NotStarted', 'NotStarted', 'Not started'],
      ['Completed', 'Completed', 'Completed'],
      ['Completed', 'NotStarted', 'In progress'],
      ['InProgress', 'NotStarted', 'In progress'],
      ['NotStarted', 'Completed', 'In progress'],
      ['Queried', 'Completed', 'Queried'],
      ['Completed', 'Queried', 'Queried'],
      ['Submitted', 'Submitted', 'Submitted'],
      ['Completed', 'Submitted', 'Submitted'],
      ['Submitted', 'Completed', 'Submitted'],
      ['Submitted', 'NotStarted', 'In progress']
    ])(
      'combined status for sites %s and BES %s is %s',
      (overseas, bes, expected) => {
        const vm = buildTaskListViewModel(
          makeExporterApp({
            overseasSites: { sectionStatus: overseas },
            besEvidence: { sectionStatus: bes }
          }),
          t
        )
        expect(vm.tasks[3].statusTagText).toBe(expected)
      }
    )

    test.each(['Completed', 'Submitted'])(
      'keeps the combined task linked and read-only once locked with its sections %s',
      (sectionStatus) => {
        const vm = buildTaskListViewModel(
          makeExporterApp({
            applicationStatus: 'Submitted',
            prns: { sectionStatus: 'Completed' },
            businessPlan: { sectionStatus: 'Completed' },
            samplingPlan: { sectionStatus: 'Completed' },
            overseasSites: { sectionStatus },
            besEvidence: { sectionStatus }
          }),
          t
        )
        const task = vm.tasks[3]
        expect(task.locked).toBe(false)
        expect(task.url).toContain('/select-overseas-sites/')
        expect(task.readOnly).toBe(true)
      }
    )

    test('allComplete is false when only the sites part is Completed', () => {
      const vm = buildTaskListViewModel(
        makeExporterApp({
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' },
          overseasSites: { sectionStatus: 'Completed' }
        }),
        t
      )
      expect(vm.allComplete).toBe(false)
    })

    test('allComplete requires all 5 sections', () => {
      const vm = buildTaskListViewModel(
        makeExporterApp({
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' },
          overseasSites: { sectionStatus: 'Completed' },
          besEvidence: { sectionStatus: 'Completed' }
        }),
        t
      )
      expect(vm.allComplete).toBe(true)
      expect(vm.continueUrl).toContain('/submit-declaration/')
    })

    test('allComplete false when only 3 sections done', () => {
      const vm = buildTaskListViewModel(
        makeExporterApp({
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' }
        }),
        t
      )
      expect(vm.allComplete).toBe(false)
      expect(vm.continueUrl).toBeNull()
    })

    test('backlink is the single unified route, same shape as the reprocessor journey (RA-374)', () => {
      const vm = buildTaskListViewModel(
        makeExporterApp({ year: CURRENT_YEAR }),
        t
      )
      expect(vm.backLink).toBe(
        `/operator-accreditation/test-operator-id/reg-abc/Plastic/${CURRENT_YEAR}`
      )
      expect(vm.backLink).not.toContain('null')
      expect(vm.backLink).not.toContain('undefined')
    })

    test('task[0] label uses perns key', () => {
      const vm = buildTaskListViewModel(makeExporterApp(), t)
      expect(vm.tasks[0].label).toBe('perns')
    })

    test('null overseasSites and besEvidence treated as NotStarted', () => {
      const vm = buildTaskListViewModel(
        makeExporterApp({ overseasSites: null, besEvidence: null }),
        t
      )
      expect(vm.tasks[3].statusTagText).toBe('Not started')
      expect(vm.allComplete).toBe(false)
    })

    test('isExporter flag set true in view model', () => {
      const vm = buildTaskListViewModel(makeExporterApp(), t)
      expect(vm.isExporter).toBe(true)
    })
  })
})

describe('#taskListGetController', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('GET /accreditation/task-list/{applicationId}', () => {
    test('returns 200 with the reapply heading', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('Reapply for accreditation')
    })

    // RA-506: a govuk-caption-l sits immediately before the page's own h1
    // instead of the old multi-line application-header block.
    test('renders a page caption immediately before the page heading', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain(
        '<span class="govuk-caption-l" data-testid="page-caption">'
      )
      expect(result.indexOf('data-testid="page-caption"')).toBeLessThan(
        result.indexOf('data-testid="page-heading"')
      )
    })

    test('renders three task rows', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="task-prns"')
      expect(result).toContain('data-testid="task-business-plan"')
      expect(result).toContain('data-testid="task-sampling-plan"')
    })

    test('shows Not started tags when all sections NotStarted', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toMatch(/>\s*Not started\s*</)
      expect(result).toContain('govuk-tag--grey')
    })

    test('shows In progress tag when PRNs section is InProgress', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({ prns: { sectionStatus: 'InProgress' } })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toMatch(/>\s*In progress\s*</)
      expect(result).toContain('govuk-tag--blue')
    })

    test('shows Completed tag with green class', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({ prns: { sectionStatus: 'Completed' } })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toMatch(/>\s*Completed\s*</)
      expect(result).toContain('govuk-tag--green')
    })

    test('Continue button absent when not all sections complete', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).not.toContain('data-testid="continue-button"')
    })

    test('Continue button present when all sections are Completed', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' }
        })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="continue-button"')
      expect(result).toContain(
        `/accreditation/submit-declaration/${APPLICATION_ID}`
      )
    })

    test('Continue button and save-and-come-later link hidden when application is Submitted, even with all sections complete', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          applicationStatus: 'Submitted',
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' }
        })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).not.toContain('data-testid="continue-button"')
      expect(result).not.toContain('data-testid="save-come-back-link"')
    })

    test.each(['Submitted', 'DulyMade', 'Updated', 'AwaitingDecision'])(
      'renders 200 with the completed sections still linked when locked (%s), not redirected',
      async (applicationStatus) => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(
          makeApplication({
            applicationStatus,
            prns: { sectionStatus: 'Completed' },
            businessPlan: { sectionStatus: 'Completed' },
            samplingPlan: { sectionStatus: 'Completed' }
          })
        )

        const { result, statusCode } = await server.inject({
          method: 'GET',
          url: `/accreditation/task-list/${APPLICATION_ID}`
        })

        expect(statusCode).toBe(statusCodes.ok)
        expect(result).toContain(`/accreditation/tonnage/${APPLICATION_ID}`)
        expect(result).toContain(
          `/accreditation/business-plan/${APPLICATION_ID}`
        )
      }
    )

    test('submitted text and view-payment-details link shown when application is Submitted', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({ applicationStatus: 'Submitted' })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain(
        'This reapplication for accreditation has been submitted'
      )
      expect(result).toContain('data-testid="view-payment-details-link"')
      expect(result).toContain(
        `/accreditation/view-payment-details/${APPLICATION_ID}`
      )
    })

    test('submitted text and view-payment-details link NOT shown when application is not yet Submitted', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({ applicationStatus: 'Saved' })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).not.toContain(
        'This reapplication for accreditation has been submitted'
      )
      expect(result).not.toContain('data-testid="view-payment-details-link"')
    })

    test('save-and-come-later link shown when application is not yet Submitted', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({ applicationStatus: 'Saved' })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="save-come-back-link"')
    })

    test('business plan row has no link when PRNs not complete (locked)', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).not.toContain(
        `/accreditation/business-plan/${APPLICATION_ID}`
      )
    })

    test('business plan row has link when PRNs complete (unlocked)', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({ prns: { sectionStatus: 'Completed' } })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain(`/accreditation/business-plan/${APPLICATION_ID}`)
    })

    test('renders save-and-come-back-later link to the Re-Ex frontend', async () => {
      const realConfigGet = config.get.bind(config)
      const spy = vi.spyOn(config, 'get').mockImplementation((key) => {
        if (key === 'reex.frontendBaseUrl') {
          return 'https://reex.example'
        }
        return realConfigGet(key)
      })

      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="save-come-back-link"')
      expect(result).toContain('href="https://reex.example"')

      spy.mockRestore()
    })

    test('renders back link to /operator-accreditation', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="back-link"')
    })

    test('returns 500 with error message when API call fails', async () => {
      vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('API down'))

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.internalServerError)
      expect(result).toContain(
        'Sorry, we were unable to load your accreditation task list. Please try again.'
      )
    })

    test('error response renders back-link to the Re-Ex frontend', async () => {
      const realConfigGet = config.get.bind(config)
      const spy = vi.spyOn(config, 'get').mockImplementation((key) => {
        if (key === 'reex.frontendBaseUrl') {
          return 'https://reex.example'
        }
        return realConfigGet(key)
      })

      vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('API down'))

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="back-link"')
      expect(result).toContain('href="https://reex.example"')

      spy.mockRestore()
    })

    test('exporter: renders 4 task rows', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          isExporter: true,
          materialType: 'Plastic',
          overseasSites: { sectionStatus: 'NotStarted' },
          besEvidence: { sectionStatus: 'NotStarted' }
        })
      )

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('data-testid="task-prns"')
      expect(result).toContain('data-testid="task-business-plan"')
      expect(result).toContain('data-testid="task-sampling-plan"')
      expect(result).toContain('data-testid="task-overseas-sites-bes-evidence"')
      expect(result).not.toContain('data-testid="task-bes-evidence"')
    })

    test('exporter: renders the exporter-specific reapply heading', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          isExporter: true,
          materialType: 'Plastic',
          overseasSites: { sectionStatus: 'NotStarted' },
          besEvidence: { sectionStatus: 'NotStarted' }
        })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain('Reapply for accreditation')
    })

    test('exporter: all 5 sections complete shows Continue button', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          isExporter: true,
          materialType: 'Plastic',
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' },
          overseasSites: { sectionStatus: 'Completed' },
          besEvidence: { sectionStatus: 'Completed' }
        })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).toContain('data-testid="continue-button"')
    })

    test('exporter: 3 sections complete does not show Continue button', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({
          isExporter: true,
          materialType: 'Plastic',
          prns: { sectionStatus: 'Completed' },
          businessPlan: { sectionStatus: 'Completed' },
          samplingPlan: { sectionStatus: 'Completed' },
          overseasSites: { sectionStatus: 'NotStarted' },
          besEvidence: { sectionStatus: 'NotStarted' }
        })
      )

      const { result } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(result).not.toContain('data-testid="continue-button"')
    })

    test('returns 200 in Welsh locale', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(makeApplication())

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: `/cy/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.ok)
      expect(result).toContain('[Welsh] Accreditation task list')
    })

    test('redirects to query-task-list when applicationStatus is Queried', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue(
        makeApplication({ applicationStatus: 'Queried' })
      )

      const { statusCode, headers } = await server.inject({
        method: 'GET',
        url: `/accreditation/task-list/${APPLICATION_ID}`
      })

      expect(statusCode).toBe(statusCodes.redirect)
      expect(headers.location).toBe(
        `/accreditation/query-task-list/${APPLICATION_ID}`
      )
    })

    test.each(['Approved', 'Rejected', 'Withdrawn'])(
      'redirects to the landing page when applicationStatus is %s',
      async (applicationStatus) => {
        vi.spyOn(apiClient, 'get').mockResolvedValue(
          makeApplication({ applicationStatus })
        )

        const { statusCode, headers } = await server.inject({
          method: 'GET',
          url: `/accreditation/task-list/${APPLICATION_ID}`
        })

        expect(statusCode).toBe(statusCodes.redirect)
        expect(headers.location).toBe(
          `/operator-accreditation/test-operator-id/reg-abc/Steel/${CURRENT_YEAR}`
        )
      }
    )
  })
})
