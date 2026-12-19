-- An event's hotel is the event's, not each track's, and every attendee picks
-- their own nights within it on the RSVP.
--
--   * events.hotel_from/hotel_to     the first check-in and last check-out
--                                    date, copied from its tracks: the first
--                                    of their nights to the morning after the
--                                    last
--   * event_tracks.hotel_from/to     left in place, no longer read or written
--   * event_rsvp_responses
--       .hotel_arrival/departure     the nights someone picked
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns added and the hotels copied
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.events') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table events add column if not exists hotel_from date;
  alter table events add column if not exists hotel_to date;
  alter table event_rsvp_responses add column if not exists hotel_arrival date;
  alter table event_rsvp_responses add column if not exists hotel_departure date;

  update events e
     set hotel_from = h.check_in, hotel_to = h.check_out
    from (select t.event_id,
                 min(ev.start_date + t.hotel_from - 1) as check_in,
                 max(ev.start_date + t.hotel_to) as check_out
            from event_tracks t join events ev on ev.id = t.event_id
           where t.hotel_from is not null
           group by t.event_id) h
   where h.event_id = e.id and e.hotel_from is null;

  alter table events drop constraint if exists events_hotel_check;
  alter table events add constraint events_hotel_check
    check ((hotel_from is null) = (hotel_to is null) and (hotel_from is null or hotel_to > hotel_from));
  alter table event_rsvp_responses drop constraint if exists event_rsvp_responses_hotel_check;
  alter table event_rsvp_responses add constraint event_rsvp_responses_hotel_check
    check ((hotel_arrival is null) = (hotel_departure is null) and (hotel_arrival is null or hotel_departure > hotel_arrival));
end $$;

commit;
