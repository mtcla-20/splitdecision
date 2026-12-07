import { beforeEach, describe, expect, it, vi } from 'vitest'
import { supabaseDecisionRepository } from './storage'

const { rpc, getSession, signInAnonymously, channel, removeChannel } = vi.hoisted(() => ({
  rpc: vi.fn(),
  getSession: vi.fn(),
  signInAnonymously: vi.fn(),
  channel: vi.fn(),
  removeChannel: vi.fn(),
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    auth: { getSession, signInAnonymously },
    rpc,
    channel,
    removeChannel,
  }),
}))

function payload(ownPreference: object | null = null) {
  return {
    id: 'room-id', title: 'Dinner', description: '', category: 'Dining', deadline: null,
    status: 'open', createdAt: '2026-12-01T00:00:00Z',
    options: [{ id: 'opt-a', label: 'A', position: 0 }, { id: 'opt-b', label: 'B', position: 1 }],
    participants: [
      { id: 'person-a', name: 'Morgan', joinedAt: '2026-12-01T00:00:00Z', hasSubmitted: true, isYou: true },
      { id: 'person-b', name: 'Casey', joinedAt: '2026-12-01T00:01:00Z', hasSubmitted: true, isYou: false },
    ],
    submittedCount: 2, ownPreference,
    results: [
      { optionId: 'opt-a', option: 'A', position: 0, feasible: true, average: 50, minimum: 0, maximum: 100, spread: 100 },
      { optionId: 'opt-b', option: 'B', position: 1, feasible: false, average: 50, minimum: 0, maximum: 100, spread: 100 },
    ],
  }
}

describe('Supabase decision repository', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getSession.mockResolvedValue({ data: { session: { user: { is_anonymous: true } } }, error: null })
    signInAnonymously.mockResolvedValue({ error: null })
  })

  it('maps aggregate room data while carrying only this guest’s private ranking', async () => {
    rpc.mockResolvedValue({ data: [payload({ participantId: 'person-a', participantName: 'Morgan', ranking: ['B', 'A'], dealbreakers: ['B'], submittedAt: '2026-12-01T00:00:00Z' })], error: null })
    const [room] = await supabaseDecisionRepository.list()
    expect(room.options).toEqual(['A', 'B'])
    expect(room.participants[1].hasSubmitted).toBe(true)
    expect(room.participantCountSubmitted).toBe(2)
    expect(room.preferences).toEqual([expect.objectContaining({ participantId: 'person-a', ranking: ['B', 'A'] })])
    expect(room.preferences.some((preference) => preference.participantId === 'person-b')).toBe(false)
  })

  it('creates a durable anonymous identity when this browser has no guest session yet', async () => {
    getSession.mockResolvedValueOnce({ data: { session: null }, error: null })
    rpc.mockResolvedValueOnce({ data: [], error: null })
    await supabaseDecisionRepository.list()
    expect(signInAnonymously).toHaveBeenCalledOnce()
  })

  it('submits option IDs and ranks through the identity-bound RPC', async () => {
    rpc.mockResolvedValueOnce({ data: payload(), error: null })
    rpc.mockResolvedValueOnce({ data: '2026-12-01T00:00:00Z', error: null })
    rpc.mockResolvedValueOnce({ data: payload({ participantId: 'person-a', participantName: 'Morgan', ranking: ['B', 'A'], dealbreakers: ['B'], submittedAt: '2026-12-01T00:00:00Z' }), error: null })
    await supabaseDecisionRepository.submitPreference('room-id', {
      participantId: 'person-a', participantName: 'Morgan', ranking: ['B', 'A'], dealbreakers: ['B'], submittedAt: '',
    })
    expect(rpc).toHaveBeenNthCalledWith(2, 'save_preferences', {
      p_decision_id: 'room-id',
      p_rankings: [
        { option_id: 'opt-b', rank: 1, is_dealbreaker: true },
        { option_id: 'opt-a', rank: 2, is_dealbreaker: false },
      ],
    })
    expect(rpc.mock.calls[1][1]).not.toHaveProperty('participant_id')
  })
})
