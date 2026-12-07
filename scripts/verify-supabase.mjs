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

  const firstParticipant = await check(await first.rpc('join_decision', { p_decision_id: decisionId, p_display_name: 'Integration One' }), 'First guest joins')
  await check(await second.rpc('join_decision', { p_decision_id: decisionId, p_display_name: 'Integration Two' }), 'Second guest joins')

  const optionList = await optionIds(first, decisionId)
  await check(await first.rpc('save_preferences', { p_decision_id: decisionId, p_rankings: [
    { option_id: optionList[0], rank: 1, is_dealbreaker: false },
    { option_id: optionList[1], rank: 2, is_dealbreaker: false },
    { option_id: optionList[2], rank: 3, is_dealbreaker: true },
  ] }), 'First guest submits preferences')

  const hiddenBeforeSubmit = await check(await second.from('participant_preferences').select('option_id, rank'), 'Check private rankings before second submission')
  assert.equal(hiddenBeforeSubmit.length, 0, 'The second guest must not read the first guest’s ranking rows')

  await check(await second.rpc('save_preferences', { p_decision_id: decisionId, p_rankings: [
    { option_id: optionList[2], rank: 1, is_dealbreaker: false },
    { option_id: optionList[1], rank: 2, is_dealbreaker: false },
    { option_id: optionList[0], rank: 3, is_dealbreaker: false },
  ] }), 'Second guest submits preferences')

  const room = await check(await second.rpc('get_decision_room', { p_decision_id: decisionId }), 'Read shared room aggregate')
  assert.equal(room.participantCount, 2)
  assert.equal(room.submittedCount, 2)
  assert.equal(room.ownPreference.participantName, 'Integration Two')
  assert.deepEqual(room.ownPreference.ranking, ['Option Gamma', 'Option Beta', 'Option Alpha'])
  assert.equal(room.results.find((item) => item.option === 'Option Beta').feasible, true)
  assert.equal(room.results.find((item) => item.option === 'Option Gamma').feasible, false)
  assert.equal(Object.hasOwn(room, 'preferences'), false, 'Room RPC must not expose a per-participant preference list')
  assert.equal(room.participants.find((item) => item.id === firstParticipant.id).hasSubmitted, true)

  const visibleRows = await check(await second.from('participant_preferences').select('option_id, rank'), 'Read own preference rows')
  assert.equal(visibleRows.length, 3)

  const attemptedEdit = await second.from('participant_preferences').update({ rank: 1 }).eq('option_id', optionList[0])
  assert.ok(attemptedEdit.error, 'A guest must not be able to update another guest’s preference rows')

  console.log('PASS: two independent anonymous sessions shared a persistent room; aggregate results synchronized; other rankings remained private; cross-guest edits were rejected.')
} finally {
  if (decisionId) {
    const cleanup = await first.rpc('delete_own_decision', { p_decision_id: decisionId })
    if (cleanup.error) console.error(`Temporary room cleanup failed: ${cleanup.error.message}`)
  }
  await first.auth.signOut()
  await second.auth.signOut()
}

async function optionIds(client, id) {
  const room = await check(await client.rpc('get_decision_room', { p_decision_id: id }), 'Read options')
  return room.options.sort((a, b) => a.position - b.position).map((option) => option.id)
}
