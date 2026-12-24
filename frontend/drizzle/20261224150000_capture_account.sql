-- Contribute's Capture Content: a capture of a Harness account's own content,
-- read whole with one of the person's saved tokens, beside the capture of a
-- live workshop.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns added
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.contribution_captures') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table contribution_captures add column if not exists kind text not null default 'workshop';
  alter table contribution_captures add column if not exists harness_token_id uuid references harness_tokens(id) on delete set null;
  alter table contribution_captures add column if not exists account_level boolean not null default false;
  alter table contribution_captures add column if not exists orgs text[];
end
$$;

commit;
