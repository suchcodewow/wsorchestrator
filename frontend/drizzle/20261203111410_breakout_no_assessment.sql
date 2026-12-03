-- "No assessment" for a breakout: picked on purpose, so the schedule stops
-- warning that it has none, and eVals settings stops listing it among the
-- breakouts still to be given one. A bootcamp breakout picks it or an eVals
-- assessment; an event's breakouts always have it, since eVals scores a
-- bootcamp class.
--
--   * schedule_sessions.no_assessment   false for every session so far, so
--                                        nothing already warned about stops
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — column and check created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.schedule_sessions') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table schedule_sessions add column if not exists no_assessment boolean not null default false;
  alter table schedule_sessions drop constraint if exists schedule_sessions_no_assessment_check;
  alter table schedule_sessions add constraint schedule_sessions_no_assessment_check
    check (not no_assessment or (kind = 'breakout' and assessment_id is null));
end $$;

commit;
