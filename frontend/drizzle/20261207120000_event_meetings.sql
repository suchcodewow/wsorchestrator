-- An event's Meetings tab: a switch (off until turned on), a second switch for
-- whether Google emails guests (off: silent), and a title and description for
-- each track's meetings. Sync now and Preview make a Google meeting on the GTM
-- calendar for each full day of each track and invite everyone attending it.
--
--   * events.meetings_enabled, meetings_send_updates   both off for every event so far
--   * event_tracks.meeting_title, meeting_description  blank: the track's name, and no description
--   * event_meetings        the calendar event made for a track's day, and whom it invited
--   * event_meeting_runs    each run or preview, one running per event
--   * event_meeting_changes what a run did, or would have, to each meeting and guest
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.events') is null or to_regclass('public.event_tracks') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table events add column if not exists meetings_enabled boolean not null default false;
  alter table events add column if not exists meetings_send_updates boolean not null default false;
  alter table event_tracks add column if not exists meeting_title text not null default '';
  alter table event_tracks add column if not exists meeting_description text not null default '';

  create table if not exists event_meetings (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references events (id) on delete cascade,
    track_id uuid references event_tracks (id) on delete set null,
    day date not null,
    google_event_id text not null,
    guests text[] not null default '{}',
    title text not null default '',
    description text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create unique index if not exists event_meetings_track_day_idx on event_meetings (track_id, day);
  create index if not exists event_meetings_event_idx on event_meetings (event_id, day);

  create table if not exists event_meeting_runs (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references events (id) on delete cascade,
    trigger text not null,
    triggered_by text references users (id) on delete set null,
    status text not null default 'running',
    dry_run boolean not null,
    started_at timestamptz not null default now(),
    finished_at timestamptz,
    created integer not null default 0,
    invited integer not null default 0,
    removed integer not null default 0,
    failures integer not null default 0,
    error text,
    notes jsonb not null default '[]'::jsonb,
    constraint event_meeting_runs_trigger_check check (trigger in ('schedule', 'manual')),
    constraint event_meeting_runs_status_check check (status in ('running', 'succeeded', 'failed'))
  );
  create index if not exists event_meeting_runs_event_idx on event_meeting_runs (event_id, started_at);
  create unique index if not exists event_meeting_runs_one_running_idx on event_meeting_runs (event_id) where status = 'running';

  create table if not exists event_meeting_changes (
    id uuid primary key default gen_random_uuid(),
    run_id uuid not null references event_meeting_runs (id) on delete cascade,
    track_name text not null,
    day date,
    action text not null,
    email text not null default '',
    detail text,
    at timestamptz not null default now()
  );
  create index if not exists event_meeting_changes_run_idx on event_meeting_changes (run_id, at);
end $$;

commit;
