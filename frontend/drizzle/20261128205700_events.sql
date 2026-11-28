-- events: the Events area. An event is one gathering at one place (an SKO, a
-- QBR) with any number of tracks, a roster drawn from the HiBob employee list
-- by a rule group, an RSVP form, and its own Access controls, which may name
-- people from outside the company.
--
--   * type   events_role             viewer | administrator, on users and user_invites
--   * table  event_rule_groups       Event Settings → Rules
--   * table  event_rsvp_templates    Event Settings → RSVP Templates
--   * table  events, event_tracks, event_access, event_roster,
--            event_roster_tracks, event_sessions, event_rsvp_responses
--
-- Nothing existing changes: everyone starts with no Events role.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — type, columns and tables created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.users') is null or to_regclass('public.facilities') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if to_regtype('events_role') is null then
    create type events_role as enum ('viewer', 'administrator');
  end if;
  alter table users add column if not exists events_role events_role;
  alter table user_invites add column if not exists events_role events_role;

  create table if not exists event_rule_groups (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    match text not null default 'all',
    rules jsonb not null default '[]'::jsonb,
    created_by text constraint event_rule_groups_created_by_users_id_fk references users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint event_rule_groups_match_check check (match in ('all', 'any'))
  );
  create unique index if not exists event_rule_groups_name_idx on event_rule_groups (lower(name));

  create table if not exists event_rsvp_templates (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    introduction text not null default '',
    questions jsonb not null default '[]'::jsonb,
    created_by text constraint event_rsvp_templates_created_by_users_id_fk references users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create unique index if not exists event_rsvp_templates_name_idx on event_rsvp_templates (lower(name));

  create table if not exists events (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    location text not null default '',
    facility_id uuid constraint events_facility_id_facilities_id_fk references facilities (id) on delete set null,
    start_date date not null,
    rule_group_id uuid constraint events_rule_group_id_event_rule_groups_id_fk references event_rule_groups (id) on delete set null,
    roster_locked boolean not null default false,
    rsvp_open boolean not null default false,
    rsvp_introduction text not null default '',
    rsvp_questions jsonb not null default '[]'::jsonb,
    rsvp_template_id uuid constraint events_rsvp_template_id_event_rsvp_templates_id_fk references event_rsvp_templates (id) on delete set null,
    roster_refreshed_at timestamptz,
    created_by text constraint events_created_by_users_id_fk references users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists events_start_idx on events (start_date);

  create table if not exists event_tracks (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null constraint event_tracks_event_id_events_id_fk references events (id) on delete cascade,
    name text not null,
    position integer not null default 0,
    start_day integer not null default 1,
    days integer not null default 1,
    hotel_from integer,
    hotel_to integer,
    rule_group_id uuid constraint event_tracks_rule_group_id_event_rule_groups_id_fk references event_rule_groups (id) on delete set null,
    created_at timestamptz not null default now(),
    constraint event_tracks_days_check check (days between 1 and 30 and start_day between 1 and 60),
    constraint event_tracks_hotel_check check (
      (hotel_from is null) = (hotel_to is null)
      and (hotel_from is null or hotel_from between 0 and 90 and hotel_to between hotel_from and 90))
  );
  create index if not exists event_tracks_event_idx on event_tracks (event_id, position);

  create table if not exists event_access (
    event_id uuid not null constraint event_access_event_id_events_id_fk references events (id) on delete cascade,
    email text not null,
    level text not null,
    added_by text constraint event_access_added_by_users_id_fk references users (id) on delete set null,
    added_at timestamptz not null default now(),
    constraint event_access_event_id_email_pk primary key (event_id, email),
    constraint event_access_level_check check (level in ('view', 'edit', 'admin'))
  );
  create index if not exists event_access_email_idx on event_access (email);

  create table if not exists event_roster (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null constraint event_roster_event_id_events_id_fk references events (id) on delete cascade,
    email text,
    external boolean not null default false,
    first_name text not null default '',
    last_name text not null default '',
    role text not null default '',
    source text not null,
    excluded boolean not null default false,
    "left" boolean not null default false,
    tracks_pinned boolean not null default false,
    notes text not null default '',
    added_by text constraint event_roster_added_by_users_id_fk references users (id) on delete set null,
    added_at timestamptz not null default now(),
    constraint event_roster_source_check check (source in ('rule', 'added'))
  );
  create unique index if not exists event_roster_email_idx on event_roster (event_id, email) where email is not null;
  create index if not exists event_roster_event_idx on event_roster (event_id, added_at);

  create table if not exists event_roster_tracks (
    roster_id uuid not null constraint event_roster_tracks_roster_id_event_roster_id_fk references event_roster (id) on delete cascade,
    track_id uuid not null constraint event_roster_tracks_track_id_event_tracks_id_fk references event_tracks (id) on delete cascade,
    constraint event_roster_tracks_roster_id_track_id_pk primary key (roster_id, track_id)
  );
  create index if not exists event_roster_tracks_track_idx on event_roster_tracks (track_id);

  create table if not exists event_sessions (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null constraint event_sessions_event_id_events_id_fk references events (id) on delete cascade,
    track_id uuid not null constraint event_sessions_track_id_event_tracks_id_fk references event_tracks (id) on delete cascade,
    day integer not null,
    start_minute integer not null,
    minutes integer not null,
    lane integer not null default 0,
    name text not null,
    description text not null default '',
    emoji text not null default '',
    color text not null default 'slate',
    room_id uuid constraint event_sessions_room_id_facility_rooms_id_fk references facility_rooms (id) on delete set null,
    presenter text not null default '',
    created_by text constraint event_sessions_created_by_users_id_fk references users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint event_sessions_day_check check (day between 1 and 30),
    constraint event_sessions_minutes_check check (minutes between 15 and 600 and minutes % 15 = 0),
    constraint event_sessions_lane_check check (lane between 0 and 2),
    constraint event_sessions_start_check check (start_minute >= 0 and start_minute % 15 = 0 and start_minute + minutes <= 1440)
  );
  create index if not exists event_sessions_day_idx on event_sessions (track_id, day, start_minute);
  create index if not exists event_sessions_event_idx on event_sessions (event_id);

  create table if not exists event_rsvp_responses (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null constraint event_rsvp_responses_event_id_events_id_fk references events (id) on delete cascade,
    email text not null,
    attending boolean not null,
    answers jsonb not null default '{}'::jsonb,
    saved_by text constraint event_rsvp_responses_saved_by_users_id_fk references users (id) on delete set null,
    submitted_at timestamptz not null default now()
  );
  create index if not exists event_rsvp_responses_event_email_idx on event_rsvp_responses (event_id, email, submitted_at);
end $$;

commit;
