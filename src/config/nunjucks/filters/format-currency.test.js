import { formatCurrency, formatPounds } from './format-currency.js'

describe('#formatCurrency', () => {
  describe('With defaults', () => {
    test('Currency should be in expected format', () => {
      expect(formatCurrency('20000000')).toBe('£20,000,000.00')
    })
  })

  describe('With Currency attributes', () => {
    test('Currency should be in provided format', () => {
      expect(formatCurrency('5500000', 'en-US', 'USD')).toBe('$5,500,000.00')
    })
  })
})

describe('#formatPounds', () => {
  test('drops the pence from whole pounds', () => {
    expect(formatPounds(984)).toBe('£984')
    expect(formatPounds(6560)).toBe('£6,560')
    expect(formatPounds(0)).toBe('£0')
  })

  test('keeps any pence', () => {
    expect(formatPounds(984.5)).toBe('£984.50')
  })
})
