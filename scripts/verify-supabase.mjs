import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'

const url = process.env.VITE_SUPABASE_URL
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY
if (!url || !key) throw new Error('Set VITE_SUPABASE_URL and a publishable/anon key in .env.local first.')

function makeGuest() {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function check(result, label) {
  if (result.error) throw new Error(`${label}: ${result.error.message}`)
  return result.data
}

const first = makeGuest()
const second = makeGuest()
let decisionId
const temporaryDecisionIds = []

try {
  await check(await first.auth.signInAnonymously(), 'First anonymous sign-in')
  await check(await second.auth.signInAnonymously(), 'Second anonymous sign-in')
  decisionId = await check(await first.rpc('create_decision', {
    p_title: `SplitDecision integration ${new Date().toISOString()}`,
    p_description: 'Temporary automated integration test',
    p_category: 'Custom',
    p_options: ['Option Alpha', 'Option Beta', 'Option Gamma'],
    p_deadline: null,
  }), 'Create temporary room')
  temporaryDecisionIds.push(decisionId)

  const firstParticipant = await check(await first.rpc('join_decision', { p_decision_id: decisionId, p_display_name: 'Integration One' }), 'First guest joins')
  await check(await second.rpc('join_decision', { p_decision_id: decisionId, p_display_name: 'Integration Two' }), 'Second guest joins')

  const optionList = await optionIds(first, decisionId)
  await check(await first.rpc('save_preferences', { p_decision_id: decisionId, p_rankings: [
    { option_id: optionList[0], rank: 1, is_dealbreaker: false, gap_strength: 5 },
    { option_id: optionList[1], rank: 2, is_dealbreaker: false, gap_strength: 1 },
    { option_id: optionList[2], rank: 3, is_dealbreaker: true, gap_strength: null },
  ] }), 'First guest submits preferences')

  const hiddenBeforeSubmit = await check(await second.from('participant_preferences').select('option_id, rank'), 'Check private rankings before second submission')
  assert.equal(hiddenBeforeSubmit.length, 0, 'The second guest must not read the first guest’s ranking rows')

  await check(await second.rpc('save_preferences', { p_decision_id: decisionId, p_rankings: [
    { option_id: optionList[2], rank: 1, is_dealbreaker: false, gap_strength: 1 },
    { option_id: optionList[1], rank: 2, is_dealbreaker: false, gap_strength: 5 },
    { option_id: optionList[0], rank: 3, is_dealbreaker: false, gap_strength: null },
  ] }), 'Second guest submits preferences')

  const room = await check(await second.rpc('get_decision_room', { p_decision_id: decisionId }), 'Read shared room aggregate')
  assert.equal(room.participantCount, 2)
  assert.equal(room.submittedCount, 2)
  assert.equal(room.ownPreference.participantName, 'Integration Two')
  assert.deepEqual(room.ownPreference.ranking, ['Option Gamma', 'Option Beta', 'Option Alpha'])
  assert.deepEqual(room.ownPreference.gapStrengths, [1, 5])
  assert.equal(room.isOwner, false)
  assert.equal(room.results.find((item) => item.option === 'Option Beta').feasible, true)
  assert.equal(room.results.find((item) => item.option === 'Option Gamma').feasible, false)
  assert.equal(room.results.find((item) => item.option === 'Option Beta').average, 50)
  assert.ok(Math.abs(room.results.find((item) => item.option === 'Option Beta').minimum - (100 / 6)) < 0.01)
  assert.equal(Object.hasOwn(room, 'preferences'), false, 'Room RPC must not expose a per-participant preference list')
  assert.equal(room.participants.find((item) => item.id === firstParticipant.id).hasSubmitted, true)

  const visibleRows = await check(await second.from('participant_preferences').select('option_id, rank, gap_strength'), 'Read own preference rows')
  assert.equal(visibleRows.length, 3)

  const attemptedEdit = await second.from('participant_preferences').update({ rank: 1 })
    .eq('participant_id', firstParticipant.id).eq('option_id', optionList[0])
  assert.ok(attemptedEdit.error, 'A guest must not be able to update another guest’s preference rows')

  const nonOwnerFinalize = await second.rpc('finalize_decision', { p_decision_id: decisionId })
  assert.ok(nonOwnerFinalize.error, 'A participant who did not create the room must not finalize it')
  await check(await first.rpc('finalize_decision', { p_decision_id: decisionId }), 'Creator finalizes the room')
  const closedRoom = await check(await second.rpc('get_decision_room', { p_decision_id: decisionId }), 'Read finalized room')
  assert.equal(closedRoom.status, 'finalized')
  assert.equal(closedRoom.votingClosed, true)
  const lateSubmission = await second.rpc('save_preferences', { p_decision_id: decisionId, p_rankings: [
    { option_id: optionList[0], rank: 1, is_dealbreaker: false, gap_strength: 3 },
    { option_id: optionList[1], rank: 2, is_dealbreaker: false, gap_strength: 3 },
    { option_id: optionList[2], rank: 3, is_dealbreaker: false, gap_strength: null },
  ] })
  assert.ok(lateSubmission.error, 'Participants cannot submit changes after finalization')

  const deadlineAt = new Date(Date.now() + 12000)
  const expiredDecisionId = await check(await first.rpc('create_decision_with_deadline', {
    p_title: `SplitDecision deadline integration ${new Date().toISOString()}`,
    p_description: 'Temporary automated deadline test',
    p_category: 'Custom',
    p_options: ['Before Deadline A', 'Before Deadline B'],
    p_deadline: deadlineAt.toISOString().slice(0, 10),
    p_deadline_at: deadlineAt.toISOString(),
  }), 'Create deadline test room')
  temporaryDecisionIds.push(expiredDecisionId)
  const expirationParticipant = await check(await first.rpc('join_decision', {
    p_decision_id: expiredDecisionId, p_display_name: 'Deadline Owner',
  }), 'Join deadline test room before cutoff')
  const deadlineOptions = await optionIds(first, expiredDecisionId)
  await check(await first.rpc('save_preferences', { p_decision_id: expiredDecisionId, p_rankings: [
    { option_id: deadlineOptions[0], rank: 1, is_dealbreaker: false, gap_strength: 3 },
    { option_id: deadlineOptions[1], rank: 2, is_dealbreaker: false, gap_strength: null },
  ] }), 'Submit before deadline')
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, deadlineAt.getTime() - Date.now() + 500)))
  const expiredSave = await first.rpc('save_preferences', { p_decision_id: expiredDecisionId, p_rankings: [
    { option_id: deadlineOptions[0], rank: 2, is_dealbreaker: false, gap_strength: 3 },
    { option_id: deadlineOptions[1], rank: 1, is_dealbreaker: false, gap_strength: null },
  ] })
  assert.ok(expiredSave.error, 'An expired room must reject preference changes at the database level')
  const expiredJoin = await second.rpc('join_decision', { p_decision_id: expiredDecisionId, p_display_name: 'Late Guest' })
  assert.ok(expiredJoin.error, 'An expired room must reject new participants at the database level')
  assert.ok(expirationParticipant.id, 'The pre-deadline participant was retained after closure')

  console.log('PASS: weighted preference gaps, aggregate scoring, RLS, creator-only finalization, and both finalized/expired room guards worked at the database level.')
} finally {
  for (const temporaryId of temporaryDecisionIds) {
    const cleanup = await first.rpc('delete_own_decision', { p_decision_id: temporaryId })
    if (cleanup.error) console.error(`Temporary room cleanup failed: ${cleanup.error.message}`)
  }
  await first.auth.signOut()
  await second.auth.signOut()
}

async function optionIds(client, id) {
  const room = await check(await client.rpc('get_decision_room', { p_decision_id: id }), 'Read options')
  return room.options.sort((a, b) => a.position - b.position).map((option) => option.id)
}
