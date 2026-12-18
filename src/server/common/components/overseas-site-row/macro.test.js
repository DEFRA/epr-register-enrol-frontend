import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, test, expect } from 'vitest'
import nunjucks from 'nunjucks'
import { load } from 'cheerio'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const env = nunjucks.configure(
  [
    path.resolve(dirname, '../../../../../node_modules/govuk-frontend/dist/'),
    path.resolve(dirname, '..')
  ],
  { trimBlocks: true, lstripBlocks: true }
)

const LABELS = {
  change: 'Change',
  withdraw: 'Withdraw from application',
  add: 'Add to application',
  interimRemove: 'Withdraw from application',
  withdrawnDisclosure: 'Withdrawn interim sites',
  restore: 'Add to application',
  interimDisclosure: 'Interim sites',
  addAnotherInterimSite: 'Add another interim site',
  incomplete: 'Incomplete',
  besNeeded: 'Evidence needed',
  besDisclosure: 'Evidence',
  besStartDate: 'Start',
  besEndDate: 'End',
  besRejected: 'Rejected'
}

function interimSite(overrides = {}) {
  return {
    siteId: 42,
    siteName: 'Interim Depot',
    country: 'France',
    addressLine: 'Unit 1, Rotterdam',
    contactName: 'Jane Smith',
    contactEmail: 'jane@example.com',
    contactPhone: '+441234567890',
    operationCodes: ['R12', 'R13'],
    editUrl: '/interim/edit/900001',
    ...overrides
  }
}

function site(overrides = {}) {
  return {
    siteId: 900001,
    orsId: '001',
    siteName: 'Site Alpha',
    country: 'Germany',
    interimSites: [],
    editUrl: '/edit/900001',
    promoteUrl: '/promote/900001',
    addInterimSiteUrl: '/interim/add/900001',
    ...overrides
  }
}

function accreditedParams(overrides = {}) {
  return {
    site: site(),
    readOnly: false,
    crumb: 'test-crumb',
    labels: LABELS,
    testIdPrefix: 'accredited-site',
    editTestId: 'edit-button-accredited',
    removeFormTestId: 'remove-form-accredited',
    removeTestId: 'remove-button-accredited',
    removeAction: 'removeAccredited',
    ...overrides
  }
}

function render(params) {
  return load(
    env.renderString(
      `{%- from "overseas-site-row/macro.njk" import overseasSiteRows -%}` +
        `<table><tbody>{{- overseasSiteRows(params) -}}</tbody></table>`,
      { params }
    )
  )
}

