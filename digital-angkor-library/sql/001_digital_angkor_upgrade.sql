-- ============================================================================
-- Digital Angkor Library — Non-Destructive Additive Upgrade Migration
-- Target: Existing Supabase PostgreSQL project (100% Free Tier)
-- SAFETY: Never drops, truncates, or overwrites existing records or IDs.
-- Run this in Supabase Dashboard → SQL Editor.
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. Safe additive columns on existing tables (no-ops if already present)
alter table if exists public.books
  add column if not exists subtitle text,
  add column if not exists co_author text,
  add column if not exists edition text,
  add column if not exists subcategory text,
  add column if not exists page_count integer,
  add column if not exists keywords text,
  add column if not exists cover_url text,
  add column if not exists status text default 'Published',
  add column if not exists added_by uuid;

alter table if exists public.book_copies
  add column if not exists date_acquired date default current_date,
  add column if not exists acquisition_source text,
  add column if not exists purchase_price numeric(10,2) default 0,
  add column if not exists section text,
  add column if not exists condition text default 'Good',
  add column if not exists notes text;

alter table if exists public.digital_resources
  add column if not exists book_id uuid,
  add column if not exists file_format text default 'PDF',
  add column if not exists storage_path text,
  add column if not exists file_size_bytes bigint,
  add column if not exists allow_download boolean default false,
  add column if not exists allow_online_reading boolean default true,
  add column if not exists archived boolean default false;

-- 2. Normalized metadata tables
create table if not exists public.authors (
  id uuid primary key default gen_random_uuid(),
  name_en text not null,
  name_kh text,
  biography text,
  nationality text,
  created_at timestamptz default now()
);

create table if not exists public.publishers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  country text,
  website text,
  created_at timestamptz default now()
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name_en text not null unique,
  name_kh text,
  parent_id uuid references public.categories(id) on delete set null,
  description text,
  created_at timestamptz default now()
);

-- 3. Acquisitions, Donations, Suppliers & Donors
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact_person text,
  email text,
  phone text,
  address text,
  created_at timestamptz default now()
);

create table if not exists public.donors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  donor_type text default 'Individual',
  email text,
  phone text,
  notes text,
  created_at timestamptz default now()
);

create table if not exists public.acquisitions (
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null,
  acquisition_type text not null default 'Purchase', -- Purchase | Donation | Exchange
  supplier_name text,
  donor_name text,
  invoice_no text,
  quantity integer default 1,
  total_cost_usd numeric(12,2) default 0,
  acquired_date date default current_date,
  status text default 'Received',
  notes text,
  created_by uuid,
  created_at timestamptz default now()
);

-- 4. Digital Reading Progress, Bookmarks & Personal Reading Lists
create table if not exists public.reading_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  resource_id uuid not null,
  last_page integer not null default 1,
  total_pages integer not null default 1,
  updated_at timestamptz default now(),
  unique(user_id, resource_id)
);

create table if not exists public.reading_bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  resource_id uuid not null,
  page_number integer not null,
  label text,
  created_at timestamptz default now()
);

create table if not exists public.reading_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  book_id uuid not null,
  list_name text default 'My Reading List',
  created_at timestamptz default now(),
  unique(user_id, book_id, list_name)
);

-- 5. Notifications & Soft-Delete Recycle Bin & Backup Log
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  title text not null,
  message text not null,
  is_read boolean default false,
  created_at timestamptz default now()
);

create table if not exists public.deleted_records (
  id uuid primary key default gen_random_uuid(),
  source_table text not null,
  original_id text not null,
  record_label text,
  snapshot jsonb not null,
  deleted_by text,
  reason text,
  deleted_at timestamptz default now()
);

create table if not exists public.backups (
  id uuid primary key default gen_random_uuid(),
  backup_label text not null,
  format text default 'JSON',
  created_by text,
  record_count integer default 0,
  created_at timestamptz default now()
);

-- 6. Helper function for staff role check
create or replace function public.is_library_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and lower(coalesce(role, '')) in ('super administrator', 'librarian', 'admin')
  );
$$;

-- 7. Enable RLS on all new tables
alter table public.authors enable row level security;
alter table public.publishers enable row level security;
alter table public.categories enable row level security;
alter table public.suppliers enable row level security;
alter table public.donors enable row level security;
alter table public.acquisitions enable row level security;
alter table public.reading_progress enable row level security;
alter table public.reading_bookmarks enable row level security;
alter table public.reading_lists enable row level security;
alter table public.notifications enable row level security;
alter table public.deleted_records enable row level security;
alter table public.backups enable row level security;

