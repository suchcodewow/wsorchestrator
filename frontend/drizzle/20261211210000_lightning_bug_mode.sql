-- lightning bug mode: a per-person setting that draws drifting, glowing dots
-- behind the app. Off for everyone until they turn it on in My settings.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — column added, false for everyone
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.users') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table users add column if not exists lightning_bug_mode boolean not null default false;
end $$;

commit;
