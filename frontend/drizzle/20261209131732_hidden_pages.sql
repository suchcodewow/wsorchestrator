-- The sidebar pages an administrator has hidden for everyone, for the Enabled
-- Pages tab under Admin Settings. One row per hidden page, keyed by its
-- sidebar entry's href; no row means shown.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — the table created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.users') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists hidden_pages (
    href text primary key,
    hidden_by text
      constraint hidden_pages_hidden_by_users_id_fk references users (id) on delete set null,
    hidden_at timestamptz not null default now()
  );
end $$;

commit;
