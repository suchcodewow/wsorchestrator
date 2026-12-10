-- Form C, the Diagnostic's retake after Intermediate: the same questions as
-- Form A, sat again to show what was learned. Widens the form check on
-- iris_attempts to allow it.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — the check widened
--   * already migrated — dropped and re-added, which changes nothing

begin;

do $$
begin
  if to_regclass('public.iris_attempts') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table iris_attempts drop constraint if exists iris_attempts_form_check;
  alter table iris_attempts add constraint iris_attempts_form_check check (form in ('A', 'B', 'C'));
end $$;

commit;
