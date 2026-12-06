-- Replies to the daily Team Notifications message: the app reads the thread
-- of each message it posts and acts on a Training administrator's reply
-- (`lib/cohorts/team-replies.ts`, docs/team-notification-replies.md).
--
--   * audit_via              gains 'slack', for a change made from a reply
--   * slack_team_posts       each message a live run posted, whom it named,
--                            and the newest reply read in its thread
--   * slack_team_replies     each reply read, and what came of it; its key
--                            is the claim, so no reply is acted on twice
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — the enum value and both tables are added
--   * already migrated — every step is a guarded no-op

begin;

-- ALTER TYPE ... ADD VALUE is transactional on PG 12+ as long as the new value
-- is not *used* in the same transaction, and nothing here uses it.
do $$
begin
  if to_regtype('audit_via') is not null then
    execute 'alter type audit_via add value if not exists ''slack''';
  end if;
end $$;

do $$
begin
  if to_regclass('public.users') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists slack_team_posts (
    id uuid primary key default gen_random_uuid(),
    channel_id text not null,
    ts text not null,
    people jsonb not null,
    last_reply_ts text,
    posted_at timestamptz not null default now()
  );
  create unique index if not exists slack_team_posts_message_idx on slack_team_posts (channel_id, ts);
  create index if not exists slack_team_posts_posted_idx on slack_team_posts (posted_at);

  create table if not exists slack_team_replies (
    post_id uuid not null references slack_team_posts (id) on delete cascade,
    ts text not null,
    slack_user_id text not null,
    actor_id text references users (id) on delete set null,
    text text not null,
    outcome text,
    changes jsonb,
    at timestamptz not null default now(),
    primary key (post_id, ts),
    constraint slack_team_replies_outcome_check
      check (outcome is null or outcome in ('not_admin', 'ignored', 'unclear', 'changed', 'failed'))
  );
end $$;

commit;
