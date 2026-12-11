-- Instructor Sessions on the active bootcamp's Meetings tab: while on, the sync also makes one Google
-- meeting for each Main and Breakout session, for whoever leads or helps with it.
--
--   * bootcamps.meetings_sessions        the switch, off until turned on
--   * bootcamp_session_meetings          the calendar event made for each session, with whom it invited
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.bootcamps') is null or to_regclass('public.schedule_sessions') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table bootcamps add column if not exists meetings_sessions boolean not null default false;

  create table if not exists bootcamp_session_meetings (
    id uuid primary key default gen_random_uuid(),
    bootcamp_id uuid not null references bootcamps(id) on delete cascade,
    session_id uuid references schedule_sessions(id) on delete set null,
    day date not null,
    google_event_id text not null,
    guests text[] not null default '{}',
    title text not null default '',
    description text not null default '',
    timing text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create unique index if not exists bootcamp_session_meetings_session_idx on bootcamp_session_meetings (session_id);
  create index if not exists bootcamp_session_meetings_bootcamp_idx on bootcamp_session_meetings (bootcamp_id, day);
end $$;

commit;