describe('overseasSiteRows component', () => {
  describe('the overseas reprocessing site row', () => {
    test('renders the site name, ORS id and country against the given testid prefix', () => {
      const $ = render(accreditedParams())

      expect($('[data-testid="accredited-site-row-900001"]')).toHaveLength(1)
      expect($('[data-testid="accredited-site-name-900001"]').text()).toBe(
        'Site Alpha'
      )
      expect(
        $('[data-testid="accredited-site-orsid-900001"]').text().trim()
      ).toBe('001')
      expect($('[data-testid="accredited-site-country-900001"]').text()).toBe(
        'Germany'
      )
    })

    // The ORS id reads before the site name. In the summary-list version this
    // was a CSS `order` trick with the DOM left in the other order; here the
    // cells are simply emitted in the order they are read.
    test('emits the cells in ORS id, site name, country, actions order', () => {
      const $ = render(accreditedParams())

      const cells = $('tr').first().children()
      const testIds = cells.map((_, el) => $(el).attr('data-testid')).get()

      // Four cells, the last being the actions cell, which carries no testid
      // of its own (its link and button carry their own).
      expect(cells).toHaveLength(4)
      expect(testIds).toEqual([
        'accredited-site-orsid-900001',
        'accredited-site-name-900001',
        'accredited-site-country-900001'
      ])
      expect(cells.last().hasClass('select-overseas-sites-actions-cell')).toBe(
        true
      )
    })

    // The site name, not the id, is what identifies the row to a screen reader.
    test('keeps the site name as the row header even though the id precedes it', () => {
      const $ = render(accreditedParams())

      const header = $('th[scope="row"]')
      expect(header).toHaveLength(1)
      expect(header.attr('data-testid')).toBe('accredited-site-name-900001')
    })

    // A table column has to exist in every row or every column below it
    // shifts, so an ORS id cell is always emitted - empty, not absent.
    test('still emits an empty ORS id cell when the site has no ORS id', () => {
      const $ = render(accreditedParams({ site: site({ orsId: null }) }))

      const cell = $('[data-testid="accredited-site-orsid-900001"]')
      expect(cell).toHaveLength(1)
      expect(cell.text().trim()).toBe('')
    })

    // AC11: the action wording is the point of the change, not an incidental.
    test('renders the Change link and the Withdraw from application button', () => {
      const $ = render(accreditedParams())

      expect(
        $('[data-testid="edit-button-accredited-900001"]').text().trim()
      ).toBe('Change')
      const button = $('[data-testid="remove-button-accredited-900001"]')
      expect(button.text().trim()).toBe('Withdraw from application')
      expect(button.attr('value')).toBe('removeAccredited')
    })

    test('styles Withdraw as a red link while keeping it a submit button', () => {
      const $ = render(accreditedParams())
      const button = $('[data-testid="remove-button-accredited-900001"]')

      expect(button.attr('type')).toBe('submit')
      expect(button.hasClass('govuk-link')).toBe(true)
      expect(button.hasClass('select-overseas-sites-link-button--red')).toBe(
        true
      )
      expect(button.hasClass('govuk-button')).toBe(false)
      expect(button.hasClass('govuk-button--warning')).toBe(false)
    })

    test('carries the CSRF crumb and the site id on the withdraw form', () => {
      const $ = render(accreditedParams())
      const form = $('[data-testid="remove-form-accredited-900001"]')

      expect(form.find('input[name="crumb"]').attr('value')).toBe('test-crumb')
      expect(form.find('input[name="siteId"]').attr('value')).toBe('900001')
    })

    test('renders the Add to application link instead of Change/Withdraw in promote mode', () => {
      const $ = render(
        accreditedParams({
          testIdPrefix: 'registered-site',
          promote: true,
          promoteTestId: 'add-button-registered'
        })
      )

      const add = $('[data-testid="add-button-registered-900001"]')
      expect(add.text().trim()).toBe('Add to application')
      expect(add.attr('href')).toBe('/promote/900001')
      expect(add.hasClass('govuk-link')).toBe(true)
      expect(add.hasClass('govuk-link--text-colour')).toBe(false)
      expect(add.hasClass('govuk-button')).toBe(false)
      expect(add.attr('role')).toBeUndefined()
      expect($('[data-testid="edit-button-accredited-900001"]')).toHaveLength(0)
      expect($('[data-testid="remove-button-accredited-900001"]')).toHaveLength(
        0
      )
    })

    test('renders no actions at all when the section is read-only', () => {
      const $ = render(accreditedParams({ readOnly: true }))

      expect($('.select-overseas-sites-actions-cell')).toHaveLength(0)
      expect($('[data-testid="accredited-site-row-900001"]')).toHaveLength(1)
    })
  })

  describe('the interim-site disclosure', () => {
    test('renders no disclosure when the site has no interim sites', () => {
      const $ = render(accreditedParams())

      expect($('[data-testid="interim-sites-disclosure-900001"]')).toHaveLength(
        0
      )
      expect($('details')).toHaveLength(0)
    })

    // Deliberately govuk-details and not govuk-accordion: the accordion always
    // injects a "Show all sections" control and a header per section, which is
    // exactly what this must not look like.
    test('renders a single govuk-details disclosure, not an accordion', () => {
      const $ = render(
        accreditedParams({ site: site({ interimSites: [interimSite()] }) })
      )

      const disclosure = $('[data-testid="interim-sites-disclosure-900001"]')
      expect(disclosure).toHaveLength(1)
      expect(disclosure.is('details')).toBe(true)
      expect(disclosure.hasClass('govuk-details')).toBe(true)
      expect($('.govuk-accordion')).toHaveLength(0)
    })

    test('is collapsed by default, so an ORS shows only the disclosure link', () => {
      const $ = render(
        accreditedParams({ site: site({ interimSites: [interimSite()] }) })
      )

      expect(
        $('[data-testid="interim-sites-disclosure-900001"]').attr('open')
      ).toBeUndefined()
    })

    test('labels the disclosure with the number of interim sites', () => {
      const $ = render(
        accreditedParams({
          site: site({
            interimSites: [
              interimSite({ siteId: 42 }),
              interimSite({ siteId: 43 })
            ]
          })
        })
      )

      expect(
        $('[data-testid="interim-sites-disclosure-summary-900001"]')
          .text()
          .trim()
      ).toBe('Interim sites (2)')
    })

    // The whole entry is one line: name, country and R codes read as a single
    // sentence, with the actions beside them.
    test('summarises each interim site on one line as name, country, R codes', () => {
      const $ = render(
        accreditedParams({ site: site({ interimSites: [interimSite()] }) })
      )

      const item = $('[data-testid="interim-site-row-42"]')
      expect(item).toHaveLength(1)
      expect(
        item.find('.select-overseas-sites-interim-summary').text().trim()
      ).toBe('Interim Depot, France, R12, R13')
    })

    test('omits the country and R codes from the line when absent', () => {
      const $ = render(
        accreditedParams({
          site: site({
            interimSites: [interimSite({ country: '', operationCodes: [] })]
          })
        })
      )

      expect(
        $('[data-testid="interim-site-row-42"]')
          .find('.select-overseas-sites-interim-summary')
          .text()
          .trim()
      ).toBe('Interim Depot')
    })

    // The detail rows the first cut rendered - address, contact name, email,
    // phone - are gone. The line is a summary, not a record.
    test('does not render interim address or contact detail rows', () => {
      const $ = render(
        accreditedParams({ site: site({ interimSites: [interimSite()] }) })
      )

      expect($('[data-testid="interim-site-address-900001"]')).toHaveLength(0)
      expect(
        $('[data-testid="interim-site-contact-name-900001"]')
      ).toHaveLength(0)
      expect(
        $('[data-testid="interim-site-contact-email-900001"]')
      ).toHaveLength(0)
    })

    test('renders Change and Remove actions per interim site', () => {
      const $ = render(
        accreditedParams({ site: site({ interimSites: [interimSite()] }) })
      )

      expect($('[data-testid="change-interim-site-42"]').attr('href')).toBe(
        '/interim/edit/900001'
      )
      const button = $('[data-testid="remove-button-interim-site-42"]')
      expect(button.text().trim()).toBe('Withdraw from application')
      expect(button.attr('value')).toBe('removeInterimSite')
    })

    test('renders no interim actions when the section is read-only', () => {
      const $ = render(
        accreditedParams({
          readOnly: true,
          site: site({ interimSites: [interimSite()] })
        })
      )

      expect($('[data-testid="change-interim-site-42"]')).toHaveLength(0)
      expect($('[data-testid="remove-button-interim-site-42"]')).toHaveLength(0)
      expect($('[data-testid="interim-site-row-42"]')).toHaveLength(1)
    })
  })

  // The whole point of building this multi-ready in phase 1: the markup must
  // already be correct for many interim sites, so that enabling it later is a
  // backend and routing change rather than another rewrite of this template.
  describe('more than one interim site', () => {
    const twoInterimSites = site({
      interimSites: [
        interimSite({ siteId: 42, siteName: 'First Depot' }),
        interimSite({
          siteId: 43,
          siteName: 'Second Depot',
          country: 'Spain',
          operationCodes: ['R13']
        })
      ]
    })

    test('renders one list entry per interim site', () => {
      const $ = render(accreditedParams({ site: twoInterimSites }))

      expect($('.select-overseas-sites-interim-item')).toHaveLength(2)
    })

    // Every entry is named by its own id, the same way the edit, withdraw and
    // restore routes name it. Phase 1 keyed the first one on its parent ORS so
    // the e2e suite kept resolving while it still assumed one per ORS; that
    // special case is gone now the suite addresses them individually.
    test('keys every entry on the interim site own id', () => {
      const $ = render(accreditedParams({ site: twoInterimSites }))

      expect($('[data-testid="interim-site-row-42"]')).toHaveLength(1)
      expect($('[data-testid="interim-site-row-43"]')).toHaveLength(1)
      expect($('[data-testid="interim-site-name-43"]').text()).toContain(
        'Second Depot'
      )
      // The parent ORS id names the ORS row, and nothing inside it.
      expect($('[data-testid="interim-site-row-900001"]')).toHaveLength(0)
    })

    test('puts every interim site behind the one disclosure for that ORS', () => {
      const $ = render(accreditedParams({ site: twoInterimSites }))

      expect($('details')).toHaveLength(1)
      expect(
        $('[data-testid="interim-sites-disclosure-summary-900001"]')
          .text()
          .trim()
      ).toBe('Interim sites (2)')
    })

    test('keeps each interim site R codes and actions independent', () => {
      const $ = render(accreditedParams({ site: twoInterimSites }))

      expect($('[data-testid="interim-site-operation-codes-42"]').text()).toBe(
        'R12, R13'
      )
      expect($('[data-testid="interim-site-operation-codes-43"]').text()).toBe(
        'R13'
      )
      expect($('[data-testid="remove-button-interim-site-43"]')).toHaveLength(1)
    })
  })

  // RA-897: a withdrawn interim site, whether added in this application or
  // carried over, is listed apart from the active ones, with a way back.
  describe('withdrawn interim sites', () => {
    const withdrawn = (siteId, siteName) => ({
      ...interimSite({ siteId, siteName }),
      removedAt: '2026-08-14T09:30:00.000Z'
    })

    test('are listed in their own disclosure with a count, apart from the active list', () => {
      const $ = render(
        accreditedParams({
          site: site({
            interimSites: [interimSite()],
            withdrawnInterimSites: [
              withdrawn(51, 'Old Depot'),
              withdrawn(52, 'Older Depot')
            ]
          })
        })
      )

      expect(
        $(
          '[data-testid="withdrawn-interim-sites-disclosure-summary-900001"]'
        ).text()
      ).toContain('Withdrawn interim sites (2)')
      const list = $(
        '[data-testid="withdrawn-interim-sites-disclosure-900001"]'
      )
      expect(
        list.find('[data-testid="withdrawn-interim-site-name-51"]').text()
      ).toContain('Old Depot')
      expect(
        list.find('[data-testid="withdrawn-interim-site-row-52"]')
      ).toHaveLength(1)
      expect(
        $('[data-testid="interim-sites-disclosure-summary-900001"]').text()
      ).toContain('Interim sites (1)')
      expect($('[data-testid="interim-site-row-51"]')).toHaveLength(0)
    })

    test('offer an Add to application button with no Change or Remove', () => {
      const $ = render(
        accreditedParams({
          site: site({
            interimSites: [interimSite()],
            withdrawnInterimSites: [withdrawn(51, 'Old Depot')]
          })
        })
      )

      const button = $('[data-testid="restore-button-interim-site-51"]')
      expect(button.attr('value')).toBe('restoreInterimSite')
      expect(button.text().trim()).toBe('Add to application')
      expect(button.hasClass('govuk-link')).toBe(true)
      expect(button.hasClass('govuk-button')).toBe(false)
      expect($('[data-testid="change-interim-site-51"]')).toHaveLength(0)
      expect($('[data-testid="remove-button-interim-site-51"]')).toHaveLength(0)
    })

    test('send the interim site own id with the Add', () => {
      const $ = render(
        accreditedParams({
          site: site({ withdrawnInterimSites: [withdrawn(51, 'Old Depot')] })
        })
      )

      const form = $('[data-testid="restore-form-interim-site-51"]')
      expect(form.find('input[name="interimSiteId"]').attr('value')).toBe('51')
      expect(form.find('input[name="siteId"]').attr('value')).toBe('900001')
    })

    test('still show "Interim sites (0)" and the add link when every interim site is withdrawn', () => {
      const $ = render(
        accreditedParams({
          site: site({
            interimSites: [],
            withdrawnInterimSites: [withdrawn(51, 'Old Depot')]
          })
        })
      )

      expect(
        $('[data-testid="interim-sites-disclosure-summary-900001"]').text()
      ).toContain('Interim sites (0)')
      expect($('[data-testid="add-interim-site-900001"]')).toHaveLength(1)
      expect(
        $('[data-testid="withdrawn-interim-sites-disclosure-900001"]')
      ).toHaveLength(1)
    })

    test('render no disclosure when nothing is withdrawn', () => {
      const $ = render(
        accreditedParams({ site: site({ interimSites: [interimSite()] }) })
      )

      expect(
        $('[data-testid="withdrawn-interim-sites-disclosure-900001"]')
      ).toHaveLength(0)
      expect($.text()).not.toContain('Withdrawn interim sites')
    })

    test('offer no Add when the section is read-only', () => {
      const $ = render(
        accreditedParams({
          readOnly: true,
          site: site({ withdrawnInterimSites: [withdrawn(51, 'Old Depot')] })
        })
      )

      expect($('[data-testid="restore-button-interim-site-51"]')).toHaveLength(
        0
      )
    })
  })

  describe('the add interim site link', () => {
    test('is shown when the ORS may take another interim site', () => {
      const $ = render(
        accreditedParams({ site: site({ interimSites: [interimSite()] }) })
      )

      expect($('[data-testid="add-interim-site-900001"]').attr('href')).toBe(
        '/interim/add/900001'
      )
    })

    test('is not shown without a URL', () => {
      const $ = render(
        accreditedParams({
          site: site({
            interimSites: [interimSite()],
            addInterimSiteUrl: null
          })
        })
      )

      expect($('[data-testid="add-interim-site-900001"]')).toHaveLength(0)
    })
  })

  describe('the Incomplete tag', () => {
    test('is shown beside the name of a site that is missing details', () => {
      const $ = render(accreditedParams({ site: site({ incomplete: true }) }))

      const tag = $('[data-testid="accredited-site-incomplete-900001"]')
      expect(tag).toHaveLength(1)
      expect(tag.text()).toBe('Incomplete')
      expect(tag.hasClass('govuk-tag')).toBe(true)
      expect($('[data-testid="accredited-site-name-900001"]').text()).toContain(
        'Site Alpha'
      )
    })

    test('is not shown for a complete site', () => {
      const $ = render(accreditedParams({ site: site({ incomplete: false }) }))

      expect(
        $('[data-testid="accredited-site-incomplete-900001"]')
      ).toHaveLength(0)
    })

    test('is not shown when the controller did not assess the site', () => {
      const $ = render(accreditedParams())

      expect(
        $('[data-testid="accredited-site-incomplete-900001"]')
      ).toHaveLength(0)
    })

    test('still shows on a read-only page, where there are no actions', () => {
      const $ = render(
        accreditedParams({ site: site({ incomplete: true }), readOnly: true })
      )

      expect(
        $('[data-testid="accredited-site-incomplete-900001"]')
      ).toHaveLength(1)
    })
  })

  describe('BES evidence', () => {
    const besFiles = [
      {
        filename: 'a.pdf',
        startDate: '01/01/2026',
        endDate: '',
        rejected: false
      },
      {
        filename: 'b.pdf',
        startDate: '02/01/2026',
        endDate: '',
        rejected: true
      }
    ]

    test('shows Evidence needed beside Change when evidence is required and missing', () => {
      const $ = render(
        accreditedParams({
          site: site({ besRequired: true, besNeeded: true })
        })
      )

      expect(
        $('[data-testid="accredited-site-bes-needed-900001"]').text()
      ).toBe('Evidence needed')
    })

    test.each([
      ['evidence is complete', { besRequired: true, besNeeded: false }],
      ['evidence is not required', { besRequired: false, besNeeded: false }]
    ])('shows no tag when %s', (_, flags) => {
      const $ = render(accreditedParams({ site: site(flags) }))

      expect(
        $('[data-testid="accredited-site-bes-needed-900001"]')
      ).toHaveLength(0)
    })

    test('lists the files read-only, flagging a rejected one', () => {
      const $ = render(
        accreditedParams({ site: site({ besFiles }), readOnly: true })
      )

      expect(
        $('[data-testid="accredited-site-bes-disclosure-900001"]')
      ).toHaveLength(1)
      expect(
        $('[data-testid="accredited-site-bes-file-900001-0"]').text()
      ).toContain('a.pdf')
      expect(
        $('[data-testid="accredited-site-bes-file-900001-1"]').text()
      ).toContain('Rejected')
    })

    test('does not list the files when the page is editable', () => {
      const $ = render(accreditedParams({ site: site({ besFiles }) }))

      expect(
        $('[data-testid="accredited-site-bes-disclosure-900001"]')
      ).toHaveLength(0)
    })
  })
})
