-- An Events rule's "matches" and "does not match" become "contains" and "does
-- not contain": the value is found anywhere in the field, with no asterisks to
-- type. Each saved rule's operator is renamed, and the asterisks at either end
-- of its values, which said the same thing, are dropped.
--
--   * event_rule_groups.rules        matches → contains,
--                                    not_matches → not_contains,
--                                    "*President*" → "President"
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — every rule using the old operators is rewritten
--   * already migrated — no rule uses them, so nothing changes

begin;

do $$
begin
  if to_regclass('public.event_rule_groups') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  update event_rule_groups g
     set rules = (
           select jsonb_agg(
                    case when r ->> 'operator' in ('matches', 'not_matches') then
                      jsonb_set(
                        jsonb_set(r, '{operator}', to_jsonb(case r ->> 'operator' when 'matches' then 'contains' else 'not_contains' end)),
                        '{values}',
                        (select coalesce(jsonb_agg(regexp_replace(v, '^\*+|\*+$', '', 'g') order by n), '[]'::jsonb)
                           from jsonb_array_elements_text(r -> 'values') with ordinality as vals(v, n))
                      )
                    else r end
                    order by ord)
             from jsonb_array_elements(g.rules) with ordinality as x(r, ord)
         ),
         updated_at = now()
   where exists (select 1 from jsonb_array_elements(g.rules) r where r ->> 'operator' in ('matches', 'not_matches'));
end $$;

commit;