-- Public read on metadata catalogs
drop policy if exists "Public read authors" on public.authors;
create policy "Public read authors" on public.authors for select using (true);
drop policy if exists "Staff manage authors" on public.authors;
create policy "Staff manage authors" on public.authors for all using (public.is_library_staff()) with check (public.is_library_staff());

drop policy if exists "Public read publishers" on public.publishers;
create policy "Public read publishers" on public.publishers for select using (true);
drop policy if exists "Staff manage publishers" on public.publishers;
create policy "Staff manage publishers" on public.publishers for all using (public.is_library_staff()) with check (public.is_library_staff());

drop policy if exists "Public read categories" on public.categories;
create policy "Public read categories" on public.categories for select using (true);
drop policy if exists "Staff manage categories" on public.categories;
create policy "Staff manage categories" on public.categories for all using (public.is_library_staff()) with check (public.is_library_staff());

-- Staff-only operational tables
drop policy if exists "Staff manage suppliers" on public.suppliers;
create policy "Staff manage suppliers" on public.suppliers for all using (public.is_library_staff()) with check (public.is_library_staff());

drop policy if exists "Staff manage donors" on public.donors;
create policy "Staff manage donors" on public.donors for all using (public.is_library_staff()) with check (public.is_library_staff());

drop policy if exists "Staff manage acquisitions" on public.acquisitions;
create policy "Staff manage acquisitions" on public.acquisitions for all using (public.is_library_staff()) with check (public.is_library_staff());

drop policy if exists "Staff manage recycle bin" on public.deleted_records;
create policy "Staff manage recycle bin" on public.deleted_records for all using (public.is_library_staff()) with check (public.is_library_staff());

drop policy if exists "Staff manage backups" on public.backups;
create policy "Staff manage backups" on public.backups for all using (public.is_library_staff()) with check (public.is_library_staff());

-- Strict member-only privacy on reading progress, bookmarks & reading lists
drop policy if exists "Own reading progress" on public.reading_progress;
create policy "Own reading progress" on public.reading_progress
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Own reading bookmarks" on public.reading_bookmarks;
create policy "Own reading bookmarks" on public.reading_bookmarks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Own reading lists" on public.reading_lists;
create policy "Own reading lists" on public.reading_lists
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Own notifications" on public.notifications;
create policy "Own notifications" on public.notifications
  for select using (auth.uid() = user_id or public.is_library_staff());
drop policy if exists "Staff send notifications" on public.notifications;
create policy "Staff send notifications" on public.notifications
  for insert with check (public.is_library_staff());

-- 8. Private Supabase Storage bucket for uploaded PDF e-books (signed URLs only)
insert into storage.buckets (id, name, public)
values ('ebooks', 'ebooks', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('covers', 'covers', true)
on conflict (id) do nothing;

drop policy if exists "Staff upload ebooks" on storage.objects;
create policy "Staff upload ebooks" on storage.objects
  for all using (bucket_id = 'ebooks' and public.is_library_staff())
  with check (bucket_id = 'ebooks' and public.is_library_staff());

drop policy if exists "Auth read ebooks" on storage.objects;
create policy "Auth read ebooks" on storage.objects
  for select using (bucket_id = 'ebooks' and auth.role() = 'authenticated');

drop policy if exists "Public read covers" on storage.objects;
create policy "Public read covers" on storage.objects
  for select using (bucket_id = 'covers');

drop policy if exists "Staff manage covers" on storage.objects;
create policy "Staff manage covers" on storage.objects
  for all using (bucket_id = 'covers' and public.is_library_staff())
  with check (bucket_id = 'covers' and public.is_library_staff());

-- 9. Performance indexes
create index if not exists idx_books_isbn on public.books(isbn);
create index if not exists idx_books_category on public.books(category);
create index if not exists idx_book_copies_barcode on public.book_copies(barcode);
create index if not exists idx_book_copies_book_id on public.book_copies(book_id);
create index if not exists idx_acquisitions_date on public.acquisitions(acquired_date);
create index if not exists idx_reading_progress_user on public.reading_progress(user_id);
create index if not exists idx_deleted_records_table on public.deleted_records(source_table);
