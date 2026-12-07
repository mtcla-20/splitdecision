import type { AggregateOption, DecisionResult, ParticipantPreference } from '../types'

/** Pure, deterministic 75% average satisfaction + 25% minimum satisfaction. */
export function calculateRecommendation(
  options: string[],
  preferences: ParticipantPreference[],
): DecisionResult {
  if (options.length < 2 || preferences.length === 0) {
    return { recommendation: null, rankings: [], excludedOptions: [], participantCount: preferences.length }
  }

  const scores = preferences.map((preference) => {
    const ranking = [...new Set(preference.ranking.filter((option) => options.includes(option)))]
    const suppliedGaps = preference.gapStrengths
    const validGaps = ranking.length === options.length
      && suppliedGaps?.length === ranking.length - 1
      && suppliedGaps.every((gap) => Number.isInteger(gap) && gap >= 1 && gap <= 5)
    const gaps = validGaps ? suppliedGaps : Array.from({ length: Math.max(ranking.length - 1, 0) }, () => 1)
    const totalGap = gaps.reduce((sum, gap) => sum + gap, 0)
    return new Map(options.map((option) => {
      const rank = ranking.indexOf(option)
      if (validGaps && rank >= 0) {
        const remainingGap = gaps.slice(rank).reduce((sum, gap) => sum + gap, 0)
        return [option, totalGap ? 100 * remainingGap / totalGap : 0]
      }
      const effectiveRank = rank < 0 ? options.length - 1 : rank
      return [option, options.length < 2 ? 0 : 100 * (options.length - 1 - effectiveRank) / (options.length - 1)]
    }))
  })
  const excludedOptions = options.filter((option) => preferences.some((p) => p.dealbreakers.includes(option)))
  const rankings = options.map((option) => {
    const values = scores.map((score) => score.get(option) ?? 0)
    const average = values.reduce((sum, value) => sum + value, 0) / values.length
    const minimum = Math.min(...values)
    const maximum = Math.max(...values)
    return {
      option,
      feasible: !excludedOptions.includes(option),
      average,
      minimum,
      maximum,
      spread: maximum - minimum,
      finalScore: 0.75 * average + 0.25 * minimum,
    }
  }).sort((a, b) => Number(b.feasible) - Number(a.feasible) || b.finalScore - a.finalScore || b.minimum - a.minimum || b.average - a.average || options.indexOf(a.option) - options.indexOf(b.option))

  return {
    recommendation: rankings.find((item) => item.feasible) ?? null,
    rankings,
    excludedOptions,
    participantCount: preferences.length,
  }
}

/** Rank already-aggregated private database results without receiving other guests' rankings. */
export function calculateAggregateRecommendation(
  aggregates: AggregateOption[],
  participantCount: number,
): DecisionResult {
  if (!aggregates.length || participantCount === 0) {
    return { recommendation: null, rankings: [], excludedOptions: [], participantCount }
  }
  const rankings = aggregates.map((item) => ({
    ...item,
    finalScore: 0.75 * item.average + 0.25 * item.minimum,
  })).sort((a, b) => Number(b.feasible) - Number(a.feasible)
    || b.finalScore - a.finalScore
    || b.minimum - a.minimum
    || b.average - a.average
    || a.position - b.position)
  return {
    recommendation: rankings.find((item) => item.feasible) ?? null,
    rankings,
    excludedOptions: rankings.filter((item) => !item.feasible).map((item) => item.option),
    participantCount,
  }
}
