-- Additive SplitDecision upgrade: ranked preference strengths and voting closure.
-- This migration preserves the existing Phase 2 tables and rows.

alter table public.participant_preferences
  add column gap_strength smallint check (gap_strength between 1 and 5);

-- Existing rankings had equal gaps. Give each non-bottom rank the same strength
-- so their scores remain exactly equivalent to the original linear rank formula.
with ranked_preferences as (
  select participant_id, option_id, rank,
    max(rank) over (partition by participant_id) as last_rank
  from public.participant_preferences
)
update public.participant_preferences pp
set gap_strength = 3
from ranked_preferences rp
where pp.participant_id = rp.participant_id
  and pp.option_id = rp.option_id
  and rp.rank < rp.last_rank;

alter table public.decisions
  add column deadline_at timestamptz,
  add column finalized_at timestamptz;

-- Preserve existing date-only deadlines as inclusive UTC calendar dates.
update public.decisions
set deadline_at = ((deadline + 1)::timestamp at time zone 'UTC')
where deadline is not null;

grant select (gap_strength) on public.participant_preferences to authenticated;

create or replace function private.is_decision_closed(p_decision_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.decisions d
    where d.id = p_decision_id
      and (
        d.status <> 'open'
        or coalesce(d.deadline_at, case when d.deadline is null then null else ((d.deadline + 1)::timestamp at time zone 'UTC') end) <= now()
      )
  )
$$;

create or replace function private.room_payload(p_decision_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_decision public.decisions%rowtype;
  v_options jsonb;
  v_participants jsonb;
  v_results jsonb;
  v_own_participant uuid;
  v_own_preference jsonb;
  v_submitted integer;
  v_deadline_at timestamptz;
  v_voting_closed boolean;
begin
  if not private.is_anonymous_user() then raise exception 'Guest authentication required'; end if;
  select * into v_decision from public.decisions where id = p_decision_id;
  if not found then return null; end if;

  v_deadline_at := coalesce(v_decision.deadline_at,
    case when v_decision.deadline is null then null else ((v_decision.deadline + 1)::timestamp at time zone 'UTC') end);
  v_voting_closed := v_decision.status = 'finalized' or (v_deadline_at is not null and v_deadline_at <= now());

  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'label', o.label, 'position', o.position) order by o.position), '[]'::jsonb)
    into v_options from public.decision_options o where o.decision_id = p_decision_id;

  select count(distinct pp.participant_id)::integer into v_submitted
    from public.participant_preferences pp where pp.decision_id = p_decision_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'name', p.display_name, 'joinedAt', p.joined_at,
    'hasSubmitted', exists (select 1 from public.participant_preferences pp where pp.participant_id = p.id),
    'isYou', p.user_id = auth.uid()
  ) order by p.joined_at), '[]'::jsonb)
    into v_participants from public.participants p where p.decision_id = p_decision_id;

  select p.id into v_own_participant from public.participants p
    where p.decision_id = p_decision_id and p.user_id = auth.uid();

  if v_own_participant is not null and exists (select 1 from public.participant_preferences pp where pp.participant_id = v_own_participant) then
    select jsonb_build_object(
      'participantId', v_own_participant,
      'participantName', p.display_name,
      'ranking', coalesce((select jsonb_agg(o.label order by pp.rank) from public.participant_preferences pp join public.decision_options o on o.id = pp.option_id where pp.participant_id = p.id), '[]'::jsonb),
      'gapStrengths', coalesce((select jsonb_agg(pp.gap_strength order by pp.rank) from public.participant_preferences pp where pp.participant_id = p.id and pp.gap_strength is not null), '[]'::jsonb),
      'dealbreakers', coalesce((select jsonb_agg(o.label order by o.position) from public.participant_preferences pp join public.decision_options o on o.id = pp.option_id where pp.participant_id = p.id and pp.is_dealbreaker), '[]'::jsonb),
      'submittedAt', (select max(pp.submitted_at) from public.participant_preferences pp where pp.participant_id = p.id)
    ) into v_own_preference from public.participants p where p.id = v_own_participant;
  end if;

  if v_submitted > 0 then
    with weighted_preferences as (
      select o.id, o.label, o.position, pp.participant_id, pp.is_dealbreaker,
        sum(coalesce(pp.gap_strength, 0)) over (
          partition by pp.participant_id order by pp.rank desc
          rows between unbounded preceding and current row
        ) as remaining_gap,
        sum(coalesce(pp.gap_strength, 0)) over (partition by pp.participant_id) as total_gap
      from public.decision_options o
      join public.participant_preferences pp on pp.option_id = o.id and pp.decision_id = o.decision_id
      where o.decision_id = p_decision_id
    ), option_scores as (
      select id, label, position,
        case when total_gap = 0 then 0 else 100.0 * remaining_gap / total_gap end as satisfaction,
        is_dealbreaker
      from weighted_preferences
    ), grouped as (
      select id, label, position, avg(satisfaction) as average, min(satisfaction) as minimum,
        max(satisfaction) as maximum, bool_or(is_dealbreaker) as has_dealbreaker
      from option_scores group by id, label, position
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'optionId', id, 'option', label, 'position', position,
      'feasible', not has_dealbreaker,
      'average', average, 'minimum', minimum,
      'maximum', maximum, 'spread', maximum - minimum
    ) order by position), '[]'::jsonb) into v_results from grouped;
  else
    v_results := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'id', v_decision.id, 'title', v_decision.title, 'description', v_decision.description,
    'category', v_decision.category, 'deadline', v_decision.deadline,
    'deadlineAt', v_deadline_at, 'votingClosed', v_voting_closed,
    'status', v_decision.status, 'finalizedAt', v_decision.finalized_at,
    'isOwner', v_decision.owner_id = auth.uid(),
    'createdAt', v_decision.created_at, 'isDemo', v_decision.is_demo,
    'options', v_options, 'participants', v_participants,
    'participantCount', jsonb_array_length(v_participants), 'submittedCount', v_submitted,
    'ownPreference', v_own_preference, 'results', v_results
  );
