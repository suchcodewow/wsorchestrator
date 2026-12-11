-- A facility's time zone: the zone its bootcamps' sessions are held in, which the Meetings tab's
-- calendar invites are sent in. Eastern until someone changes it; the Dallas facility is Central.
--
--   * facilities.timezone    IANA name, America/New_York by default
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.facilities') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if not exists (select 1 from information_schema.columns where table_name = 'facilities' and column_name = 'timezone') then
    alter table facilities add column timezone text not null default 'America/New_York';
    update facilities set timezone = 'America/Chicago' where lower(name) = 'temp dallas facility';
  end if;
end $$;

commit;
