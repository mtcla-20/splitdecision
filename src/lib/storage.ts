import type { RealtimeChannel } from '@supabase/supabase-js'
import type { Category, Decision, Participant, ParticipantPreference } from '../types'
import { deadlineTimestampForLocalDate } from './deadlines'
import { getSupabase } from './supabase'

/** Async persistence boundary. Phase 2 uses PostgreSQL; the recommendation code stays independent. */
export interface DecisionRepository {
  list(): Promise<Decision[]>
  get(id: string): Promise<Decision | undefined>
  create(input: { title: string; description: string; category: Category; options: string[]; deadline: string }): Promise<Decision>
  join(id: string, name: string): Promise<Participant>
  submitPreference(id: string, preference: ParticipantPreference): Promise<Decision>
  finalize(id: string): Promise<Decision>
  subscribe(id: string, onChange: () => void): () => void
}

interface RoomPayload {
  id: string
  title: string
  description: string
  category: Category
  deadline: string | null
  deadlineAt: string | null
  votingClosed: boolean
  finalizedAt: string | null
  isOwner: boolean
  status: Decision['status']
  createdAt: string
  isDemo?: boolean
  options: { id: string; label: string; position: number }[]
  participants: Participant[]
  participantCount?: number
  submittedCount: number
  ownPreference: ParticipantPreference | null
  results: Decision['aggregateResults']
}

let authPromise: Promise<void> | undefined

async function ensureGuest() {
  const client = getSupabase()
  const { data, error } = await client.auth.getSession()
  if (error) throw error
  if (data.session?.user.is_anonymous) return
  if (!authPromise) {
    authPromise = client.auth.signInAnonymously().then(({ error: signInError }) => {
      if (signInError) throw signInError
    }).finally(() => { authPromise = undefined })
  }
  await authPromise
}

function mapRoom(payload: RoomPayload): Decision {
  const options = [...payload.options].sort((a, b) => a.position - b.position)
  return {
    id: payload.id,
    title: payload.title,
    description: payload.description,
    category: payload.category,
    deadline: payload.deadline ?? '',
    deadlineAt: payload.deadlineAt,
    votingClosed: payload.votingClosed,
    finalizedAt: payload.finalizedAt,
    isOwner: payload.isOwner,
    status: payload.status,
    createdAt: payload.createdAt,
    optionIds: options.map((option) => option.id),
    options: options.map((option) => option.label),
    participantCountSubmitted: payload.submittedCount,
    aggregateResults: payload.results ?? [],
    isDemo: payload.isDemo,
    participants: payload.participants ?? [],
    preferences: payload.ownPreference ? [payload.ownPreference] : [],
  }
}

async function getRoom(id: string): Promise<Decision | undefined> {
  await ensureGuest()
  const { data, error } = await getSupabase().rpc('get_decision_room', { p_decision_id: id })
  if (error) throw error
  return data ? mapRoom(data as unknown as RoomPayload) : undefined
}

export const supabaseDecisionRepository: DecisionRepository = {
  async list() {
    await ensureGuest()
    const { data, error } = await getSupabase().rpc('list_my_decisions')
    if (error) throw error
    return ((data ?? []) as unknown as RoomPayload[]).map(mapRoom)
  },
  get: getRoom,
  async create(input) {
    await ensureGuest()
    const { data, error } = await getSupabase().rpc('create_decision_with_deadline', {
      p_title: input.title,
      p_description: input.description,
      p_category: input.category,
      p_options: input.options,
      p_deadline: input.deadline || null,
      p_deadline_at: deadlineTimestampForLocalDate(input.deadline),
    })
    if (error) throw error
    const room = await getRoom(data as string)
    if (!room) throw new Error('The decision was created, but could not be loaded. Refresh this page.')
    return room
  },
  async join(id, name) {
    await ensureGuest()
    const { data, error } = await getSupabase().rpc('join_decision', { p_decision_id: id, p_display_name: name })
    if (error) throw error
    return data as unknown as Participant
  },
  async submitPreference(id, preference) {
    await ensureGuest()
    const room = await getRoom(id)
    if (!room || !room.preferences.length && !room.participants.some((participant) => participant.isYou)) {
      throw new Error('Join this room before submitting preferences.')
    }
    const items = preference.ranking.map((label, index) => {
      const optionIndex = room.options.indexOf(label)
      return {
        option_id: room.optionIds[optionIndex],
        rank: index + 1,
        is_dealbreaker: preference.dealbreakers.includes(label),
        gap_strength: index < preference.ranking.length - 1 ? preference.gapStrengths?.[index] ?? 3 : null,
      }
    })
    const { error } = await getSupabase().rpc('save_preferences', { p_decision_id: id, p_rankings: items })
    if (error) throw error
    const updated = await getRoom(id)
    if (!updated) throw new Error('Could not refresh this decision after saving.')
    return updated
  },
  async finalize(id) {
    await ensureGuest()
    const { error } = await getSupabase().rpc('finalize_decision', { p_decision_id: id })
    if (error) throw error
    const room = await getRoom(id)
    if (!room) throw new Error('Could not refresh this decision after finalizing.')
    return room
  },
  subscribe(id, onChange) {
    let active = true
    let channel: RealtimeChannel | undefined
    let fetching = false
    const refresh = async () => {
      if (!active || fetching) return
      fetching = true
      try { await getRoom(id); if (active) onChange() } catch { /* polling retries transient network/RLS errors */ }
      finally { fetching = false }
    }
    void ensureGuest().then(() => {
      if (!active) return
      channel = getSupabase().channel(`room:${id}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'room_events', filter: `decision_id=eq.${id}` }, () => { void refresh() })
        .subscribe()
    }).catch(() => { /* polling remains available after transient auth/network errors */ })
    const interval = window.setInterval(() => { void refresh() }, 8000)
    return () => {
      active = false
      window.clearInterval(interval)
      if (channel) void getSupabase().removeChannel(channel)
    }
  },
}
