-- 071: RLS speed-up. Same access rules, computed once per query instead of once per row.
--
-- Before: every SELECT on households / people / contact_visits / messages / pre-planner called
-- can_see_household(...) for each row, which re-read the caller's profile, territories and
-- owner profiles every time (0.5-2 s per table for ~1,000 rows).
-- After: visible_household_ids() / editable_household_ids() compute the caller's set of
-- household ids in one set-based query, and the policies test membership in that set.
-- The logic mirrors can_see_household_core / can_edit_household_core exactly; those functions
-- are left in place for inserts, updates and other callers.

create or replace function public.visible_household_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select p.id, p.org_id, p.role, p.leader_id
    from public.profiles p
    where p.id = auth.uid()
      and p.status = 'approved'
      and (p.expires_at is null or p.expires_at >= current_date)
  ),
  terr as (
    select public.state_code(t.state) as sc, btrim(t.area) as area
    from public.territories t, me
    where t.user_id = case when public.role_is_bochur(me.role) then me.leader_id else coalesce(me.leader_id, me.id) end
  )
  select h.id
  from public.households h, me
  where h.org_id = me.org_id
    and (
      (
        me.role = 'admin'
        or h.deleted_by_shliach_at is null
      )
      and case when public.role_is_bochur(me.role) then
        exists (select 1 from public.contact_shares s where s.household_id = h.id and s.bochur_id = me.id)
        and me.leader_id is not null
        and exists (
          select 1 from terr
          where terr.sc = public.state_code(h.state)
            and (terr.area = '' or lower(terr.area) = lower(btrim(coalesce(h.city, ''))))
        )
      else (
        (
          me.role = 'admin'
          and (
            h.shared_with_cora
            or h.owner_id is null
            or not exists (select 1 from public.profiles owner where owner.id = h.owner_id and owner.role = 'shliach')
          )
        )
        or h.owner_id = me.id
        or (me.leader_id is not null and h.owner_id = me.leader_id)
        or exists (select 1 from public.profiles member where member.id = h.owner_id and member.leader_id = me.id)
        or (
          me.role = 'shliach'
          and h.shared_with_cora
          and exists (
            select 1 from terr
            where terr.sc = public.state_code(h.state)
              and (terr.area = '' or lower(terr.area) = lower(btrim(coalesce(h.city, ''))))
          )
        )
        or (
          me.role = 'limited'
          and exists (
            select 1 from public.route_stops rs
            join public.route_assignments ra on ra.route_id = rs.route_id
            where rs.household_id = h.id and ra.user_id = me.id
          )
        )
      ) end
    )
$$;

create or replace function public.editable_household_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select p.id, p.org_id, p.role, p.leader_id
    from public.profiles p
    where p.id = auth.uid()
      and p.status = 'approved'
      and (p.expires_at is null or p.expires_at >= current_date)
      and not public.role_is_bochur(p.role)
      and (p.role = 'admin' or p.can_edit or p.role = 'shliach')
  ),
  terr as (
    select public.state_code(t.state) as sc, btrim(t.area) as area
    from public.territories t, me
    where t.user_id = coalesce(me.leader_id, me.id)
  )
  select h.id
  from public.households h, me
  where h.org_id = me.org_id
    and (
      me.role = 'admin'
      or h.owner_id = me.id
      or (me.leader_id is not null and h.owner_id = me.leader_id)
      or exists (select 1 from public.profiles member where member.id = h.owner_id and member.leader_id = me.id)
      or (
        me.role = 'shliach'
        and h.shared_with_cora
        and exists (
          select 1 from terr
          where terr.sc = public.state_code(h.state)
            and (terr.area = '' or lower(terr.area) = lower(btrim(coalesce(h.city, ''))))
        )
      )
    )
$$;

revoke all on function public.visible_household_ids() from public, anon;
revoke all on function public.editable_household_ids() from public, anon;
grant execute on function public.visible_household_ids() to authenticated, service_role;
grant execute on function public.editable_household_ids() to authenticated, service_role;

-- SELECT policies: same rules, set membership instead of per-row function calls.
alter policy households_select on public.households
  using (id in (select public.visible_household_ids()));

