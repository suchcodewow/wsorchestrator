-- An event's Slack channel: on its Slack tab, a switch (off until turned on),
-- the channel's name, and Sync now, which creates the channel if it is
-- missing and adds everyone on the roster not yet in it. Preview runs the same
-- as a dry run. Each run is kept with the cohort sync's, marked with its event.
--
--   * events.slack_enabled, slack_channel   off, and no name of its own, for
--                                           every event so far: a blank name
--                                           is made from the event's
--   * slack_sync_runs.event_id              an event's run; null for the
--                                           cohort sync's, as every run so far
--   * scope 'event'                         what an event's run does
--   * one running sync per event, and one for the cohort, in place of one in
--     all: an event's never waits on the cohort's, nor the cohort's on an event's
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns, checks and index created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.events') is null or to_regclass('public.slack_sync_runs') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table events add column if not exists slack_enabled boolean not null default false;
  alter table events add column if not exists slack_channel text not null default '';
  alter table events drop constraint if exists events_slack_channel_check;
  alter table events add constraint events_slack_channel_check
    check (slack_channel = '' or slack_channel ~ '^[a-z0-9][a-z0-9_-]{0,79}$');

  alter table slack_sync_runs add column if not exists event_id uuid;
  if not exists (select 1 from pg_constraint where conname = 'slack_sync_runs_event_id_events_id_fk') then
    alter table slack_sync_runs add constraint slack_sync_runs_event_id_events_id_fk
      foreign key (event_id) references events (id) on delete cascade;
  end if;
  alter table slack_sync_runs drop constraint if exists slack_sync_runs_scope_check;
  alter table slack_sync_runs add constraint slack_sync_runs_scope_check
    check (scope in ('all', 'channels', 'reminders', 'event') and (scope = 'event') = (event_id is not null));
  drop index if exists slack_sync_runs_one_running_idx;
  create unique index slack_sync_runs_one_running_idx on slack_sync_runs ((coalesce(event_id::text, ''))) where status = 'running';
  create index if not exists slack_sync_runs_event_idx on slack_sync_runs (event_id, started_at);
end $$;

commit;
