-- An event may let those far from its time zone arrive two days early.
--
--   * events.early_arrival       whether those more than early_arrival_zones
--                                time zones away may check in two days before
--                                their first track; off for every event
--   * events.early_arrival_zones the distance, in hours of UTC offset; 3
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns added
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.events') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table events add column if not exists early_arrival boolean not null default false;
  alter table events add column if not exists early_arrival_zones integer not null default 3;
end $$;

commit;
