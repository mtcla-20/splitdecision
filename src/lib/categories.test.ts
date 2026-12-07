import { describe, expect, it } from 'vitest'
import { categorySetup } from './categories'

describe('category setup guidance', () => {
  it('provides contextual prompts and editable suggestions for each standard category', () => {
    for (const category of ['Dining', 'Travel', 'Activities'] as const) {
      expect(categorySetup[category].titlePlaceholder).not.toBe(categorySetup.Custom.titlePlaceholder)
      expect(categorySetup[category].guidance.length).toBeGreaterThan(20)
      expect(categorySetup[category].suggestions.length).toBeGreaterThanOrEqual(3)
    }
  })

  it('keeps custom decisions open-ended without imposing starter options', () => {
    expect(categorySetup.Custom.suggestions).toEqual([])
    expect(categorySetup.Custom.guidance).toContain('any question')
  })
})
