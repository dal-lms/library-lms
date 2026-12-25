-- ============================================================================
-- Digital Angkor Library — v18 Fix digital_resources_access_level_check
-- Allows Public, Register Member, Members Only, Student, Faculty, Staff,
-- Restricted, and Admin Only.
-- Run in Supabase Dashboard → SQL Editor.
-- ============================================================================

alter table if exists public.digital_resources
  drop constraint if exists digital_resources_access_level_check;

alter table if exists public.digital_resources
  add constraint digital_resources_access_level_check
  check (access_level is null or access_level in (
    'Public',
    'Register Member',
    'Members Only',
    'Student',
    'Faculty',
    'Staff',
    'Restricted',
    'Admin Only',
    'Private'
  ));

notify pgrst, 'reload schema';
