-- Inbound calls also return the matched contact's state, so the voicemail greeting can say "Chabad of <State>".
create or replace function public.voice_resolve_inbound(p_key text, p_from text, p_to text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_org uuid; m record; v_ring text[]; v_state text;
begin
  if not public.messaging_key_ok(p_key) then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select c.org_id into v_org from public.outreach_channels c
   where c.status = 'active' and right(regexp_replace(c.address, '\D', '', 'g'), 10) = right(regexp_replace(coalesce(p_to,''), '\D', '', 'g'), 10) limit 1;
  if v_org is null then select o.id into v_org from public.organizations o order by o.created_at limit 1; end if;
  select * into m from public.match_contact_address(p_key, v_org, 'phone', p_from) limit 1;
  if m.household_id is not null then select h.state into v_state from public.households h where h.id = m.household_id; end if;
  select coalesce(array_agg(vc.user_id::text), '{}') into v_ring
    from public.voice_clients vc join public.profiles pr on pr.id = vc.user_id
   where pr.org_id = v_org and pr.status = 'approved' and vc.last_seen > now() - interval '12 hours';
  return jsonb_build_object('org_id', v_org, 'household_id', m.household_id, 'person_id', m.person_id, 'name', m.name, 'state', v_state, 'ring', to_jsonb(v_ring));
end $$;
