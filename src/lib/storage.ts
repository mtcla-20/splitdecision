import type { Category, Decision, Participant, ParticipantPreference } from '../types'

const STORAGE_KEY = 'splitdecision:v1:decisions'

/** Storage boundary for Phase 1. Replace this adapter with Supabase in Phase 2. */
export interface DecisionRepository {
  list(): Decision[]
  get(id: string): Decision | undefined
  create(input: { title: string; description: string; category: Category; options: string[]; deadline: string }): Decision
  join(id: string, name: string): Participant | undefined
  submitPreference(id: string, preference: ParticipantPreference): Decision | undefined
}

const demo: Decision = {
  id: 'dinner-demo', title: 'Where should our group go for dinner?',
  description: 'A Friday dinner that works for everyone. Weighing great food against everyone’s must-haves.',
  category: 'Dining', options: ['Italian restaurant', 'Mexican restaurant', 'Thai restaurant', 'Mediterranean restaurant'],
  deadline: '', status: 'open', createdAt: new Date('2026-12-01T12:00:00Z').toISOString(),
  participants: [
    { id: 'demo-1', name: 'Alex', joinedAt: '' }, { id: 'demo-2', name: 'Jamie', joinedAt: '' },
    { id: 'demo-3', name: 'Riley', joinedAt: '' }, { id: 'demo-4', name: 'Sam', joinedAt: '' },
    { id: 'demo-5', name: 'Taylor', joinedAt: '' },
  ],
  preferences: [
    { participantId: 'demo-1', participantName: 'Alex', ranking: ['Italian restaurant', 'Mediterranean restaurant', 'Thai restaurant', 'Mexican restaurant'], dealbreakers: ['Thai restaurant'], submittedAt: '' },
    { participantId: 'demo-2', participantName: 'Jamie', ranking: ['Mexican restaurant', 'Mediterranean restaurant', 'Thai restaurant', 'Italian restaurant'], dealbreakers: [], submittedAt: '' },
    { participantId: 'demo-3', participantName: 'Riley', ranking: ['Thai restaurant', 'Mediterranean restaurant', 'Italian restaurant', 'Mexican restaurant'], dealbreakers: ['Mexican restaurant'], submittedAt: '' },
    { participantId: 'demo-4', participantName: 'Sam', ranking: ['Italian restaurant', 'Mediterranean restaurant', 'Mexican restaurant', 'Thai restaurant'], dealbreakers: [], submittedAt: '' },
    { participantId: 'demo-5', participantName: 'Taylor', ranking: ['Mexican restaurant', 'Mediterranean restaurant', 'Italian restaurant', 'Thai restaurant'], dealbreakers: [], submittedAt: '' },
  ],
}

function read(): Decision[] {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    const decisions = saved ? JSON.parse(saved) as Decision[] : []
    return decisions.some((d) => d.id === demo.id) ? decisions : [demo, ...decisions]
  } catch { return [demo] }
}

function write(decisions: Decision[]) { localStorage.setItem(STORAGE_KEY, JSON.stringify(decisions)) }

export const localDecisionRepository: DecisionRepository = {
  list: read,
  get: (id) => read().find((decision) => decision.id === id),
  create(input) {
    const decision: Decision = { ...input, id: crypto.randomUUID(), status: 'open', createdAt: new Date().toISOString(), participants: [], preferences: [] }
    write([decision, ...read()])
    return decision
  },
  join(id, name) {
    const decisions = read()
    const decision = decisions.find((item) => item.id === id)
    if (!decision) return undefined
    const existing = decision.participants.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase())
    if (existing) return existing
    const participant = { id: crypto.randomUUID(), name: name.trim(), joinedAt: new Date().toISOString() }
    decision.participants.push(participant)
    write(decisions)
    return participant
  },
  submitPreference(id, preference) {
    const decisions = read()
    const decision = decisions.find((item) => item.id === id)
    if (!decision) return undefined
    const safePreference = { ...preference, ranking: [...new Set(preference.ranking.filter((option) => decision.options.includes(option)))], dealbreakers: decision.options.filter((option) => preference.dealbreakers.includes(option)) }
    const existing = decision.preferences.findIndex((item) => item.participantId === preference.participantId)
    if (existing >= 0) decision.preferences[existing] = safePreference
    else decision.preferences.push(safePreference)
    write(decisions)
    return decision
  },
}
