-- Checklists for events, in the table bootcamps use: a checklist item now
-- belongs to a bootcamp's track-day or to an event track's.
--
--   * schedule_checklist_items.bootcamp_id   now nullable; exactly one of it
--                                            and event_id is set
--   * event_id, event_track_id               an event's item: its `track` is
--                                            the event track's id as text, as
--                                            a session's is
--   * mentions                               a tag on an event's checklist
--                                            item, as well as on its comments
--
-- Prep Day stays a bootcamp's: day 0 is only ever on its Bootcamp track. A
-- bootcamp's rows are unchanged, and the new checks require of them what was
-- required before.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns, checks and index created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.schedule_checklist_items') is null or to_regclass('public.events') is null
     or to_regclass('public.event_tracks') is null or to_regclass('public.mentions') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table schedule_checklist_items alter column bootcamp_id drop not null;
  alter table schedule_checklist_items add column if not exists event_id uuid;
  alter table schedule_checklist_items add column if not exists event_track_id uuid;
  if not exists (select 1 from pg_constraint where conname = 'schedule_checklist_items_event_id_events_id_fk') then
    alter table schedule_checklist_items add constraint schedule_checklist_items_event_id_events_id_fk
      foreign key (event_id) references events (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'schedule_checklist_items_event_track_id_event_tracks_id_fk') then
    alter table schedule_checklist_items add constraint schedule_checklist_items_event_track_id_event_tracks_id_fk
      foreign key (event_track_id) references event_tracks (id) on delete cascade;
  end if;
  alter table schedule_checklist_items drop constraint if exists schedule_checklist_items_track_check;
  alter table schedule_checklist_items add constraint schedule_checklist_items_track_check check (
    (bootcamp_id is not null and event_id is null and event_track_id is null and track in ('btc', 'int', 'btc_se', 'int_se'))
    or (bootcamp_id is null and event_id is not null and event_track_id is not null and track = event_track_id::text)
  );
  create index if not exists schedule_checklist_items_event_idx on schedule_checklist_items (event_id, track, day, created_at);

  alter table mentions drop constraint if exists mentions_one_schedule_check;
  alter table mentions add constraint mentions_one_schedule_check
    check (num_nonnulls(bootcamp_id, event_id) = 1 and (event_id is null or comment_id is not null or checklist_item_id is not null));
end $$;

commit;
