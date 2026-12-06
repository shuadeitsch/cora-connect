-- Run after 073_auto_share_territory.sql. Everything happens in one DO block that ends by raising,
-- so all changes roll back (no test rows). Expect: new_ME>0 new_NH=0 moved_to_ME>0 restored>0
-- reapproved_tzemach = all live Maine contacts plus the test ones, plain_edit=0.
do $t$
declare
  org uuid := 'c0a00000-0000-4000-8000-000000000001';
  hid uuid; rid uuid; a int; b int; c int; d int; e int; f int;
begin
  insert into households (org_id, name, state, city) values (org, 'zz auto-share test', 'Maine', 'Portland') returning id into hid;
  select count(*) into a from contact_shares where household_id = hid;
  insert into households (org_id, name, state, city) values (org, 'zz auto-share test NH', 'NH', 'Nashua') returning id into rid;
  select count(*) into b from contact_shares where household_id = rid;
  update households set state = 'ME' where id = rid;
  select count(*) into c from contact_shares where household_id = rid;
  select id into hid from households where public.state_code(state)='ME' and deleted_at is not null and org_id = org limit 1;
  update households set deleted_at = null where id = hid;
  select count(*) into d from contact_shares where household_id = hid;
  delete from contact_shares where bochur_id = 'a5b1e297-38a3-4811-96c7-2470cfd684b1';
  set local session_replication_role = replica;
  update profiles set status = 'pending' where id = 'a5b1e297-38a3-4811-96c7-2470cfd684b1';
  update profiles set status = 'approved' where id = 'a5b1e297-38a3-4811-96c7-2470cfd684b1';
  set local session_replication_role = origin;
  select count(*) into e from contact_shares where bochur_id = 'a5b1e297-38a3-4811-96c7-2470cfd684b1';
  delete from contact_shares where household_id = hid;
  update households set name = name, state = state where id = hid;
  select count(*) into f from contact_shares where household_id = hid;
  raise exception 'RESULT new_ME=% new_NH=% moved_to_ME=% restored=% reapproved_tzemach=% plain_edit=%', a, b, c, d, e, f;
end $t$;
