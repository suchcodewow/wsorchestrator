-- An event's Custom jobs: a prompt run on a schedule while the event is
-- active, with the sheets and Slack channels it may use, and every run kept
-- with the changes it made so the latest run can be undone.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — tables created
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.events') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists event_custom_jobs (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references events (id) on delete cascade,
    name text not null,
    prompt text not null,
    cron text not null,
    time_zone text not null default 'UTC',
    enabled boolean not null default true,
    scheduled_for timestamptz,
    last_started_at timestamptz,
    last_status text,
    last_detail text,
    created_by text references users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists event_custom_jobs_event_idx on event_custom_jobs (event_id);

  create table if not exists event_custom_job_sheets (
    id uuid primary key default gen_random_uuid(),
    job_id uuid not null references event_custom_jobs (id) on delete cascade,
    name text not null,
    url text not null,
    spreadsheet_id text not null,
    title text not null default '',
    verified_at timestamptz not null default now()
  );
  create index if not exists event_custom_job_sheets_job_idx on event_custom_job_sheets (job_id);

  create table if not exists event_custom_job_channels (
    id uuid primary key default gen_random_uuid(),
    job_id uuid not null references event_custom_jobs (id) on delete cascade,
    name text not null,
    channel_id text not null,
    channel_name text not null default '',
    verified_at timestamptz not null default now()
  );
  create index if not exists event_custom_job_channels_job_idx on event_custom_job_channels (job_id);

  create table if not exists event_custom_job_runs (
    id uuid primary key default gen_random_uuid(),
    job_id uuid not null references event_custom_jobs (id) on delete cascade,
    trigger text not null,
    status text not null default 'running',
    started_at timestamptz not null default now(),
    finished_at timestamptz,
    started_by text references users (id) on delete set null,
    summary text,
    error text,
    undone_at timestamptz,
    undone_by text references users (id) on delete set null,
    undo_note text
  );
  create index if not exists event_custom_job_runs_job_idx on event_custom_job_runs (job_id, started_at);

  create table if not exists event_custom_job_changes (
    id uuid primary key default gen_random_uuid(),
    run_id uuid not null references event_custom_job_runs (id) on delete cascade,
    seq integer not null,
    kind text not null,
    applied boolean not null default true,
    roster_id uuid,
    label text not null,
    before jsonb,
    after jsonb,
    undone boolean not null default false,
    undo_note text
  );
  create index if not exists event_custom_job_changes_run_idx on event_custom_job_changes (run_id, seq);
end $$;

commit;