alter policy people_select on public.people
  using (household_id in (select public.visible_household_ids()));

alter policy contact_visits_select on public.contact_visits
  using (org_id = (select public.my_org_id()) and household_id in (select public.visible_household_ids()));

alter policy visits_select on public.visits
  using (org_id = (select public.my_org_id()) and household_id in (select public.visible_household_ids()));

alter policy preplanner_entries_select on public.preplanner_entries
  using (org_id = (select public.my_org_id()) and (select public.access_open()) and household_id in (select public.visible_household_ids()));

alter policy rp_preplanner on public.preplanner_entries
  using ((select public.role_allows('preplanner'::text)))
  with check ((select public.role_allows('preplanner'::text)));

alter policy message_messages_select on public.message_messages
  using (org_id = (select public.my_org_id()) and household_id in (select public.visible_household_ids()));

alter policy message_messages_write on public.message_messages
  using (org_id = (select public.my_org_id()) and household_id in (select public.editable_household_ids()))
  with check (org_id = (select public.my_org_id()) and household_id in (select public.editable_household_ids()));

alter policy message_threads_select on public.message_threads
  using (org_id = (select public.my_org_id()) and household_id in (select public.visible_household_ids()));

alter policy message_threads_write on public.message_threads
  using (org_id = (select public.my_org_id()) and household_id in (select public.editable_household_ids()))
  with check (org_id = (select public.my_org_id()) and household_id in (select public.editable_household_ids()));

alter policy outreach_sends_select on public.outreach_sends
  using (org_id = (select public.my_org_id()) and (select public.access_open()) and ((select public.is_admin()) or actor_id = (select auth.uid())));

alter policy stops_select on public.route_stops
  using (can_see_route(route_id) and (((select public.my_role()) = any (array['admin'::user_role, 'visitor'::user_role])) or household_id in (select public.visible_household_ids())));

-- Views (security definer views owned by postgres): same columns, permission flags read once
-- ("offset 0" keeps the flag subquery from being flattened back into a per-row call).
create or replace view public.people_visible with (security_invoker = false) as
  select pe.id,
    pe.household_id,
    pe.name,
    pe.gender,
    pe.sort_order,
    case when acc.cv then pe.phone else ''::text end as phone,
    case when acc.cv then pe.email else ''::text end as email,
    case when acc.cv then pe.whatsapp else ''::text end as whatsapp,
    case when acc.cv then coalesce(pe.phone2, ''::text) else ''::text end as phone2,
    case when acc.cv then coalesce(pe.phone3, ''::text) else ''::text end as phone3,
    pe.email_opt_out,
    pe.sms_opt_out,
    pe.whatsapp_opt_out,
    case when acc.cv then pe.extra_phones else '{}'::text[] end as extra_phones,
    case when acc.cv then pe.phone_line_types else '{}'::jsonb end as phone_line_types
  from public.people pe
  cross join (select public.can_view_contact() as cv offset 0) acc
  where pe.household_id in (select public.visible_household_ids());

create or replace view public.visits_visible with (security_invoker = false) as
  select v.id,
    v.org_id,
    v.household_id,
    v.visitor_id,
    v.visitor_name,
    v.visit_date,
    v.status,
    case when acc.vh then v.reaction else null::reaction end as reaction,
    case when acc.vh then v.details else ''::text end as details,
    v.follow_up_date,
    v.created_at
  from public.visits v
  cross join (select public.can_view_history() as vh, public.my_org_id() as org offset 0) acc
  where v.org_id = acc.org
    and v.household_id in (select public.visible_household_ids())
    and v.deleted_at is null;

-- Indexes for household lookups that were missing.
create index if not exists route_stops_household_idx on public.route_stops (household_id);
create index if not exists message_messages_household_idx on public.message_messages (household_id);
create index if not exists message_threads_household_idx on public.message_threads (household_id);
create index if not exists profiles_leader_idx on public.profiles (leader_id) where leader_id is not null;
create index if not exists households_alive_idx on public.households (org_id) where deleted_at is null;
