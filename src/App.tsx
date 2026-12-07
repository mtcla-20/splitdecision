import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { BrowserRouter, Link, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { calculateAggregateRecommendation } from './lib/algorithm'
import { categorySetup } from './lib/categories'
import { copyRoomUrl, getRoomUrl, shareRoomUrl } from './lib/roomLinks'
import { supabaseDecisionRepository as repository } from './lib/storage'
import type { Category, Decision, DecisionResult } from './types'
import './App.css'

const categoryIcons: Record<Category, string> = { Dining: '◉', Travel: '⌁', Activities: '✳', Custom: '✦' }
const gapKey = (higher: string, lower: string) => JSON.stringify([higher, lower])
const gapStrengthMap = (ranking: string[], strengths: number[] = []) => Object.fromEntries(
  ranking.slice(0, -1).map((option, index) => [gapKey(option, ranking[index + 1]), strengths[index] ?? 3]),
)

function formatDeadline(deadlineAt: string | null | undefined, legacyDate: string) {
  if (deadlineAt) return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(deadlineAt))
  if (legacyDate) return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${legacyDate}T00:00:00Z`))
  return ''
}

function Header() {
  return <header className="topbar"><Link to="/" className="brand"><span className="brand-mark">s<span>↗</span></span><span>split<span>decision</span></span></Link><div className="top-note"><span className="online-dot"/> Better decisions, together.</div><Link to="/create" className="header-create">New decision <span>＋</span></Link></header>
}

function Home() {
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [loadError, setLoadError] = useState('')
  const navigate = useNavigate()
  const [joinId, setJoinId] = useState('')
  useEffect(() => { let active = true; void repository.list().then((items) => { if (active) setDecisions(items) }).catch((error: Error) => { if (active) setLoadError(error.message) }); return () => { active = false } }, [])
  const submitJoin = (event: FormEvent) => {
    event.preventDefault()
    const raw = joinId.trim()
    const id = raw.includes('/decision/') ? raw.split('/decision/').pop()?.split(/[?#]/)[0] : raw
    if (id) navigate(`/decision/${id}`)
  }
  return <><Header/><main className="home-page">
    <section className="hero-grid"><div className="hero-copy"><div className="eyebrow"><span className="sparkle">✳</span> LESS BACK-AND-FORTH, MORE TOGETHER</div><h1>Big decisions.<br/><em>Better together.</em></h1><p className="hero-text">Get everyone’s real preferences on the table. Find the choice that feels right for the whole group.</p><div className="hero-actions"><Link to="/create" className="button button-dark">Create a decision <span>↗</span></Link><a href="#join" className="text-link">I have a room link <span>↓</span></a></div><div className="avatars-line"><div className="avatar-stack"><span>A</span><span>M</span><span>J</span><span>＋</span></div><small>Good calls happen together</small></div></div>
      <div className="hero-art"><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="note-card card-one"><span className="note-emoji">🍝</span><span>Italian</span><b>Top pick</b></div><div className="note-card card-two"><span className="note-emoji">🥙</span><span>Mediterranean</span><b>Everyone’s good</b></div><div className="hero-center"><span>✳</span><div>good things<br/>happen when<br/><i>we decide</i></div></div><div className="tiny-asterisk">✳</div><div className="art-caption">A little less “I don’t mind.”<br/><b>A lot more “that sounds great.”</b></div></div></section>
    <section className="how-section"><div><div className="eyebrow">A BETTER WAY TO CHOOSE</div><h2>Everyone gets a say.<br/><em>Everyone feels considered.</em></h2></div><div className="steps"><article><span className="step-no">01</span><div className="step-icon peach">✎</div><h3>Put it on the table</h3><p>Add your options and invite the people who matter.</p></article><article><span className="step-no">02</span><div className="step-icon yellow">↕</div><h3>Share what matters</h3><p>Rank the choices. Mark anything that’s a real no.</p></article><article><span className="step-no">03</span><div className="step-icon green">✳</div><h3>Find your together</h3><p>See the fairest fit, with the reasons out in the open.</p></article></div></section>
    <section className="workspace-section"><div className="workspace-heading"><div><div className="eyebrow">YOUR DECISION DESK</div><h2>Good choices start here.</h2></div><Link className="text-link" to="/decisions">View full decision history <span>↗</span></Link></div><div className="decision-cards"><Link className="create-card" to="/create"><span className="create-plus">＋</span><strong>Start a new decision</strong><small>Bring your group to a good answer.</small><span className="card-arrow">↗</span></Link>{decisions.slice(0, 2).map((decision) => <DecisionCard key={decision.id} decision={decision}/> )}</div>{loadError && <p role="alert" className="form-error">Could not load saved decisions: {loadError}</p>}</section>
    <section id="join" className="join-strip"><div className="join-icon">↗</div><div><strong>Joining a group?</strong><span>Paste a room link or decision code.</span></div><form onSubmit={submitJoin}><input aria-label="Decision link or code" placeholder="Paste link or enter code" value={joinId} onChange={(e) => setJoinId(e.target.value)}/><button aria-label="Open decision" type="submit">→</button></form></section>
  </main></>
}

function DecisionCard({ decision }: { decision: Decision }) {
  const results = calculateAggregateRecommendation(decision.aggregateResults, decision.participantCountSubmitted)
  return <Link to={`/decision/${decision.id}`} className="decision-card"><div className="decision-card-top"><span className="category-chip">{categoryIcons[decision.category]} {decision.category}</span><span className="card-arrow">↗</span></div><h3>{decision.title}</h3><p>{decision.participants.length} {decision.participants.length === 1 ? 'person' : 'people'} joined <span>·</span> {decision.participantCountSubmitted} shared</p><div className="card-bottom"><div className="mini-avatars">{decision.participants.slice(0, 4).map((p) => <span key={p.id}>{p.name[0]?.toUpperCase()}</span>)}{decision.participants.length === 0 && <span>?</span>}</div><span className="card-status">{results.recommendation ? 'Results ready' : 'Collecting thoughts'}</span></div></Link>
}

function DecisionHistory() {
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void repository.list()
      .then((items) => { if (active) setDecisions(items) })
      .catch((cause: Error) => { if (active) setError(cause.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])
  return <><Header/><main className="history-page"><Link to="/" className="back-link">← Back home</Link><div className="form-intro"><div className="eyebrow">YOUR DECISION DESK</div><h1>Decision <em>history.</em></h1><p>Rooms you created or joined in this browser.</p></div>{loading ? <p role="status">Loading your decisions…</p> : error ? <p role="alert" className="form-error">Could not load your decisions: {error}</p> : decisions.length ? <div className="decision-cards history-cards">{decisions.map((decision) => <DecisionCard key={decision.id} decision={decision}/>)}</div> : <section className="history-empty"><h2>No rooms yet.</h2><p>Create a decision or open a room link to get started.</p><Link to="/create" className="button button-dark">Create a decision <span>↗</span></Link></section>}</main></>
}

function CreateDecision() {
  const navigate = useNavigate()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState<Category>('Dining')
  const [options, setOptions] = useState(['', ''])
  const [deadline, setDeadline] = useState('')
  const [error, setError] = useState('')
  const addSuggestion = (suggestion: string) => {
    setOptions((current) => {
      if (current.some((option) => option.trim().toLocaleLowerCase() === suggestion.toLocaleLowerCase())) return current
      const blankIndex = current.findIndex((option) => !option.trim())
      if (blankIndex >= 0) return current.map((option, index) => index === blankIndex ? suggestion : option)
      return current.length < 12 ? [...current, suggestion] : current
    })
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const cleanOptions = options.map((option) => option.trim()).filter(Boolean)
    if (!title.trim() || cleanOptions.length < 2) { setError('Add a title and at least two options to continue.'); return }
    if (new Set(cleanOptions.map((option) => option.toLocaleLowerCase())).size !== cleanOptions.length) { setError('Each option needs a unique name.'); return }
    try {
      const decision = await repository.create({ title: title.trim(), description: description.trim(), category, options: cleanOptions, deadline })
      navigate(`/decision/${decision.id}`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create this decision. Try again.') }
  }
  return <><Header/><main className="form-page"><Link to="/" className="back-link">← Back home</Link><div className="form-intro"><div className="eyebrow">FIRST, THE BIG QUESTION</div><h1>What are we <em>deciding?</em></h1><p>Set up your decision. You can invite everyone once the room is ready.</p></div><form className="decision-form" onSubmit={submit}>
    <label className="field-label">Decision title <span>What’s the question?</span><input autoFocus maxLength={90} placeholder={categorySetup[category].titlePlaceholder} value={title} onChange={(e) => setTitle(e.target.value)} required/></label>
    <label className="field-label">A little context <span>Optional</span><textarea maxLength={300} placeholder={categorySetup[category].descriptionPlaceholder} value={description} onChange={(e) => setDescription(e.target.value)} rows={3}/></label>
    <div className="field-label">Category <span>Helps set the scene</span><div className="category-options">{(['Dining','Travel','Activities','Custom'] as Category[]).map((item) => <button className={category === item ? 'category-select active' : 'category-select'} type="button" key={item} onClick={() => setCategory(item)}><span>{categoryIcons[item]}</span>{item}</button>)}</div></div>
    <p className="category-guidance">{categorySetup[category].guidance}</p>
    <div className="field-label">Your options <span>Give everyone something to choose from · up to 12</span>{categorySetup[category].suggestions.length > 0 && <div className="starter-suggestions"><small>Starter ideas · tap to add, then edit</small><div>{categorySetup[category].suggestions.map((suggestion) => <button type="button" key={suggestion} disabled={options.some((option) => option.trim().toLocaleLowerCase() === suggestion.toLocaleLowerCase()) || (options.length >= 12 && options.every(Boolean))} onClick={() => addSuggestion(suggestion)}>＋ {suggestion}</button>)}</div></div>}{options.map((option, index) => <div className="option-input-row" key={index}><span className="option-number">{String(index + 1).padStart(2, '0')}</span><input maxLength={120} aria-label={`Option ${index + 1}`} placeholder={index < 2 ? ['Option one','Option two'][index] : 'Add another option'} value={option} onChange={(e) => setOptions(options.map((item, i) => i === index ? e.target.value : item))}/>{options.length > 2 && <button type="button" className="remove-option" aria-label={`Remove option ${index + 1}`} onClick={() => setOptions(options.filter((_, i) => i !== index))}>×</button>}</div>)}{options.length < 12 && <button className="add-option" type="button" onClick={() => setOptions([...options, ''])}>＋ Add another option</button>}</div>
    <label className="field-label">Decision deadline <span>Optional</span><input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)}/></label>
    {error && <p role="alert" className="form-error">{error}</p>}<button className="button button-dark form-submit" type="submit">Create your decision <span>↗</span></button><p className="form-footnote">No accounts. No pressure. Just a better way to choose.</p>
  </form></main></>
}

function DecisionRoomRoute() {
  const { id = '' } = useParams()
  return <DecisionRoom key={id} id={id}/>
}

function DecisionRoom({ id }: { id: string }) {
  const [decision, setDecision] = useState<Decision>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [roomMessage, setRoomMessage] = useState('')
  const refresh = async () => {
    try {
      const current = await repository.get(id)
      setDecision(current)
      setError(current ? '' : 'We could not find that decision. Check the room link and try again.')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load this room.') }
    finally { setLoading(false) }
  }
  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const current = await repository.get(id)
        if (active) { setDecision(current); setError(current ? '' : 'We could not find that decision. Check the room link and try again.') }
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : 'Could not load this room.') }
      finally { if (active) setLoading(false) }
    }
    void load()
    const unsubscribe = repository.subscribe(id, () => { if (active) void load() })
    return () => { active = false; unsubscribe() }
  }, [id])
  if (loading) return <><Header/><main className="not-found"><span className="empty-icon">✳</span><h1>Opening your room…</h1><p>Connecting to your shared decision.</p></main></>
  if (!decision) return <><Header/><main className="not-found"><span className="empty-icon">?</span><h1>Room unavailable.</h1><p>{error}</p><Link to="/" className="button button-dark">Back to home</Link></main></>
  return <DecisionRoomContent
    key={`${id}:${decision.preferences[0]?.submittedAt ?? 'draft'}`}
    id={id} decision={decision} onRefresh={refresh} message={roomMessage} setMessage={setRoomMessage}
  />
}

function DecisionRoomContent({ id, decision, onRefresh, message, setMessage }: {
  id: string
  decision: Decision
  onRefresh: () => Promise<void>
  message: string
  setMessage: (message: string) => void
}) {
  const activeParticipant = decision.participants.find((person) => person.isYou)
  const initialPreference = decision.preferences[0]
  const [name, setName] = useState('')
  const [ranking, setRanking] = useState<string[]>(() => initialPreference?.ranking ?? decision.options)
  const [gapStrengths, setGapStrengths] = useState<Record<string, number>>(() => gapStrengthMap(initialPreference?.ranking ?? decision.options, initialPreference?.gapStrengths))
  const [dealbreakers, setDealbreakers] = useState<string[]>(() => initialPreference?.dealbreakers ?? [])
  const [copied, setCopied] = useState(false)
  const [roomUrl, setRoomUrl] = useState('')
  const [linkMessage, setLinkMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [finalizing, setFinalizing] = useState(false)
  const result = useMemo(() => calculateAggregateRecommendation(decision.aggregateResults, decision.participantCountSubmitted), [decision])
  const votingClosed = Boolean(decision.votingClosed || decision.status === 'finalized')
  const deadlineLabel = formatDeadline(decision.deadlineAt, decision.deadline)
  const join = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    try { await repository.join(id, name); await onRefresh(); setMessage('You’re in. Let’s hear what you think.') }
    catch (cause) { setMessage(cause instanceof Error ? cause.message : 'Could not join this room.') }
    finally { setSaving(false) }
  }
  const move = (index: number, direction: -1 | 1) => { const next = [...ranking]; const target = index + direction; if (target < 0 || target >= ranking.length) return; [next[index], next[target]] = [next[target], next[index]]; setRanking(next) }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!activeParticipant) return
    setSaving(true)
    try {
      await repository.submitPreference(id, {
        participantId: activeParticipant.id,
        participantName: activeParticipant.name,
        ranking,
        gapStrengths: ranking.slice(0, -1).map((option, index) => gapStrengths[gapKey(option, ranking[index + 1])] ?? 3),
        dealbreakers,
        submittedAt: new Date().toISOString(),
      })
      await onRefresh()
      setMessage('Your preferences are in. You can come back and change them any time.')
    }
    catch (cause) { setMessage(cause instanceof Error ? cause.message : 'Could not save your preferences.') }
    finally { setSaving(false) }
  }
  const finalize = async () => {
    if (!window.confirm('Finalize this decision? Participants will no longer be able to join or change their preferences.')) return
    setFinalizing(true)
    try { await repository.finalize(id); await onRefresh() }
    catch (cause) { setMessage(cause instanceof Error ? cause.message : 'Could not finalize this decision.') }
    finally { setFinalizing(false) }
  }
  const url = getRoomUrl(id)
  const copyLink = async () => {
    setLinkMessage('')
    const success = await copyRoomUrl(url)
    setCopied(success)
    if (success) { setRoomUrl(''); window.setTimeout(() => setCopied(false), 1800) }
    else { setRoomUrl(url); setLinkMessage('Copy is unavailable here. Select the room link below and copy it.') }
  }
  const share = async () => {
    setLinkMessage('')
    const outcome = await shareRoomUrl(url)
    setCopied(outcome === 'copied')
    if (outcome === 'copied') window.setTimeout(() => setCopied(false), 1800)
    if (outcome === 'manual') { setRoomUrl(url); setLinkMessage('Sharing and copying are unavailable here. Select the room link below to copy or open it.') }
  }
  const myPreference = decision.preferences.length > 0
  const statusLabel = decision.status === 'finalized' ? 'FINALIZED' : votingClosed ? 'VOTING CLOSED' : 'OPEN ROOM'
  return <>
    <Header/>
    <main className="room-page">
      <Link to="/" className="back-link">← All decisions</Link>
      <section className="room-heading">
        <div>
          <span className="category-chip">{categoryIcons[decision.category]} {decision.category} <span className="chip-divider">/</span> {statusLabel}</span>
          <h1>{decision.title}</h1>
          {decision.description && <p>{decision.description}</p>}
          {deadlineLabel && <p className="room-deadline">Voting deadline: {deadlineLabel} <span>(your local time)</span></p>}
          {decision.finalizedAt && <p className="room-deadline">Finalized {formatDeadline(decision.finalizedAt, '')}</p>}
        </div>
        <div className="room-actions">
          {decision.isOwner && !votingClosed && <button className="button button-outline" onClick={() => void finalize()} disabled={finalizing}>{finalizing ? 'Finalizing…' : 'Finalize voting'}</button>}
          <button className="button button-outline" onClick={share}>{copied ? 'Link copied ✓' : 'Share room ↗'}</button>
        </div>
      </section>
      <div className="room-layout">
        <section className="room-main">
          <div className="section-heading"><div><div className="eyebrow">THE SHORTLIST</div><h2>On the table</h2></div><span className="option-count">{decision.options.length} options</span></div>
          <div className="room-options">{decision.options.map((option, index) => <div key={option} className="room-option"><span className="option-number">{String(index + 1).padStart(2, '0')}</span><strong>{option}</strong>{result?.recommendation?.option === option && <span className="recommended-pill">✳ Front-runner</span>}{result?.excludedOptions.includes(option) && <span className="excluded-pill">Dealbreaker</span>}</div>)}</div>
          <div className="response-panel">
            <div className="section-heading"><div><div className="eyebrow">YOUR TAKE</div><h2>{activeParticipant ? `What do you think, ${activeParticipant.name}?` : 'Join the conversation'}</h2></div><span className="private-pill">🔒 Just for you</span></div>
            {votingClosed ? <div className="closed-notice" role="status"><strong>{decision.status === 'finalized' ? 'The creator finalized this decision.' : 'The voting deadline has passed.'}</strong><p>Voting is closed. Submitted preferences can no longer be changed.</p></div> : !activeParticipant ? <form className="join-form" onSubmit={join}><p>Pick a name to join this decision. No account needed.</p><div className="inline-form"><input aria-label="Your display name" maxLength={32} placeholder="Your name" value={name} onChange={(event) => setName(event.target.value)} required/><button className="button button-dark" type="submit" disabled={saving}>{saving ? 'Joining…' : <>Join in <span>→</span></>}</button></div>{message && <p className="success-message" role="status">{message}</p>}</form> : <form onSubmit={submit}>
              <p className="helper-copy">Rank your favorites, then say how much more you prefer each choice over the next. Equal strengths keep the standard rank scoring.</p>
              <ol className="ranking-list">{ranking.map((option, index) => <li key={option}><span className="rank-index">{index + 1}</span><span className="rank-option">{option}</span>{index < ranking.length - 1 && <label className="rank-gap">More than next<select aria-label={`How much more do you prefer ${option} than ${ranking[index + 1]}?`} value={gapStrengths[gapKey(option, ranking[index + 1])] ?? 3} onChange={(event) => setGapStrengths((current) => ({ ...current, [gapKey(option, ranking[index + 1])]: Number(event.target.value) }))}><option value={1}>A little</option><option value={3}>Moderately</option><option value={5}>A lot</option></select></label>}<div className="rank-controls"><button aria-label={`Move ${option} up`} type="button" disabled={index === 0} onClick={() => move(index, -1)}>↑</button><button aria-label={`Move ${option} down`} type="button" disabled={index === ranking.length - 1} onClick={() => move(index, 1)}>↓</button></div></li>)}</ol>
              <div className="dealbreaker-box"><div><strong>Any absolute no’s?</strong><p>A dealbreaker removes an option from the final recommendation, regardless of preference strength.</p></div><div className="dealbreaker-options">{decision.options.map((option) => <label key={option}><input type="checkbox" checked={dealbreakers.includes(option)} onChange={() => setDealbreakers(dealbreakers.includes(option) ? dealbreakers.filter((item) => item !== option) : [...dealbreakers, option])}/>{option}</label>)}</div></div>
              <button className="button button-dark" type="submit" disabled={saving}>{saving ? 'Saving…' : <>{myPreference ? 'Update my preferences' : 'Submit my preferences'} <span>↗</span></>}</button>{message && <p className="success-message" role="status">{message}</p>}
            </form>}
          </div>
        </section>
        <aside className="room-side"><section className="people-card">
          <div className="section-heading"><div><div className="eyebrow">THE GROUP</div><h2>In this together</h2></div><span className="people-count">{decision.participants.length}</span></div>
          <div className="progress-copy"><span>{decision.participantCountSubmitted} of {decision.participants.length} shared</span><span>{decision.participants.length ? Math.round(100 * decision.participantCountSubmitted / decision.participants.length) : 0}%</span></div>
          <div className="progress-track"><span style={{ width: `${decision.participants.length ? 100 * decision.participantCountSubmitted / decision.participants.length : 0}%` }}/></div>
          <div className="people-list">{decision.participants.length === 0 && <p className="empty-copy">Your group will show up here as they join.</p>}{decision.participants.map((person, index) => <div className="person-row" key={person.id}><span className={`person-avatar avatar-${index % 5}`}>{person.name[0]?.toUpperCase()}</span><span>{person.name}{person.isYou && ' (you)'}</span><span className={person.hasSubmitted ? 'submitted-check' : 'pending-dot'}>{person.hasSubmitted ? '✓' : '·'}</span></div>)}</div>
          <button className="copy-link" onClick={copyLink}>{copied ? 'Copied to clipboard ✓' : 'Copy room link ↗'}</button><small className="storage-note">Shared through Supabase · live updates with refresh fallback</small>{linkMessage && <p className="link-feedback" role="status">{linkMessage}</p>}
        </section></aside>
      </div>
      {roomUrl && <dialog open className="room-link-dialog" aria-labelledby="room-link-title"><button type="button" className="dialog-close" aria-label="Close" onClick={() => setRoomUrl('')}>×</button><h2 id="room-link-title">Your room link</h2><p>{linkMessage}</p><a className="room-url" href={roomUrl}>{roomUrl}</a><input aria-label="Room link" value={roomUrl} readOnly onFocus={(event) => event.currentTarget.select()} onClick={(event) => event.currentTarget.select()} autoFocus/><button type="button" className="button button-dark" onClick={() => void copyLink()}>Try copying link</button></dialog>}
      {result && result.participantCount > 0 && <Results result={result}/>}
      <footer className="room-footer"><span>Preferences are private to each participant in this room view.</span><Link to="/">← Back to your decisions</Link></footer>
    </main>
  </>
}

function Results({ result }: { result: DecisionResult }) {
  return <section id="results" className="results-section">
    <div className="results-top"><div><div className="eyebrow">THE GROUP PICTURE</div><h2>Here’s where you <em>meet.</em></h2><p>Each choice balances the group’s average happiness with how the least-satisfied person feels.</p></div><span className="results-count">{result.participantCount} voices included</span></div>
    {!result.recommendation ? <div className="no-feasible"><span>⚑</span><div><strong>No option works for everyone yet.</strong><p>Every option was marked as a dealbreaker. Revisit the constraints or add another option to find a feasible choice.</p></div></div> : <>
      <div className="winner-card"><div className="winner-star">✳</div><div className="winner-label">YOUR GROUP’S BEST FIT</div><h3>{result.recommendation.option}</h3><p>{result.recommendation.option} is recommended because it has the strongest combination of overall satisfaction ({result.recommendation.average.toFixed(0)}%) and fairness to the least-satisfied participant ({result.recommendation.minimum.toFixed(0)}%).</p><div className="winner-score"><span>Fairness-aware score</span><strong>{result.recommendation.finalScore.toFixed(1)}<small>/100</small></strong></div></div>
      <div className="score-explainer"><span>HOW WE GOT HERE</span><p><b>Final score = 75% average satisfaction + 25% minimum satisfaction.</b> Each ranking becomes a score from 100 (first choice) to 0 (last choice), adjusted by the strength gaps the group selected. An option marked as a dealbreaker by anyone is excluded from recommendations.</p></div>
      <div className="comparison"><div className="comparison-heading"><h3>Every option, considered</h3><span>Ranked by group fit</span></div>
        <div className="result-legend"><span>OPTION</span><span>AVERAGE</span><span>LOWEST</span><span>SPREAD</span><span>GROUP SCORE</span></div>
        {result.rankings.map((item, index) => <div className={`result-row ${!item.feasible ? 'is-excluded' : ''}`} key={item.option}>
          <div className="result-option"><span>{String(index + 1).padStart(2, '0')}</span><strong>{item.option}</strong>{!item.feasible && <small>Excluded · dealbreaker</small>}{result.recommendation?.option === item.option && <small>Recommended</small>}</div>
          <div className="bar-cell"><div className="bar-track"><span style={{ width: `${item.average}%` }}/></div><b>{item.average.toFixed(0)}%</b></div>
          <div className="metric-cell">{item.minimum.toFixed(0)}%</div><div className="metric-cell spread-cell">{item.spread.toFixed(0)}%</div><div className="metric-cell score-metric">{item.finalScore.toFixed(1)}</div>
        </div>)}
        <div className="spread-note">Spread is the difference between the highest and lowest individual satisfaction. A smaller spread means participants’ views are more alike.</div>
      </div>
    </>}
  </section>
}

function Footer() {
  return <footer className="site-footer">
    <a href="https://github.com/mtcla-20/splitdecision" target="_blank" rel="noopener noreferrer">
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 .9a11.1 11.1 0 0 0-3.51 21.63c.55.1.76-.24.76-.54v-2.1c-3.1.67-3.75-1.32-3.75-1.32-.5-1.28-1.23-1.62-1.23-1.62-1.01-.69.08-.68.08-.68 1.12.08 1.71 1.15 1.71 1.15.99 1.7 2.59 1.21 3.22.92.1-.72.39-1.21.7-1.49-2.47-.28-5.07-1.24-5.07-5.5 0-1.21.43-2.2 1.15-2.98-.12-.29-.5-1.41.11-2.94 0 0 .94-.3 3.05 1.14a10.6 10.6 0 0 1 5.55 0c2.12-1.44 3.05-1.14 3.05-1.14.61 1.53.23 2.65.12 2.94.71.78 1.14 1.77 1.14 2.98 0 4.27-2.6 5.21-5.08 5.49.4.35.75 1.02.75 2.06v3.09c0 .3.2.65.77.54A11.1 11.1 0 0 0 12 .9Z"/></svg>
      <span>View source code on GitHub</span>
    </a>
  </footer>
}

function App() {
  return <BrowserRouter><div className="app-shell"><div className="app-content"><Routes><Route path="/" element={<Home/>}/><Route path="/create" element={<CreateDecision/>}/><Route path="/decisions" element={<DecisionHistory/>}/><Route path="/decision/:id" element={<DecisionRoomRoute/>}/><Route path="*" element={<Home/>}/></Routes></div><Footer/></div></BrowserRouter>
}

export default App
