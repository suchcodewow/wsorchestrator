-- An event's Google meetings are timed, not all-day: each track's first day starts
-- when its "first day start" says, its last day ends when its "last day end" says,
-- and every other hour of the sync's days is 7:00 AM to 5:00 PM.
--
--   * event_tracks.meeting_first_day_start  HH:MM, 07:00 until someone changes it
--   * event_tracks.meeting_last_day_end     HH:MM, 17:00 until someone changes it
--   * event_meetings.timing                 the hours the calendar event was last
--                                           given, "07:00-17:00 America/Chicago";
--                                           blank for an all-day meeting made
--                                           before this, which the next sync
--                                           rewrites as a timed one
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.event_tracks') is null or to_regclass('public.event_meetings') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table event_tracks add column if not exists meeting_first_day_start text not null default '07:00';
  alter table event_tracks add column if not exists meeting_last_day_end text not null default '17:00';
  alter table event_meetings add column if not exists timing text not null default '';

  if not exists (select 1 from pg_constraint where conname = 'event_tracks_meeting_times_check') then
    alter table event_tracks add constraint event_tracks_meeting_times_check check (
      meeting_first_day_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and meeting_last_day_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    );
  end if;
end $$;

commit;
