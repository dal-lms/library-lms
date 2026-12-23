-- Digital Angkor Library — Safe Additive Upgrade for Super Admin Branding & Interface Customization
-- Run in Supabase Dashboard → SQL Editor (never drops or modifies existing records)

alter table if exists public.settings
  add column if not exists library_name_en text default 'Digital Angkor Library',
  add column if not exists library_name_kh text default 'បណ្ណាល័យឌីជីថលអង្គរ',
  add column if not exists tagline_en text default 'Academic Physical & Digital Library System',
  add column if not exists tagline_kh text default 'ប្រព័ន្ធគ្រប់គ្រងបណ្ណាល័យរូបវន្ត និងឌីជីថល',
  add column if not exists ui_overrides jsonb default '{}'::jsonb;