end
$$;

create or replace function public.create_decision_with_deadline(
  p_title text, p_description text, p_category text, p_options text[],
  p_deadline date default null, p_deadline_at timestamptz default null
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not private.is_anonymous_user() then raise exception 'Guest authentication required'; end if;
  if p_title is null or length(trim(p_title)) not between 1 and 90 then raise exception 'Title must be 1 to 90 characters'; end if;
  if p_category not in ('Dining', 'Travel', 'Activities', 'Custom') then raise exception 'Invalid category'; end if;
  if p_options is null or cardinality(p_options) not between 2 and 12 then raise exception 'Add 2 to 12 options'; end if;
  if exists (select 1 from unnest(p_options) as x(label) where length(trim(x.label)) not between 1 and 120) then raise exception 'Option labels must be 1 to 120 characters'; end if;
  if (select count(distinct lower(trim(x.label))) from unnest(p_options) as x(label)) <> cardinality(p_options) then raise exception 'Option labels must be unique'; end if;
  if (p_deadline is null) <> (p_deadline_at is null) then raise exception 'Provide both a deadline date and deadline timestamp'; end if;
  if p_deadline_at is not null and p_deadline_at <= now() then raise exception 'The deadline must be in the future'; end if;
  insert into public.decisions(owner_id, title, description, category, deadline, deadline_at)
    values (auth.uid(), trim(p_title), coalesce(trim(p_description), ''), p_category, p_deadline, p_deadline_at) returning id into v_id;
  insert into public.decision_options(decision_id, label, position)
    select v_id, trim(label), ordinality::integer - 1 from unnest(p_options) with ordinality as x(label, ordinality);
  return v_id;
end
$$;

create or replace function public.join_decision(p_decision_id uuid, p_display_name text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_participant public.participants%rowtype;
begin
  if not private.is_anonymous_user() then raise exception 'Guest authentication required'; end if;
  if length(trim(coalesce(p_display_name, ''))) not between 1 and 32 then raise exception 'Name must be 1 to 32 characters'; end if;
  perform 1 from public.decisions where id = p_decision_id for update;
  if not found then raise exception 'Decision not found'; end if;
  if private.is_decision_closed(p_decision_id) then raise exception 'Voting is closed for this decision'; end if;
  insert into public.participants(decision_id, user_id, display_name)
    values (p_decision_id, auth.uid(), trim(p_display_name))
    on conflict (decision_id, user_id) do update set display_name = excluded.display_name
    returning * into v_participant;
  return jsonb_build_object('id', v_participant.id, 'name', v_participant.display_name, 'joinedAt', v_participant.joined_at);
end
$$;

create or replace function public.save_preferences(p_decision_id uuid, p_rankings jsonb)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare
  v_participant_id uuid;
  v_option_count integer;
  v_item_count integer;
  v_option_ids integer;
  v_rank_count integer;
  v_min_rank integer;
  v_max_rank integer;
  v_submitted_at timestamptz := now();
begin
  if not private.is_anonymous_user() then raise exception 'Guest authentication required'; end if;
  perform 1 from public.decisions where id = p_decision_id for update;
  if not found then raise exception 'Decision not found'; end if;
  if private.is_decision_closed(p_decision_id) then raise exception 'Voting is closed for this decision'; end if;
  select id into v_participant_id from public.participants where decision_id = p_decision_id and user_id = auth.uid();
  if v_participant_id is null then raise exception 'Join this room before submitting preferences'; end if;
  if jsonb_typeof(p_rankings) <> 'array' then raise exception 'Rankings must be an array'; end if;
  select count(*)::integer into v_option_count from public.decision_options where decision_id = p_decision_id;
  select count(*)::integer, count(distinct option_id)::integer, count(distinct rank)::integer,
    min(rank)::integer, max(rank)::integer
  into v_item_count, v_option_ids, v_rank_count, v_min_rank, v_max_rank
  from jsonb_to_recordset(p_rankings) as item(option_id uuid, rank integer, is_dealbreaker boolean, gap_strength smallint);
  if v_item_count <> v_option_count or v_option_ids <> v_option_count or v_rank_count <> v_option_count or v_min_rank <> 1 or v_max_rank <> v_option_count then
    raise exception 'Submit exactly one unique rank for every option';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_rankings) as item(option_id uuid, rank integer, is_dealbreaker boolean, gap_strength smallint)
    left join public.decision_options o on o.id = item.option_id and o.decision_id = p_decision_id
    where o.id is null or item.is_dealbreaker is null
      or (item.rank < v_option_count and (item.gap_strength is null or item.gap_strength not between 1 and 5))
      or (item.rank = v_option_count and item.gap_strength is not null)
  ) then raise exception 'Invalid option, dealbreaker, or preference strength'; end if;
  delete from public.participant_preferences where participant_id = v_participant_id;
  insert into public.participant_preferences(decision_id, participant_id, option_id, rank, is_dealbreaker, gap_strength, submitted_at)
    select p_decision_id, v_participant_id, item.option_id, item.rank, item.is_dealbreaker, item.gap_strength, v_submitted_at
    from jsonb_to_recordset(p_rankings) as item(option_id uuid, rank integer, is_dealbreaker boolean, gap_strength smallint);
  return v_submitted_at;
