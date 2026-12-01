-- New York joins Maine and New Hampshire as a focus state.
-- Same per-project summer-home defaults as 062: Summer projects include summer homes, Chanukah excludes them.
insert into public.project_state_settings (project_id, state, org_id, include_summer_homes)
select p.id, 'NY', p.org_id, (p.name ilike 'summer%')
from public.projects p
where p.name ilike 'summer%' or p.name ilike 'chanukah%'
on conflict (project_id, state) do nothing;
