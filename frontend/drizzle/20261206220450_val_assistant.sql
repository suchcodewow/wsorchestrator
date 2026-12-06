-- Val answers questions in Slack (`lib/val/`, docs/val-assistant.md).
--
--   * val_channels    the channels Val answers in, edited on Admin Settings →
--                     Allow Channel Responses; starts with #enablement-team
--   * val_messages    each Slack message Val took up; its key, the message
--                     itself, is the claim, so no message is answered twice
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — both tables are added, and the first channel
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.users') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if to_regclass('public.val_channels') is null then
    create table val_channels (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      note text not null default '',
      created_by text references users (id) on delete set null,
      created_at timestamptz not null default now()
    );
    create unique index val_channels_name_idx on val_channels (name);
    -- Only when the table is new, so removing it later is not undone by a re-run.
    insert into val_channels (name, note) values ('enablement-team', 'The Training team''s own channel');
  end if;

  create table if not exists val_messages (
    channel_id text not null,
    ts text not null,
    slack_user_id text not null,
    actor_id text references users (id) on delete set null,
    kind text not null,
    intent text,
    status text not null default 'claimed',
    tools jsonb,
    at timestamptz not null default now(),
    primary key (channel_id, ts),
    constraint val_messages_kind_check check (kind in ('dm', 'mention', 'team_reply')),
    constraint val_messages_intent_check
      check (intent is null or intent in ('refused', 'track_change', 'question', 'chatter')),
    constraint val_messages_status_check check (status in ('claimed', 'answered', 'failed'))
  );
end $$;

commit;
