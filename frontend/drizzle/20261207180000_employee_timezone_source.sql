-- Where an employee's time zone came from, so the HiBob sync may refresh the
-- ones it took from Slack and leave alone any a person gave.
--
--   * employees.timezone_source   'slack' (set by the sync, refreshed by it) or
--                                 'form' (the Pre-Bootcamp answer, never replaced);
--                                 null for a zone stored before this, which is
--                                 kept as it is, and for no zone at all
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — column added, existing zones left unsourced
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.employees') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table employees add column if not exists timezone_source text;
end $$;

commit;
