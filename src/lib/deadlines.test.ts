import { describe, expect, it } from 'vitest'
import { deadlineTimestampForLocalDate } from './deadlines'

describe('decision deadlines', () => {
  it('converts a selected local calendar date to its final millisecond', () => {
    const expected = new Date(2026, 11, 7, 23, 59, 59, 999).toISOString()
    expect(deadlineTimestampForLocalDate('2026-12-07')).toBe(expected)
  })

  it('leaves optional deadlines empty and rejects malformed dates', () => {
    expect(deadlineTimestampForLocalDate('')).toBeNull()
    expect(() => deadlineTimestampForLocalDate('not-a-date')).toThrow('Choose a valid decision deadline.')
  })
})
