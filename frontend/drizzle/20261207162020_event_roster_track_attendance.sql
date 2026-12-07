-- Required or optional per track, not only per person. Someone can be required
-- for one track of an event and optional for another; the roster used to keep
-- one answer for the whole person (event_roster.attendance, still kept: required
-- if any of their tracks requires them).
--
--   * event_roster_tracks.attendance  'required' | 'optional', filled from the
--                                     person's own until the next roster refresh
--                                     works it out track by track
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — column added and filled
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.event_roster_tracks') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'event_roster_tracks' and column_name = 'attendance') then
    alter table event_roster_tracks add column attendance text not null default 'required';
    update event_roster_tracks rt set attendance = r.attendance from event_roster r where r.id = rt.roster_id;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'event_roster_tracks_attendance_check') then
    alter table event_roster_tracks
      add constraint event_roster_tracks_attendance_check check (attendance in ('required', 'optional'));
  end if;
end $$;

commit;
