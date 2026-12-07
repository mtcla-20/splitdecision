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
  participants: Participant[]
  preferences: ParticipantPreference[]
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
