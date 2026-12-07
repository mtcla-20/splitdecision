-- SplitDecision Phase 2: shared rooms, anonymous guest ownership, private rankings.
-- Run once in Supabase Dashboard > SQL Editor.

create schema if not exists private;

create table public.decisions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 90),
  description text not null default '' check (length(description) <= 300),
  category text not null check (category in ('Dining', 'Travel', 'Activities', 'Custom')),
  deadline date,
  status text not null default 'open' check (status in ('open', 'finalized')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  check ((is_demo and owner_id is null) or (not is_demo and owner_id is not null))
);

create table public.decision_options (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references public.decisions(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 120),
  position integer not null check (position >= 0),
  unique (decision_id, id),
  unique (decision_id, position)
);
create unique index decision_options_unique_label on public.decision_options (decision_id, lower(label));

create table public.participants (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references public.decisions(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  display_name text not null check (length(trim(display_name)) between 1 and 32),
  joined_at timestamptz not null default now(),
  unique (decision_id, id),
  unique (decision_id, user_id)
);

create table public.participant_preferences (
  decision_id uuid not null,
  participant_id uuid not null,
  option_id uuid not null,
  rank integer not null check (rank > 0),
  is_dealbreaker boolean not null default false,
  submitted_at timestamptz not null default now(),
  primary key (participant_id, option_id),
  unique (participant_id, rank),
  foreign key (decision_id, participant_id) references public.participants(decision_id, id) on delete cascade,
  foreign key (decision_id, option_id) references public.decision_options(decision_id, id) on delete cascade
);

create table public.room_events (
  id bigint generated always as identity primary key,
  decision_id uuid not null references public.decisions(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index room_events_decision_id_id on public.room_events(decision_id, id desc);

create or replace function private.is_anonymous_user()
returns boolean language sql stable security definer set search_path = ''
as $$ select auth.uid() is not null and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) $$;

create or replace function private.is_room_member(p_decision_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_anonymous_user() and (
    exists (select 1 from public.decisions d where d.id = p_decision_id and d.owner_id = auth.uid())
    or exists (select 1 from public.participants p where p.decision_id = p_decision_id and p.user_id = auth.uid())
  )
$$;

create or replace function private.owns_participant(p_participant_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_anonymous_user() and exists (
    select 1 from public.participants p where p.id = p_participant_id and p.user_id = auth.uid()
  )
$$;

alter table public.decisions enable row level security;
alter table public.decision_options enable row level security;
alter table public.participants enable row level security;
alter table public.participant_preferences enable row level security;
alter table public.room_events enable row level security;

create policy "room members read decisions" on public.decisions for select to authenticated using (private.is_room_member(id));
create policy "room members read options" on public.decision_options for select to authenticated using (private.is_room_member(decision_id));
create policy "room members read participants" on public.participants for select to authenticated using (private.is_room_member(decision_id));
create policy "participants read only own preferences" on public.participant_preferences for select to authenticated using (private.owns_participant(participant_id));
create policy "room members read event markers" on public.room_events for select to authenticated using (private.is_room_member(decision_id));

grant usage on schema public to authenticated;
revoke all on public.decisions, public.decision_options, public.participants, public.participant_preferences, public.room_events from anon, authenticated;
grant select (id, title, description, category, deadline, status, is_demo, created_at) on public.decisions to authenticated;
grant select (id, decision_id, label, position) on public.decision_options to authenticated;
grant select (id, decision_id, display_name, joined_at) on public.participants to authenticated;
grant select (option_id, rank, is_dealbreaker, submitted_at) on public.participant_preferences to authenticated;
grant select (id, decision_id, created_at) on public.room_events to authenticated;
grant usage on schema private to authenticated;
revoke all on function private.is_anonymous_user() from public, anon, authenticated;
revoke all on function private.is_room_member(uuid) from public, anon, authenticated;
revoke all on function private.owns_participant(uuid) from public, anon, authenticated;
grant execute on function private.is_anonymous_user() to authenticated;
grant execute on function private.is_room_member(uuid) to authenticated;
grant execute on function private.owns_participant(uuid) to authenticated;

create or replace function private.record_room_event(p_decision_id uuid)
returns void language sql security definer set search_path = ''
as $$ insert into public.room_events(decision_id) values (p_decision_id) $$;

create or replace function private.participant_event_trigger()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform private.record_room_event(new.decision_id);
  return new;
end
$$;

create or replace function private.preference_event_trigger()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.decisions d where d.id = old.decision_id) then
      perform private.record_room_event(old.decision_id);
    end if;
    return old;
  end if;
  perform private.record_room_event(new.decision_id);
  return new;
end
$$;

create trigger participants_emit_room_event after insert on public.participants
for each row execute function private.participant_event_trigger();
create trigger preferences_insert_emit_room_event after insert on public.participant_preferences
for each row execute function private.preference_event_trigger();
create trigger preferences_delete_emit_room_event after delete on public.participant_preferences
for each row execute function private.preference_event_trigger();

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
begin
  if not private.is_anonymous_user() then raise exception 'Guest authentication required'; end if;
  select * into v_decision from public.decisions where id = p_decision_id;
  if not found then return null; end if;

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
      'dealbreakers', coalesce((select jsonb_agg(o.label order by o.position) from public.participant_preferences pp join public.decision_options o on o.id = pp.option_id where pp.participant_id = p.id and pp.is_dealbreaker), '[]'::jsonb),
      'submittedAt', (select max(pp.submitted_at) from public.participant_preferences pp where pp.participant_id = p.id)
    ) into v_own_preference from public.participants p where p.id = v_own_participant;
  end if;

  if v_submitted > 0 then
    with option_scores as (
      select o.id, o.label, o.position,
        100.0 * (option_count.total - pp.rank)::numeric / greatest(option_count.total - 1, 1) as satisfaction,
        pp.is_dealbreaker
      from public.decision_options o
      join public.participant_preferences pp on pp.option_id = o.id and pp.decision_id = o.decision_id
      cross join lateral (select count(*)::integer as total from public.decision_options all_options where all_options.decision_id = o.decision_id) option_count
      where o.decision_id = p_decision_id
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
    'status', v_decision.status, 'createdAt', v_decision.created_at, 'isDemo', v_decision.is_demo,
    'options', v_options, 'participants', v_participants,
    'participantCount', jsonb_array_length(v_participants), 'submittedCount', v_submitted,
    'ownPreference', v_own_preference, 'results', v_results
  );
end
$$;

revoke all on function private.record_room_event(uuid) from public, anon, authenticated;
revoke all on function private.participant_event_trigger() from public, anon, authenticated;
revoke all on function private.preference_event_trigger() from public, anon, authenticated;
revoke all on function private.room_payload(uuid) from public, anon, authenticated;

create or replace function public.create_decision(
  p_title text, p_description text, p_category text, p_options text[], p_deadline date default null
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
  insert into public.decisions(owner_id, title, description, category, deadline)
    values (auth.uid(), trim(p_title), coalesce(trim(p_description), ''), p_category, p_deadline) returning id into v_id;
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
  if not exists (select 1 from public.decisions d where d.id = p_decision_id) then raise exception 'Decision not found'; end if;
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
  select id into v_participant_id from public.participants where decision_id = p_decision_id and user_id = auth.uid();
  if v_participant_id is null then raise exception 'Join this room before submitting preferences'; end if;
  if jsonb_typeof(p_rankings) <> 'array' then raise exception 'Rankings must be an array'; end if;
  select count(*)::integer into v_option_count from public.decision_options where decision_id = p_decision_id;
  select count(*)::integer, count(distinct option_id)::integer, count(distinct rank)::integer,
    min(rank)::integer, max(rank)::integer
  into v_item_count, v_option_ids, v_rank_count, v_min_rank, v_max_rank
  from jsonb_to_recordset(p_rankings) as item(option_id uuid, rank integer, is_dealbreaker boolean);
  if v_item_count <> v_option_count or v_option_ids <> v_option_count or v_rank_count <> v_option_count or v_min_rank <> 1 or v_max_rank <> v_option_count then
    raise exception 'Submit exactly one unique rank for every option';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_rankings) as item(option_id uuid, rank integer, is_dealbreaker boolean)
    left join public.decision_options o on o.id = item.option_id and o.decision_id = p_decision_id
    where o.id is null or item.is_dealbreaker is null
  ) then raise exception 'Invalid option or dealbreaker value'; end if;
  delete from public.participant_preferences where participant_id = v_participant_id;
  insert into public.participant_preferences(decision_id, participant_id, option_id, rank, is_dealbreaker, submitted_at)
    select p_decision_id, v_participant_id, item.option_id, item.rank, item.is_dealbreaker, v_submitted_at
    from jsonb_to_recordset(p_rankings) as item(option_id uuid, rank integer, is_dealbreaker boolean);
  return v_submitted_at;
end
$$;

create or replace function public.get_decision_room(p_decision_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$ select private.room_payload(p_decision_id) $$;

create or replace function public.list_my_decisions()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_result jsonb;
begin
  if not private.is_anonymous_user() then raise exception 'Guest authentication required'; end if;
  select coalesce(jsonb_agg(private.room_payload(d.id) order by d.is_demo desc, d.created_at desc), '[]'::jsonb)
    into v_result from public.decisions d
    where d.is_demo or d.owner_id = auth.uid() or exists (
      select 1 from public.participants p where p.decision_id = d.id and p.user_id = auth.uid()
    );
  return v_result;
end
$$;

create or replace function public.delete_own_decision(p_decision_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_deleted integer;
begin
  if not private.is_anonymous_user() then raise exception 'Guest authentication required'; end if;
  delete from public.decisions where id = p_decision_id and owner_id = auth.uid() and not is_demo;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then raise exception 'Only the room creator can delete this decision'; end if;
  return true;
end
$$;

revoke all on function public.create_decision(text, text, text, text[], date) from public, anon;
revoke all on function public.join_decision(uuid, text) from public, anon;
revoke all on function public.save_preferences(uuid, jsonb) from public, anon;
revoke all on function public.get_decision_room(uuid) from public, anon;
revoke all on function public.list_my_decisions() from public, anon;
revoke all on function public.delete_own_decision(uuid) from public, anon;
grant execute on function public.create_decision(text, text, text, text[], date) to authenticated;
grant execute on function public.join_decision(uuid, text) to authenticated;
grant execute on function public.save_preferences(uuid, jsonb) to authenticated;
grant execute on function public.get_decision_room(uuid) to authenticated;
grant execute on function public.list_my_decisions() to authenticated;
grant execute on function public.delete_own_decision(uuid) to authenticated;

-- Subscribe only to marker rows; no preference content is sent over Realtime.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'room_events') then
    alter publication supabase_realtime add table public.room_events;
  end if;
end $$;

-- Public, fictional demonstration room. Synthetic participants have no auth identity
-- and therefore cannot edit their seeded preferences.
insert into public.decisions(id, owner_id, title, description, category, is_demo)
values ('00000000-0000-4000-8000-000000000001', null, 'Where should our group go for dinner?',
  'A Friday dinner that works for everyone. Weighing great food against everyone’s must-haves.', 'Dining', true);

insert into public.decision_options(id, decision_id, label, position) values
('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','Italian restaurant',0),
('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000001','Mexican restaurant',1),
('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000001','Thai restaurant',2),
('00000000-0000-4000-8000-000000000014','00000000-0000-4000-8000-000000000001','Mediterranean restaurant',3);

insert into public.participants(id, decision_id, user_id, display_name) values
('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001',null,'Alex'),
('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000001',null,'Jamie'),
('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000001',null,'Riley'),
('00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000001',null,'Sam'),
('00000000-0000-4000-8000-000000000025','00000000-0000-4000-8000-000000000001',null,'Taylor');

insert into public.participant_preferences(decision_id, participant_id, option_id, rank, is_dealbreaker) values
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000011',1,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000014',2,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000013',3,true),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000012',4,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000012',1,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000014',2,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000013',3,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000011',4,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000013',1,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000014',2,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000011',3,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000012',4,true),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000011',1,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000014',2,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000012',3,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000013',4,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000025','00000000-0000-4000-8000-000000000012',1,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000025','00000000-0000-4000-8000-000000000014',2,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000025','00000000-0000-4000-8000-000000000011',3,false),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000025','00000000-0000-4000-8000-000000000013',4,false);
