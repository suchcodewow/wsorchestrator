-- The Events area's lowest role, Events Viewer, is now Events Manager: it keeps
-- everything the viewer could do and also creates events. Renaming the enum value
-- keeps its place below administrator and every user's and invite's existing role.
-- Re-runnable: it does nothing once the value is renamed, or on a database without the type.

begin;

do $$
begin
  if exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'events_role' and e.enumlabel = 'viewer'
  ) then
    alter type events_role rename value 'viewer' to 'manager';
  end if;
end $$;

commit;
