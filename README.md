# Digital Angkor Library — Complete Free ILMS

A production-ready, 100% free **Integrated Library Management System (ILMS)** designed for **GitHub Pages** (free static hosting) + **Supabase Free Tier** (PostgreSQL, Auth, Row-Level Security, and private PDF Storage).

## Architecture (100% Free & Non-Destructive)
- **Existing Data Preserved:** Connects to your existing Supabase project (`config.js`). No tables, IDs, books, or e-books are deleted or overwritten.
- **Zero Build Step:** Pure HTML5 + CSS3 + modular JavaScript using relative paths (`./config.js`, `./css/...`, `./js/...`) for direct GitHub Pages publishing.
- **Security Hardened:**
  - Public anon key separated in `config.js` (never place `service_role` keys here).
  - Soft-delete **Recycle Bin** (`deleted_records`) replaces destructive hard deletes.
  - Private `ebooks` Supabase Storage bucket served via time-limited signed URLs.
  - Safe HTML escaping & event delegation (fixes inline `onclick` quoting/XSS bugs).
  - RFC-4180 CSV parser handles quoted commas during bulk imports.

## Step 1 — Run the Non-Destructive Database Upgrade (Supabase)
1. Open your **Supabase Dashboard** → **SQL Editor**.
2. Paste and run `sql/001_digital_angkor_upgrade.sql`.
3. This safely adds new columns (`cover_url`, `storage_path`, `allow_download`, etc.), normalized tables (`authors`, `publishers`, `categories`, `acquisitions`, `suppliers`, `donors`, `reading_progress`, `reading_bookmarks`, `reading_lists`, `notifications`, `deleted_records`, `backups`), RLS policies, and the private `ebooks` storage bucket.

## Step 2 — Publish Free on GitHub Pages
1. Extract this ZIP into your GitHub repository root (keep `.nojekyll`, `index.html`, `admin.html`, `config.js`, `css/`, and `js/` together).
2. Commit and push to `main`.
3. In GitHub: **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)` → Save**.
4. Your public library will be live at `https://<your-username>.github.io/<repo-name>/` and your admin portal at `/admin.html`.

## Backup & Recovery
- In **Admin Control Center → Reports & Backups**, click **Download Full JSON Database Backup** regularly to keep an offline snapshot.
- In **Admin Control Center → Recycle Bin**, you can restore any accidentally archived/deleted book, member, or e-book with one click.
