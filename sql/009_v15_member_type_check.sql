-- ============================================================================
-- Digital Angkor Library — v15 Fix members_member_type_check constraint
-- Allows Student, Faculty, Staff, General Reader, Researcher, Alumni, Member.
-- Run in Supabase Dashboard → SQL Editor.
-- ============================================================================

alter table if exists public.members
  drop constraint if exists members_member_type_check;

alter table if exists public.members
  add constraint members_member_type_check
  check (member_type is null or member_type in (
    'Student', 'Faculty', 'Staff', 'General Reader', 'Researcher', 'Alumni', 'Member', 'Public', 'Other'
  ));

notify pgrst, 'reload schema';
