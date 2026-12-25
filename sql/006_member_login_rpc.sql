-- ============================================================================
-- Digital Angkor Library — Secure Member ID Login RPC
-- Allows public/anon visitors to sign in with Member ID + Password
-- WITHOUT exposing the members table to public SELECT.
-- Run in Supabase Dashboard → SQL Editor.
-- ============================================================================

create or replace function public.verify_member_login(
  p_member_id text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
begin
  select id, membership_code, student_staff_id, name_en, name_kh, email, phone, member_type, status, login_password
    into m
  from public.members
  where lower(trim(membership_code)) = lower(trim(p_member_id))
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Member ID not found. Please check your card ID.');
  end if;

  if lower(coalesce(m.status, 'Active')) <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'This member account is currently ' || m.status || '. Contact the library desk.');
  end if;

  if m.login_password is null or m.login_password = '' then
    return jsonb_build_object('ok', false, 'error', 'No password is set for this Member ID yet. Ask the library desk to generate one.');
  end if;

  if m.login_password <> p_password then
    return jsonb_build_object('ok', false, 'error', 'Incorrect password for this Member ID.');
  end if;

  return jsonb_build_object(
    'ok', true,
    'member', jsonb_build_object(
      'id', m.id,
      'membership_code', m.membership_code,
      'student_staff_id', m.student_staff_id,
      'name_en', m.name_en,
      'name_kh', m.name_kh,
      'email', m.email,
      'phone', m.phone,
      'member_type', m.member_type,
      'status', m.status
    )
  );
end;
$$;

grant execute on function public.verify_member_login(text, text) to anon, authenticated;
notify pgrst, 'reload schema';
