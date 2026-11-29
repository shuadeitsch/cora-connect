-- "Defer for Chanukah": a contact-level hold, separate from a visit's Deferred status.
-- While today (New York) is before deferred_until, the contact stays off maps, route planning,
-- bulk texts and the Pre-planner lists, then comes back by itself. Null = not deferred.
-- Existing households RLS (admins by state tab, each shliach his own state) covers this column.
alter table public.households add column if not exists deferred_until date;
