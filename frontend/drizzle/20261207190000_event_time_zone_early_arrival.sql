-- An event's location is the time zone it is held in, and it may let those far
-- from it arrive two days early.
--
--   * events.location            was a region: US, EMEA, APAC or LATAM. Each
--                                becomes a time zone in it, America/Chicago,
--                                Europe/Paris, Asia/Singapore and America/Bogota;
--                                an event may be changed to its own. Anything
--                                else becomes blank
--   * events.early_arrival       whether those more than early_arrival_zones
--                                time zones away may check in two days before
--                                their first track; off for every event
--   * events.early_arrival_zones the distance, in hours of UTC offset; 3
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns added and regions turned into zones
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

  update events set location = case location
      when 'US' then 'America/Chicago'
      when 'EMEA' then 'Europe/Paris'
      when 'APAC' then 'Asia/Singapore'
      when 'LATAM' then 'America/Bogota'
      else location end
   where location in ('US', 'EMEA', 'APAC', 'LATAM');
  update events set location = '' where location <> '' and location !~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$';
end $$;

commit;
