-- Events: Active or Complete, set by hand, any number of them active; and an
-- event's day 1 is the first day of its earliest track, since its tracks now
-- each take their own dates and the event no longer has a start of its own.
-- Re-runnable.

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_name = 'events' and column_name = 'status') then
    alter table events add column status text not null default 'active';
    alter table events add constraint events_status_check check (status in ('active', 'complete'));
    -- What the list hid as past, it now hides as complete.
    update events e
       set status = 'complete'
     where e.start_date + (coalesce((select max(t.start_day + t.days - 1) from event_tracks t where t.event_id = e.id), 1) - 1) < current_date;
  end if;
end $$;

create index if not exists events_status_idx on events (status, start_date);

-- Day 1 moves to the earliest track's first day, and every track's days and
-- hotel nights with it, so each keeps its dates. A hotel night before the new
-- night 0 holds day 1 where it is.
with shift as (
  select t.event_id as id, least(min(t.start_day) - 1, coalesce(min(t.hotel_from), 90)) as by
    from event_tracks t
   group by t.event_id
), moved as (
  update event_tracks t
     set start_day = t.start_day - s.by,
         hotel_from = t.hotel_from - s.by,
         hotel_to = t.hotel_to - s.by
    from shift s
   where t.event_id = s.id and s.by > 0
  returning 1
)
update events e
   set start_date = e.start_date + s.by
  from shift s
 where e.id = s.id and s.by > 0;

commit;