end
$$;

create or replace function public.finalize_decision(p_decision_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_owner_id uuid; v_status text;
begin
  if not private.is_anonymous_user() then raise exception 'Guest authentication required'; end if;
  select owner_id, status into v_owner_id, v_status from public.decisions where id = p_decision_id for update;
  if not found or v_owner_id is distinct from auth.uid() then raise exception 'Only the creator can finalize this decision'; end if;
  if v_status = 'finalized' then return true; end if;
  update public.decisions set status = 'finalized', finalized_at = now()
    where id = p_decision_id and status = 'open';
  perform private.record_room_event(p_decision_id);
  return true;
end
$$;

revoke all on function private.is_decision_closed(uuid) from public, anon, authenticated;
revoke all on function private.room_payload(uuid) from public, anon, authenticated;
revoke all on function public.create_decision_with_deadline(text, text, text, text[], date, timestamptz) from public, anon;
revoke all on function public.join_decision(uuid, text) from public, anon;
revoke all on function public.save_preferences(uuid, jsonb) from public, anon;
revoke all on function public.finalize_decision(uuid) from public, anon;
grant execute on function public.create_decision_with_deadline(text, text, text, text[], date, timestamptz) to authenticated;
grant execute on function public.join_decision(uuid, text) to authenticated;
grant execute on function public.save_preferences(uuid, jsonb) to authenticated;
grant execute on function public.finalize_decision(uuid) to authenticated;
