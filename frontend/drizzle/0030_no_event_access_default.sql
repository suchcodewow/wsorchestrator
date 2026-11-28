-- New sign-ins start with no event access.
--
-- Split from 0029 because that file adds the `none` value, and Postgres
-- refuses to use an enum value in the transaction that added it. Only the
-- default changes: every existing user keeps the event role they have.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped; db:push creates the schema outright
--   * already migrated — setting the same default again is a no-op

begin;

do $$
begin
  if to_regclass('public.users') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  -- 20261128204328_workshops_rename.sql renames the column to workshop_role.
  if exists (select 1 from information_schema.columns where table_name = 'users' and column_name = 'site_role') then
    alter table users alter column site_role set default 'none';
  end if;
end $$;

commit;
