-- workshops_rename: what the app called "events" (the workshop orchestrator)
-- is now "workshops", so the new Events area can take the name. The database
-- names follow the code:
--
--   * type   site_role              → workshop_role
--   * column users.site_role        → users.workshop_role
--   * column user_invites.event_role → user_invites.workshop_role
--   * type   event_mode             → workshop_mode
--
-- Saved paths move with the pages: /events → /workshops and /settings →
-- /workshop-settings, in page tours and in everyone's starred tabs.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — each name and path is renamed
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.users') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if to_regtype('site_role') is not null and to_regtype('workshop_role') is null then
    alter type site_role rename to workshop_role;
  end if;

  if to_regtype('event_mode') is not null and to_regtype('workshop_mode') is null then
    alter type event_mode rename to workshop_mode;
  end if;

  if exists (select 1 from information_schema.columns where table_name = 'users' and column_name = 'site_role') then
    alter table users rename column site_role to workshop_role;
  end if;

  if exists (select 1 from information_schema.columns where table_name = 'user_invites' and column_name = 'event_role') then
    alter table user_invites rename column event_role to workshop_role;
  end if;

  -- A tour written for a page that moved follows it, unless one is already there.
  if to_regclass('public.page_tours') is not null then
    update page_tours t
       set path_pattern = new.pattern,
           path_regex = '^' || regexp_replace(new.pattern, '\[[^/]+\]', '[^/]+', 'g') || '$'
      from (select id,
                   case
                     when path_pattern = '/events' or path_pattern like '/events/%' then '/workshops' || substr(path_pattern, 8)
                     when path_pattern = '/settings' or path_pattern ~ '^/settings/(org-secrets|templates|repos)(/|$)'
                       then '/workshop-settings' || substr(path_pattern, 10)
                   end as pattern
              from page_tours) new
     where new.id = t.id
       and new.pattern is not null
       and not exists (select 1 from page_tours o where o.path_pattern = new.pattern);
  end if;

  -- Starred tabs keep their order; only the href of one on a moved page changes.
  update users
     set favorite_tabs = (
       select jsonb_agg(
                case
                  when e->>'href' ~ '^/events(/|$)'
                    then jsonb_set(e, '{href}', to_jsonb('/workshops' || substr(e->>'href', 8)))
                  when e->>'href' ~ '^/settings/(org-secrets|templates|repos)(/|$)'
                    then jsonb_set(e, '{href}', to_jsonb('/workshop-settings' || substr(e->>'href', 10)))
                  else e
                end
                order by ord)
         from jsonb_array_elements(favorite_tabs) with ordinality as x(e, ord))
   where favorite_tabs::text ~ '"/(events|settings/(org-secrets|templates|repos))';
end $$;

commit;
