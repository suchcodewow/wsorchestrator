-- Events get their own session types, kept in Events Settings, apart from the
-- Scheduler's. Starts as a copy of the Scheduler's list (same ids), and the
-- types already picked on event sessions move over to it.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — table, column and copy created
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.session_types') is null or to_regclass('public.schedule_sessions') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists event_session_types (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    kind text not null,
    emoji text not null default '',
    color text not null default 'slate',
    minutes integer not null default 60,
    description text not null default '',
    position integer not null default 0,
    created_by text references users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint event_session_types_kind_check check (kind in ('main', 'breakout', 'unstructured')),
    constraint event_session_types_minutes_check check (minutes between 15 and 600 and minutes % 15 = 0)
  );
  create unique index if not exists event_session_types_name_idx on event_session_types (lower(name));

  alter table schedule_sessions
    add column if not exists event_type_id uuid references event_session_types (id) on delete set null;

  if not exists (select 1 from event_session_types) then
    insert into event_session_types (id, name, kind, emoji, color, minutes, description, position, created_by)
    select id, name, kind, emoji, color, minutes, description, position, created_by from session_types;
  end if;

  update schedule_sessions
     set event_type_id = type_id, type_id = null
   where event_id is not null and type_id is not null
     and exists (select 1 from event_session_types e where e.id = schedule_sessions.type_id);
end $$;

commit;
