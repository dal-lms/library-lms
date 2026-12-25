-- ============================================================================
-- Digital Angkor Library — v14 Fix Supabase Storage E-Book Access
-- Fixes "Object not found" when users or members open uploaded PDFs.
-- Run in Supabase Dashboard → SQL Editor.
-- ============================================================================

-- 1. Ensure the "ebooks" bucket exists and is readable via signed/public URLs
insert into storage.buckets (id, name, public)
values ('ebooks', 'ebooks', true)
on conflict (id) do update set public = true;

-- 2. Allow reading e-book objects inside the "ebooks" bucket
drop policy if exists "Allow public read ebooks" on storage.objects;
create policy "Allow public read ebooks"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'ebooks');

-- 3. Allow authenticated staff to upload/update/delete e-books
drop policy if exists "Allow staff upload ebooks" on storage.objects;
create policy "Allow staff upload ebooks"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'ebooks');

drop policy if exists "Allow staff update ebooks" on storage.objects;
create policy "Allow staff update ebooks"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'ebooks');

drop policy if exists "Allow staff delete ebooks" on storage.objects;
create policy "Allow staff delete ebooks"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'ebooks');

notify pgrst, 'reload schema';
