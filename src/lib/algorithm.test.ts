import { describe, expect, it } from 'vitest'
import { calculateAggregateRecommendation, calculateRecommendation } from './algorithm'
import type { ParticipantPreference } from '../types'

const options = ['A', 'B', 'C']
function p(id: string, ranking: string[], dealbreakers: string[] = []): ParticipantPreference {
  return { participantId: id, participantName: id, ranking, dealbreakers, submittedAt: 'now' }
}

describe('calculateRecommendation', () => {
  it('finds unanimous preferences', () => {
    const result = calculateRecommendation(options, [p('1', ['A','B','C']), p('2', ['A','B','C'])])
    expect(result.recommendation?.option).toBe('A')
    expect(result.recommendation?.average).toBe(100)
    expect(result.recommendation?.minimum).toBe(100)
  })

  it('balances conflicting rankings instead of counting only first places', () => {
    const four = ['A','B','C','D']
    const result = calculateRecommendation(four, [p('1',['A','B','C','D']), p('2',['A','B','C','D']), p('3',['D','B','A','C'])])
    expect(result.recommendation?.option).toBe('B')
    expect(result.rankings.find((item) => item.option === 'A')?.average).toBeCloseTo(77.78, 1)
  })

  it('uses minimum satisfaction to break score ties, then stable option order', () => {
    const result = calculateRecommendation(options, [p('1',['A','B','C']), p('2',['A','B','C']), p('3',['B','C','A'])])
    expect(result.rankings[0].option).toBe('B')
    const tied = calculateRecommendation(['A','B'], [p('1',['A','B']), p('2',['B','A'])])
    expect(tied.rankings[0].option).toBe('A')
    expect(tied.rankings[0].finalScore).toBe(tied.rankings[1].finalScore)
  })

  it('handles one participant and returns normalized rank scores', () => {
    const result = calculateRecommendation(options, [p('solo',['C','B','A'])])
    expect(result.recommendation?.option).toBe('C')
    expect(Object.fromEntries(result.rankings.map((item) => [item.option, item.average]))).toEqual({ C: 100, B: 50, A: 0 })
  })

  it('excludes options marked as dealbreakers by any participant', () => {
    const result = calculateRecommendation(options, [p('1',['A','B','C'],['A']), p('2',['A','B','C'])])
    expect(result.excludedOptions).toEqual(['A'])
    expect(result.recommendation?.option).toBe('B')
    expect(result.rankings.find((item) => item.option === 'A')?.feasible).toBe(false)
  })

  it('reports no feasible recommendation when all options are excluded', () => {
    const result = calculateRecommendation(options, [p('1',['A','B','C'],options)])
    expect(result.recommendation).toBeNull()
    expect(result.excludedOptions).toEqual(options)
  })

  it('handles absent preferences and invalid or partial rankings deterministically', () => {
    expect(calculateRecommendation(options, []).recommendation).toBeNull()
    const result = calculateRecommendation(options, [p('1',['A','unknown'])])
    expect(result.recommendation?.option).toBe('A')
    expect(result.rankings.find((item) => item.option === 'B')?.average).toBe(0)
  })

  it('preserves linear rank scores when all preference gaps are equal', () => {
    const result = calculateRecommendation(options, [
      { ...p('1', ['A', 'B', 'C']), gapStrengths: [4, 4] },
    ])
    expect(Object.fromEntries(result.rankings.map((item) => [item.option, item.average]))).toEqual({ A: 100, B: 50, C: 0 })
  })

  it('gives more score separation to choices with stronger adjacent preference gaps', () => {
    const result = calculateRecommendation(options, [
      { ...p('1', ['A', 'B', 'C']), gapStrengths: [5, 1] },
    ])
    expect(result.rankings.find((item) => item.option === 'A')?.average).toBeCloseTo(100)
    expect(result.rankings.find((item) => item.option === 'B')?.average).toBeCloseTo(16.67, 1)
    expect(result.rankings.find((item) => item.option === 'C')?.average).toBe(0)
  })

  it('ranks aggregate-only results with the same fairness formula and tie rules', () => {
    const result = calculateAggregateRecommendation([
      { optionId: 'a', option: 'A', position: 0, feasible: true, average: 80, minimum: 20, maximum: 100, spread: 80 },
      { optionId: 'b', option: 'B', position: 1, feasible: true, average: 70, minimum: 50, maximum: 90, spread: 40 },
      { optionId: 'c', option: 'C', position: 2, feasible: false, average: 90, minimum: 90, maximum: 90, spread: 0 },
    ], 3)
    expect(result.recommendation?.option).toBe('B')
    expect(result.rankings[0].finalScore).toBe(65)
    expect(result.excludedOptions).toEqual(['C'])
  })
})
