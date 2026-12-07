import type { Category } from '../types'

export const categorySetup: Record<Category, {
  titlePlaceholder: string
  descriptionPlaceholder: string
  guidance: string
  suggestions: string[]
}> = {
  Dining: {
    titlePlaceholder: 'Where should we eat together?',
    descriptionPlaceholder: 'Add budget, dietary needs, or neighborhood details…',
    guidance: 'Compare cuisines, restaurants, or meal plans. Add constraints such as budget or dietary needs in the context.',
    suggestions: ['Italian', 'Mexican', 'Thai', 'Mediterranean'],
  },
  Travel: {
    titlePlaceholder: 'Where should we go?',
    descriptionPlaceholder: 'Add dates, travel time, or budget details…',
    guidance: 'Compare destinations, trip styles, or places to stay. Add dates, travel time, and budget in the context.',
    suggestions: ['Coastal weekend', 'Mountain cabin', 'City break', 'Camping trip'],
  },
  Activities: {
    titlePlaceholder: 'What should we do together?',
    descriptionPlaceholder: 'Add timing, accessibility, or energy-level details…',
    guidance: 'Compare activities or plans. Add timing, accessibility needs, and preferred energy level in the context.',
    suggestions: ['Outdoor hike', 'Museum visit', 'Movie night', 'Game night'],
  },
  Custom: {
    titlePlaceholder: 'What are we deciding?',
    descriptionPlaceholder: 'Add any context that will help everyone compare…',
    guidance: 'Choose any question and add options that fit your group.',
    suggestions: [],
  },
}
