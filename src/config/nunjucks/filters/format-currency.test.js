import { formatCurrency } from './format-currency.js'

describe('#formatCurrency', () => {
  describe('With defaults', () => {
    test('Currency should be in expected format', () => {
      expect(formatCurrency('20000000')).toBe('£20,000,000.00')
    })

    test('always shows the pence, including on whole pounds', () => {
      expect(formatCurrency(328)).toBe('£328.00')
      expect(formatCurrency(0)).toBe('£0.00')
      expect(formatCurrency(984.5)).toBe('£984.50')
    })
  })

  describe('With Currency attributes', () => {
    test('Currency should be in provided format', () => {
      expect(formatCurrency('5500000', 'en-US', 'USD')).toBe('$5,500,000.00')
    })
  })
})
