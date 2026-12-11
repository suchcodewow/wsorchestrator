-- The active bootcamp's Meetings tab: like an event's, it makes a timed Google meeting on the Revenue
-- Enablement calendar for each full day of each class (Bootcamp, Intermediate) and invites the cohort.
--
--   * bootcamps.meetings_enabled / meetings_send_updates   the tab's two switches, off until turned on
--   * bootcamp_meeting_classes   each class's title, description and first-day-start / last-day-end
--   * bootcamp_meetings          the calendar events the sync made, with whom it invited
--   * bootcamp_meeting_runs      each sync and preview
--   * bootcamp_meeting_changes   what each run did, or would have
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.bootcamps') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table bootcamps add column if not exists meetings_enabled boolean not null default false;
  alter table bootcamps add column if not exists meetings_send_updates boolean not null default false;

  create table if not exists bootcamp_meeting_classes (
    bootcamp_id uuid not null references bootcamps(id) on delete cascade,
    class text not null,
    title text not null default '',
    description text not null default '',
    first_day_start text not null default '07:00',
    last_day_end text not null default '17:00',
    primary key (bootcamp_id, class),
    constraint bootcamp_meeting_classes_class_check check (class in ('btc', 'int')),
    constraint bootcamp_meeting_classes_times_check check (
      first_day_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and last_day_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    )
  );

  create table if not exists bootcamp_meetings (
    id uuid primary key default gen_random_uuid(),
    bootcamp_id uuid not null references bootcamps(id) on delete cascade,
    class text not null,
    day date not null,
    google_event_id text not null,
    guests text[] not null default '{}',
    title text not null default '',
    description text not null default '',
    timing text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint bootcamp_meetings_class_check check (class in ('btc', 'int'))
  );
  create unique index if not exists bootcamp_meetings_class_day_idx on bootcamp_meetings (bootcamp_id, class, day);

  create table if not exists bootcamp_meeting_runs (
    id uuid primary key default gen_random_uuid(),
    bootcamp_id uuid not null references bootcamps(id) on delete cascade,
    trigger text not null,
    triggered_by text references users(id) on delete set null,
    status text not null default 'running',
    dry_run boolean not null,
    started_at timestamptz not null default now(),
    finished_at timestamptz,
    created integer not null default 0,
    invited integer not null default 0,
    removed integer not null default 0,
    failures integer not null default 0,
    error text,
    notes jsonb not null default '[]',
    constraint bootcamp_meeting_runs_trigger_check check (trigger in ('schedule', 'manual')),
    constraint bootcamp_meeting_runs_status_check check (status in ('running', 'succeeded', 'failed'))
  );
  create index if not exists bootcamp_meeting_runs_bootcamp_idx on bootcamp_meeting_runs (bootcamp_id, started_at);
  create unique index if not exists bootcamp_meeting_runs_one_running_idx on bootcamp_meeting_runs (bootcamp_id) where status = 'running';

  create table if not exists bootcamp_meeting_changes (
    id uuid primary key default gen_random_uuid(),
    run_id uuid not null references bootcamp_meeting_runs(id) on delete cascade,
    class_name text not null,
    day date,
    action text not null,
    email text not null default '',
    detail text,
    at timestamptz not null default now()
  );
  create index if not exists bootcamp_meeting_changes_run_idx on bootcamp_meeting_changes (run_id, at);
end $$;

commit;
