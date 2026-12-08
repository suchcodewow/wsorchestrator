-- Harness books a hotel per track, not per event, and an RSVP answers per track.
--
--   * event_tracks.hotel                  whether Harness books a hotel for the
--                                         track; the days are the track's own
--   * events.hotel_from / hotel_to        left in place, no longer read or written
--   * event_rsvp_responses.track_ids      the tracks they will attend; null for
--                                         every track they are on, as every RSVP
--                                         saved before this means
--   * event_rsvp_responses.local          "I'm local: no hotel needed"
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns added; the tracks of an event that had a hotel
--                        are marked as having one
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.event_tracks') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if not exists (select 1 from information_schema.columns where table_name = 'event_tracks' and column_name = 'hotel') then
    alter table event_tracks add column hotel boolean not null default false;
    update event_tracks t set hotel = true
      from events e
     where e.id = t.event_id and e.hotel_from is not null;
  end if;

  alter table event_rsvp_responses add column if not exists track_ids uuid[];
  alter table event_rsvp_responses add column if not exists local boolean not null default false;
end $$;

commit;
