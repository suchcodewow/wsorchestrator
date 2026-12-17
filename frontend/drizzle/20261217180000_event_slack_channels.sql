-- A Slack channel for each track of an event, and public/private/off for every
-- channel, the event's own included.
--
--   * events.slack_channel_mode        public (as before), private, or off
--   * event_tracks.slack_channel       the track channel's name; blank for the track's name
--   * event_tracks.slack_channel_mode  public, private, or off (off until turned on)
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns added
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.events') is null or to_regclass('public.event_tracks') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table events add column if not exists slack_channel_mode text not null default 'public';
  alter table event_tracks add column if not exists slack_channel text not null default '';
  alter table event_tracks add column if not exists slack_channel_mode text not null default 'off';

  if not exists (select 1 from pg_constraint where conname = 'events_slack_channel_mode_check') then
    alter table events add constraint events_slack_channel_mode_check check (slack_channel_mode in ('public', 'private', 'off'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'event_tracks_slack_channel_check') then
    alter table event_tracks add constraint event_tracks_slack_channel_check
      check (slack_channel = '' or slack_channel ~ '^[a-z0-9][a-z0-9_-]{0,79}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'event_tracks_slack_channel_mode_check') then
    alter table event_tracks add constraint event_tracks_slack_channel_mode_check check (slack_channel_mode in ('public', 'private', 'off'));
  end if;
end $$;

commit;
