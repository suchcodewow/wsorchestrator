-- Contribute: the Harness projects a capture reads, as ticked in the Capture dialog.
-- Null reads every project in the workshop's org.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * already migrated — a guarded no-op

begin;

do $$
begin
  if to_regclass('public.contribution_captures') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if not exists (select 1 from information_schema.columns where table_name = 'contribution_captures' and column_name = 'projects') then
    alter table contribution_captures add column projects text[];
  end if;
end $$;

commit;
