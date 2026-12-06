-- 1.9.32: Maine, Chanukah 5787 visits default Who went to "Mendel Greisman & Tzemach Cohen".
-- Same rule as SEASON_VISITOR_DEFAULTS in lib/visited.ts. Only fills a blank visited_by on insert, so it stays editable.
create or replace function public.contact_visits_set_visited_by()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if new.visited_by is null or btrim(new.visited_by) = '' then
    if lower(regexp_replace(btrim(coalesce(new.visited, '')), '\s+', ' ', 'g')) = 'chanukah 5787'
      and exists (
        select 1 from public.households h
        where h.id = new.household_id and public.state_code(h.state) = 'ME'
      ) then
      new.visited_by := 'Mendel Greisman & Tzemach Cohen';
    else
      new.visited_by := public.visit_default_visited_by(
        new.household_id,
        new.project_id,
        coalesce(new.created_by, auth.uid())
      );
    end if;
  end if;
  return new;
end;
$fn$;

revoke all on function public.contact_visits_set_visited_by() from public, anon, authenticated;
