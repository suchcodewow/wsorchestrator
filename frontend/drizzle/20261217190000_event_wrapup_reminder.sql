-- Daily "all tracks have wrapped up but the event is still active" direct
-- messages. events.slack_wrapup_reminded_on is the America/New_York day they
-- last went out, so a retried tick messages no one twice.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — column added
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.events') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table events add column if not exists slack_wrapup_reminded_on date;
end $$;

commit;
