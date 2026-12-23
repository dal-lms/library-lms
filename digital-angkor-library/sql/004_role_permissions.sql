-- Digital Angkor Library — Safe Additive Upgrade for Super Admin Role Permissions
-- Run in Supabase Dashboard → SQL Editor (never modifies existing records)

alter table if exists public.settings
  add column if not exists role_permissions jsonb default '{
    "librarian": {
      "dashboard": true,
      "catalog": true,
      "copies": true,
      "digital": true,
      "circulation": true,
      "members": true,
      "acquisitions": false,
      "announcements": true,
      "reports": false,
      "recycle": false,
      "audit": false,
      "settings": false
    },
    "admin": {
      "dashboard": true,
      "catalog": true,
      "copies": true,
      "digital": true,
      "circulation": true,
      "members": true,
      "acquisitions": true,
      "announcements": true,
      "reports": true,
      "recycle": true,
      "audit": false,
      "settings": false
    }
  }'::jsonb;
