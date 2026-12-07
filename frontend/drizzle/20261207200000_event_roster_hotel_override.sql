-- An organizer may set the days someone checks in to and out of an event's hotel
-- by hand, whatever their window or their own RSVP says.
--
--   * event_roster.hotel_arrival_override / hotel_departure_override
--                                   both set, or both null for no override; it
--                                   stands in for the nights the person picked
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns added, no one overridden
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.event_roster') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table event_roster add column if not exists hotel_arrival_override date;
  alter table event_roster add column if not exists hotel_departure_override date;

  alter table event_roster drop constraint if exists event_roster_hotel_override_check;
  alter table event_roster add constraint event_roster_hotel_override_check
    check ((hotel_arrival_override is null) = (hotel_departure_override is null)
           and (hotel_arrival_override is null or hotel_departure_override > hotel_arrival_override));
end $$;

commit;
