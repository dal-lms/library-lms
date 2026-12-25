-- ============================================================================
-- Digital Angkor Library — v9 Safe Additive SQL Upgrade
-- Preserves all existing records, IDs, books, copies, members & e-books.
-- Run in Supabase Dashboard → SQL Editor.
-- ============================================================================

-- 1. Website Logo URL on settings
alter table if exists public.settings
  add column if not exists logo_url text;

-- 2. Poster image URL on announcements
alter table if exists public.announcements
  add column if not exists poster_url text;

-- 3. Optional member login credentials support (for Admin-generated ID + Password login)
alter table if exists public.members
  add column if not exists login_password text;

-- Note: For full production Supabase Auth login by Member ID,
-- the frontend maps Member ID -> synthetic email "<member_code_lowercase>@member.digitalangkor.local"
-- or checks the member's real email if set.
-- Enable "Confirm email = OFF" in Supabase Auth settings if creating member logins automatically.
