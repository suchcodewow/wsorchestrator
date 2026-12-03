-- Coach Canary's Enterprise Developer experience keeps its finished runs in
-- mimir_experience_progress beside the Developer and the Enterprise Security
-- Team, so the table's check on experience now allows 'enterprise-developer'.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — the check is replaced with one that allows it
--   * already migrated — the same check is dropped and added again

begin;

do $$
begin
  if to_regclass('public.mimir_experience_progress') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table mimir_experience_progress drop constraint if exists mimir_experience_progress_experience_check;
  alter table mimir_experience_progress
    add constraint mimir_experience_progress_experience_check
    check (experience in ('developer', 'enterprise-developer', 'security'));
end
$$;

commit;
