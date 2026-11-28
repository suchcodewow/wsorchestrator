-- build_retries_and_routine_checks: what the runner needs to finish a workshop
-- build by itself when the first attempt does not, and to check every hour
-- that what builds depend on still works.
--
--   workshop_runs.build_heartbeat_at — refreshed by the execution building the
--     run; stale means the build was killed, and the scheduler restarts it.
--   workshop_runs.auto_retries — how many times it has been restarted on its
--     own, bounded so a build that cannot succeed reaches a person.
--   workshop_runs.retry_at — when the scheduler starts the next automatic try.
--   routine_checks — the last result of each hourly check, for the Timed Jobs
--     tab and for alerting Slack only when a result changes.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns and table created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.workshop_runs') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table workshop_runs add column if not exists build_heartbeat_at timestamp with time zone;
  alter table workshop_runs add column if not exists auto_retries integer not null default 0;
  alter table workshop_runs add column if not exists retry_at timestamp with time zone;

  create table if not exists routine_checks (
    key text primary key,
    label text not null,
    status text not null,
    detail text not null,
    checked_at timestamp with time zone not null default now(),
    changed_at timestamp with time zone not null default now(),
    notified_at timestamp with time zone
  );
end $$;

commit;
