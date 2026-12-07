import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localDecisionRepository } from './storage'

function fakeStorage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key), clear: () => values.clear() }
}

describe('local decision repository', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', fakeStorage()); vi.stubGlobal('crypto', { randomUUID: () => `id-${Math.random()}` }) })

  it('seeds the demonstration room and saves new decisions', () => {
    const decision = localDecisionRepository.create({ title: 'Choose a park', description: '', category: 'Activities', options: ['Lake','Garden'], deadline: '' })
    expect(localDecisionRepository.get(decision.id)?.title).toBe('Choose a park')
    expect(localDecisionRepository.list().some((item) => item.id === 'dinner-demo')).toBe(true)
  })

  it('lets participants join at different times and update an existing submission', () => {
    const decision = localDecisionRepository.create({ title: 'Choose a park', description: '', category: 'Activities', options: ['Lake','Garden'], deadline: '' })
    const first = localDecisionRepository.join(decision.id, 'Morgan')!
    const second = localDecisionRepository.join(decision.id, 'Casey')!
    const earlier = new Date(Date.now() - 1000).toISOString()
    localDecisionRepository.submitPreference(decision.id, { participantId: first.id, participantName: first.name, ranking: ['Lake','Garden'], dealbreakers: [], submittedAt: earlier })
    localDecisionRepository.submitPreference(decision.id, { participantId: second.id, participantName: second.name, ranking: ['Garden','Lake'], dealbreakers: [], submittedAt: new Date().toISOString() })
    localDecisionRepository.submitPreference(decision.id, { participantId: first.id, participantName: first.name, ranking: ['Garden','Lake'], dealbreakers: ['Lake'], submittedAt: new Date().toISOString() })
    const saved = localDecisionRepository.get(decision.id)!
    expect(saved.participants).toHaveLength(2)
    expect(saved.preferences).toHaveLength(2)
    expect(saved.preferences.find((p) => p.participantId === first.id)?.dealbreakers).toEqual(['Lake'])
    expect(saved.preferences.find((p) => p.participantId === first.id)?.ranking).toEqual(['Garden','Lake'])
  })
})
