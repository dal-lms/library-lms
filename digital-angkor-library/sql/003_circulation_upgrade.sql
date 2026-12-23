-- ============================================================================
-- Digital Angkor Library — Circulation & Borrowing Production Upgrade
-- SAFE & ADDITIVE: Preserves all existing records, UUIDs, books & members.
-- Run in Supabase Dashboard → SQL Editor.
-- ============================================================================

-- 1. Safe additive columns on existing circulation tables
alter table if exists public.borrowing_transactions
  add column if not exists borrowed_date timestamptz default now(),
  add column if not exists returned_date timestamptz,
  add column if not exists processed_by text,
  add column if not exists condition_out text default 'Good',
  add column if not exists condition_in text,
  add column if not exists remarks text,
  add column if not exists renewal_count integer default 0;

alter table if exists public.renewals
  add column if not exists old_due_date timestamptz,
  add column if not exists new_due_date timestamptz,
  add column if not exists reason text,
  add column if not exists processed_by text;

alter table if exists public.reservations
  add column if not exists copy_id uuid,
  add column if not exists queue_position integer default 1,
  add column if not exists pickup_deadline date,
  add column if not exists notes text;

alter table if exists public.fines
  add column if not exists txn_id uuid,
  add column if not exists payment_method text,
  add column if not exists paid_at timestamptz,
  add column if not exists processed_by text,
  add column if not exists remarks text;

-- 2. Immutable financial payment log (partial/full payments & waivers)
create table if not exists public.fine_payments (
  id uuid primary key default gen_random_uuid(),
  fine_id uuid not null,
  member_id uuid,
  amount_usd numeric(10,2) not null default 0,
  payment_type text not null default 'Payment', -- Payment | Waiver
  payment_method text default 'Cash',           -- Cash | ABA KHQR | Bank Transfer | Waiver
  reference_no text,
  processed_by text,
  remarks text,
  paid_at timestamptz default now()
);

-- 3. Lost & Damaged book workflow records
create table if not exists public.lost_damaged_records (
  id uuid primary key default gen_random_uuid(),
  copy_id uuid not null,
  book_id uuid,
  member_id uuid,
  txn_id uuid,
  incident_type text not null, -- Lost | Damaged
  description text,
  cost_usd numeric(10,2) default 0,
  status text default 'Reported', -- Reported | Under Repair | Charged | Resolved
  reported_by text,
  reported_date date default current_date,
  resolution_notes text,
  created_at timestamptz default now()
);

alter table public.fine_payments enable row level security;
alter table public.lost_damaged_records enable row level security;

drop policy if exists "Staff manage fine payments" on public.fine_payments;
create policy "Staff manage fine payments" on public.fine_payments
  for all using (public.is_library_staff()) with check (public.is_library_staff());

drop policy if exists "Staff manage lost damaged" on public.lost_damaged_records;
create policy "Staff manage lost damaged" on public.lost_damaged_records
  for all using (public.is_library_staff()) with check (public.is_library_staff());

