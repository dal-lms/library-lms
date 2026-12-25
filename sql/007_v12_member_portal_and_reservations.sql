-- ============================================================================
-- Digital Angkor Library — v12 Member Portal, Reservations & E-Book Access
-- Run in Supabase Dashboard → SQL Editor.
-- ============================================================================

-- 1. Secure RPC for Member ID logins to create book reservations / holds
--    Immediately updates Admin Dashboard "Books on Hold" & Circulation.
create or replace function public.create_member_reservation(
  p_member_id uuid,
  p_book_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m_status text;
  existing_count int;
  new_id uuid;
begin
  select status into m_status from public.members where id = p_member_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Member record not found.');
  end if;
  if lower(coalesce(m_status, 'Active')) <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'Account is not active.');
  end if;

  select count(*) into existing_count
  from public.reservations
  where member_id = p_member_id
    and book_id = p_book_id
    and lower(coalesce(status, 'pending')) in ('pending', 'ready', 'held');

  if existing_count > 0 then
    return jsonb_build_object('ok', false, 'error', 'You already have an active reservation/hold for this book.');
  end if;

  insert into public.reservations (member_id, book_id, request_date, status)
  values (p_member_id, p_book_id, current_date, 'Pending')
  returning id into new_id;

  return jsonb_build_object('ok', true, 'id', new_id);
end;
$$;

grant execute on function public.create_member_reservation(uuid, uuid) to anon, authenticated;

-- 2. Secure RPC for Member ID logins to view their own profile history
create or replace function public.get_member_portal_data(
  p_member_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.members where id = p_member_id) then
    return jsonb_build_object('ok', false, 'error', 'Member not found.');
  end if;

  return jsonb_build_object(
    'ok', true,
    'txns', coalesce((
      select jsonb_agg(t order by t.created_at desc)
      from public.borrowing_transactions t
      where t.member_id = p_member_id
    ), '[]'::jsonb),
    'reservations', coalesce((
      select jsonb_agg(r order by r.created_at desc)
      from public.reservations r
      where r.member_id = p_member_id
    ), '[]'::jsonb),
    'renewals', coalesce((
      select jsonb_agg(n order by n.created_at desc)
      from public.renewals n
      where n.member_id = p_member_id
    ), '[]'::jsonb),
    'fines', coalesce((
      select jsonb_agg(f order by f.created_at desc)
      from public.fines f
      where f.member_id = p_member_id
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.get_member_portal_data(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
