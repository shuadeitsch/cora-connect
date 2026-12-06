-- 1.9.35: contacts in a shliach's territory are shared automatically with his approved bochurim.
-- Bochurim only see contacts that have a contact_shares row (and are in their shliach's territory, see
-- visible_household_ids). Before this, shares were only made by hand, so a new bochur saw nothing.
--   * a new contact, a restored contact, or one moved into the territory -> shared with the shliach's bochurim
--   * a bochur who becomes approved / gets a shliach / is renewed        -> gets all live territory contacts
--   * a shliach's territory added or changed                             -> his bochurim get its contacts
-- Triggers are ENABLE ALWAYS so they also run when an approval is done with session_replication_role = replica.
-- Nothing is ever unshared here; a shliach can still unshare by hand (it is not re-shared unless the contact
-- or the bochur changes in one of the ways above).

-- Share live households in territory (shliach's territory rows) with eligible bochurim.
-- Any argument may be null to mean "all". Returns rows added.
create or replace function public.auto_share_territory(p_household uuid default null, p_bochur uuid default null, p_shliach uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer := 0;
begin
  insert into public.contact_shares (household_id, bochur_id, org_id, shared_by)
  select distinct on (h.id, b.id) h.id, b.id, h.org_id, s.id
  from public.profiles b
  join public.profiles s on s.id = b.leader_id and s.role = 'shliach' and s.org_id = b.org_id
  join public.territories t on t.user_id = s.id and public.state_code(t.state) <> ''
  join public.households h
    on h.org_id = b.org_id
   and public.state_code(h.state) = public.state_code(t.state)
   and (btrim(coalesce(t.area, '')) = '' or lower(btrim(t.area)) = lower(btrim(coalesce(h.city, ''))))
  where public.role_is_bochur(b.role)
    and b.status = 'approved'
    and (b.expires_at is null or b.expires_at >= current_date)
    and h.deleted_at is null
    and h.deleted_by_shliach_at is null
    and (p_household is null or h.id = p_household)
    and (p_bochur is null or b.id = p_bochur)
    and (p_shliach is null or s.id = p_shliach)
  on conflict (household_id, bochur_id) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.auto_share_territory(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.households_auto_share()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.deleted_at is not null or new.deleted_by_shliach_at is not null then
    return null;
  end if;
  if tg_op = 'INSERT'
     or old.deleted_at is not null
     or old.deleted_by_shliach_at is not null
     or old.org_id is distinct from new.org_id
     or public.state_code(old.state) is distinct from public.state_code(new.state)
     or lower(btrim(coalesce(old.city, ''))) is distinct from lower(btrim(coalesce(new.city, ''))) then
    perform public.auto_share_territory(new.id, null, null);
  end if;
  return null;
end;
$$;

drop trigger if exists households_auto_share on public.households;
create trigger households_auto_share
  after insert or update of state, city, org_id, deleted_at, deleted_by_shliach_at on public.households
  for each row execute function public.households_auto_share();
alter table public.households enable always trigger households_auto_share;

create or replace function public.profiles_auto_share()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  now_ok boolean := public.role_is_bochur(new.role) and new.status = 'approved' and new.leader_id is not null
    and (new.expires_at is null or new.expires_at >= current_date);
  was_ok boolean;
begin
  if not now_ok then
    return null;
  end if;
  if tg_op = 'INSERT' then
    was_ok := false;
  else
    was_ok := public.role_is_bochur(old.role) and old.status = 'approved' and old.leader_id is not null
      and (old.expires_at is null or old.expires_at >= current_date)
      and old.leader_id is not distinct from new.leader_id
      and old.org_id is not distinct from new.org_id;
  end if;
  if not was_ok then
    perform public.auto_share_territory(null, new.id, null);
  end if;
  return null;
end;
$$;

drop trigger if exists profiles_auto_share on public.profiles;
create trigger profiles_auto_share
  after insert or update of role, status, leader_id, expires_at, org_id on public.profiles
  for each row execute function public.profiles_auto_share();
alter table public.profiles enable always trigger profiles_auto_share;

create or replace function public.territories_auto_share()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT'
     or old.user_id is distinct from new.user_id
     or public.state_code(old.state) is distinct from public.state_code(new.state)
     or lower(btrim(coalesce(old.area, ''))) is distinct from lower(btrim(coalesce(new.area, ''))) then
    perform public.auto_share_territory(null, null, new.user_id);
  end if;
  return null;
end;
$$;

drop trigger if exists territories_auto_share on public.territories;
create trigger territories_auto_share
  after insert or update on public.territories
  for each row execute function public.territories_auto_share();
alter table public.territories enable always trigger territories_auto_share;

-- Backfill: every approved bochur gets his shliach's live territory contacts.
select public.auto_share_territory(null, null, null);
