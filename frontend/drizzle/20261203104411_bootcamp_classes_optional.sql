-- A bootcamp's two classes, each optional and on dates of its own: a bootcamp
-- can run just its Bootcamp class, just its Intermediate, or both, and either
-- can start later than the other. Each SE track follows its class.
--
--   * btc_days              now nullable: null holds no Bootcamp class
--   * btc_start_day,        the bootcamp's day the class's day 1 falls on,
--     int_start_day         counted from start_date, which is the earlier
--                           class's first day; 1 for every bootcamp so far
--   * bootcamps_classes_check   at least one class
--
-- Every existing bootcamp has a Bootcamp class and both classes starting on
-- its day 1, which is what it had before.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns and checks created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.bootcamps') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table bootcamps alter column btc_days drop not null;
  alter table bootcamps add column if not exists btc_start_day integer not null default 1;
  alter table bootcamps add column if not exists int_start_day integer not null default 1;
  alter table bootcamps drop constraint if exists bootcamps_classes_check;
  alter table bootcamps add constraint bootcamps_classes_check check (btc_days is not null or int_days is not null);
  alter table bootcamps drop constraint if exists bootcamps_start_days_check;
  alter table bootcamps add constraint bootcamps_start_days_check check (btc_start_day between 1 and 60 and int_start_day between 1 and 60);
end $$;

commit;
