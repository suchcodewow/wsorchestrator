-- Day checklists for every track: the SE tracks keep their own instead of
-- sharing their class's. Items already on Bootcamp or Intermediate stay there.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — the track check widened
--   * already migrated — the check dropped and added again, the same
--   * event checklists exist (event_id column) — skipped: 20261203110016_event_checklists.sql
--     owns the check from then on, and an event item's track is an event track id,
--     which this narrower check would reject, failing every deploy

begin;

do $$
begin
  if to_regclass('public.schedule_checklist_items') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'schedule_checklist_items' and column_name = 'event_id'
  ) then
    raise notice 'event checklists exist — the track check is theirs now, skipped';
    return;
  end if;

  alter table schedule_checklist_items drop constraint if exists schedule_checklist_items_track_check;
  alter table schedule_checklist_items
    add constraint schedule_checklist_items_track_check check (track in ('btc', 'int', 'btc_se', 'int_se'));
end $$;

commit;