-- 4. Atomic Checkout RPC (prevents race conditions, enforces member eligibility & borrow limits)
create or replace function public.checkout_book_v2(
  p_member_id uuid,
  p_copy_id uuid,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member record;
  v_copy record;
  v_settings record;
  v_active_count integer;
  v_due timestamptz;
  v_txn_id uuid;
  v_txn_code text;
begin
  if not public.is_library_staff() then
    raise exception 'Unauthorized: Library staff role required.';
  end if;

  select * into v_settings from public.settings where id = 1;
  select * into v_member from public.members where id = p_member_id;
  if not found then raise exception 'Member not found.'; end if;
  if lower(coalesce(v_member.status, 'active')) <> 'active' then
    raise exception 'Member account is % and cannot borrow books.', coalesce(v_member.status, 'inactive');
  end if;

  select count(*) into v_active_count
  from public.borrowing_transactions
  where member_id = p_member_id and lower(coalesce(status, '')) = 'borrowed';

  if v_active_count >= coalesce(v_settings.max_borrow_limit, 5) then
    raise exception 'Member has reached the maximum borrow limit (% books).', coalesce(v_settings.max_borrow_limit, 5);
  end if;

  -- Lock physical copy row atomically
  select * into v_copy from public.book_copies where id = p_copy_id for update;
  if not found then raise exception 'Physical copy not found.'; end if;
  if lower(coalesce(v_copy.status, '')) <> 'available' then
    raise exception 'Copy % is currently % and cannot be borrowed.', v_copy.barcode, v_copy.status;
  end if;

  v_due := now() + make_interval(days => coalesce(v_settings.loan_duration_days, 14));
  v_txn_code := 'TXN-' || to_char(now(), 'YYYYMMDD') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  insert into public.borrowing_transactions (
    txn_code, member_id, book_id, copy_id, borrowed_date, due_date, status, processed_by, condition_out, remarks, renewal_count
  ) values (
    v_txn_code, p_member_id, v_copy.book_id, p_copy_id, now(), v_due, 'Borrowed',
    coalesce((select email from public.profiles where id = auth.uid()), 'staff'), 'Good', p_remarks, 0
  ) returning id into v_txn_id;

  update public.book_copies set status = 'Borrowed' where id = p_copy_id;
  update public.books set borrow_count = coalesce(borrow_count, 0) + 1 where id = v_copy.book_id;

  return jsonb_build_object('txn_id', v_txn_id, 'txn_code', v_txn_code, 'due_date', v_due);
end;
$$;

-- 5. Atomic Return RPC (prevents duplicate returns, auto-calculates overdue fines, protects damaged/lost copies)
create or replace function public.return_book_v2(
  p_txn_id uuid,
  p_condition text default 'Good',
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_txn record;
  v_settings record;
  v_overdue_days integer := 0;
  v_fine_usd numeric(10,2) := 0;
  v_new_copy_status text := 'Available';
  v_staff text;
begin
  if not public.is_library_staff() then
    raise exception 'Unauthorized: Library staff role required.';
  end if;

  select * into v_settings from public.settings where id = 1;
  select * into v_txn from public.borrowing_transactions where id = p_txn_id for update;
  if not found then raise exception 'Borrowing transaction not found.'; end if;
  if lower(coalesce(v_txn.status, '')) <> 'borrowed' then
    raise exception 'Transaction % is already %.', v_txn.txn_code, v_txn.status;
  end if;

  v_staff := coalesce((select email from public.profiles where id = auth.uid()), 'staff');

  if v_txn.due_date is not null then
    v_overdue_days := greatest(0, (current_date - v_txn.due_date::date) - coalesce(v_settings.grace_period_days, 1));
    if v_overdue_days > 0 then
      v_fine_usd := v_overdue_days * coalesce(v_settings.fine_per_day_usd, 0.50);
    end if;
  end if;

  if p_condition = 'Damaged' then
    v_new_copy_status := 'Damaged';
  elsif p_condition = 'Lost' then
    v_new_copy_status := 'Lost';
  elsif p_condition = 'Under Repair' then
    v_new_copy_status := 'Under Repair';
  else
    v_new_copy_status := 'Available';
  end if;

  update public.borrowing_transactions
  set status = case when p_condition = 'Lost' then 'Lost' else 'Returned' end,
      returned_date = now(),
      condition_in = p_condition,
      remarks = coalesce(p_remarks, remarks),
      processed_by = v_staff
  where id = p_txn_id;

  update public.book_copies set status = v_new_copy_status where id = v_txn.copy_id;

  if v_fine_usd > 0 then
    insert into public.fines (member_id, txn_id, fine_type, amount_usd, paid_usd, status, processed_by, remarks)
    values (v_txn.member_id, p_txn_id, 'Overdue Fine', v_fine_usd, 0, 'Unpaid', v_staff, v_overdue_days || ' overdue day(s)');
  end if;

  if p_condition in ('Damaged', 'Lost') then
    insert into public.lost_damaged_records (copy_id, book_id, member_id, txn_id, incident_type, description, status, reported_by)
    values (v_txn.copy_id, v_txn.book_id, v_txn.member_id, p_txn_id, p_condition, coalesce(p_remarks, 'Reported during return check-in'), 'Reported', v_staff);
  end if;

  return jsonb_build_object('txn_code', v_txn.txn_code, 'copy_status', v_new_copy_status, 'overdue_days', v_overdue_days, 'fine_usd', v_fine_usd);
end;
$$;

-- 6. Atomic Renewal RPC (checks limits & reservation conflicts)
create or replace function public.renew_loan_v2(
  p_txn_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_txn record;
  v_settings record;
  v_new_due timestamptz;
  v_res_count integer;
begin
  if not public.is_library_staff() then
    raise exception 'Unauthorized: Library staff role required.';
  end if;

  select * into v_settings from public.settings where id = 1;
  select * into v_txn from public.borrowing_transactions where id = p_txn_id for update;
  if not found then raise exception 'Transaction not found.'; end if;
  if lower(coalesce(v_txn.status, '')) <> 'borrowed' then
    raise exception 'Only active loans can be renewed.';
  end if;
  if coalesce(v_txn.renewal_count, 0) >= coalesce(v_settings.max_renewals, 2) then
    raise exception 'Maximum renewal limit (% renewals) reached.', coalesce(v_settings.max_renewals, 2);
  end if;

  select count(*) into v_res_count from public.reservations
  where book_id = v_txn.book_id and lower(coalesce(status, '')) in ('pending', 'queued', 'available');
  if v_res_count > 0 then
    raise exception 'Cannot renew: another member has an active reservation for this title.';
  end if;

  v_new_due := greatest(coalesce(v_txn.due_date, now()), now()) + make_interval(days => coalesce(v_settings.loan_duration_days, 14));

  insert into public.renewals (txn_id, member_id, requested_due_date, old_due_date, new_due_date, reason, status, processed_by)
  values (p_txn_id, v_txn.member_id, v_new_due::date, v_txn.due_date, v_new_due, p_reason, 'Approved',
          coalesce((select email from public.profiles where id = auth.uid()), 'staff'));

  update public.borrowing_transactions
  set due_date = v_new_due, renewal_count = coalesce(renewal_count, 0) + 1
  where id = p_txn_id;

  return jsonb_build_object('txn_code', v_txn.txn_code, 'old_due_date', v_txn.due_date, 'new_due_date', v_new_due);
end;
$$;

-- Indexes for fast barcode & circulation lookups
create index if not exists idx_borrowing_member on public.borrowing_transactions(member_id);
create index if not exists idx_borrowing_copy on public.borrowing_transactions(copy_id);
create index if not exists idx_borrowing_status on public.borrowing_transactions(status);
create index if not exists idx_fine_payments_fine on public.fine_payments(fine_id);
create index if not exists idx_lost_damaged_copy on public.lost_damaged_records(copy_id);
