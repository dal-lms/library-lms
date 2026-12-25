-- ============================================================================
-- Digital Angkor Library — v16 E-Book Cover Image URL
-- Run in Supabase Dashboard → SQL Editor.
-- ============================================================================

alter table if exists public.digital_resources
  add column if not exists cover_url text;

notify pgrst, 'reload schema';
