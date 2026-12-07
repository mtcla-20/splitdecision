export type Category = 'Dining' | 'Travel' | 'Activities' | 'Custom'
export type DecisionStatus = 'open' | 'finalized'

export interface ParticipantPreference {
  participantId: string
  participantName: string
  ranking: string[]
  dealbreakers: string[]
  submittedAt: string
}

export interface Participant {
  id: string
  name: string
  joinedAt: string
  hasSubmitted?: boolean
  isYou?: boolean
}

export interface Decision {
  id: string
  title: string
  description: string
  category: Category
  options: string[]
  deadline: string
  status: DecisionStatus
  createdAt: string
  optionIds: string[]
  participantCountSubmitted: number
  aggregateResults: AggregateOption[]
  isDemo?: boolean
  participants: Participant[]
  /** The current guest's own preference only; other guests' rankings never reach the client. */
  preferences: ParticipantPreference[]
}

export interface AggregateOption {
  optionId: string
  option: string
  position: number
  feasible: boolean
  average: number
  minimum: number
  maximum: number
  spread: number
}

export interface OptionResult {
  option: string
  feasible: boolean
  average: number
  minimum: number
  maximum: number
  spread: number
  finalScore: number
}

export interface DecisionResult {
  recommendation: OptionResult | null
  rankings: OptionResult[]
  excludedOptions: string[]
  participantCount: number
}
