Naviku CRM Supabase Migrations

This folder is the source of truth for database schema changes.
It is used to recreate tables, views, functions, and RLS policies in another project.

Current Linked Project
- Project ref: `imbildjnexfchapoaojd`
- URL: `https://imbildjnexfchapoaojd.supabase.co`

Recreate the Schema in Another Developer Project
1. Install Supabase CLI.
2. Login: `supabase login`
3. Link the target project: `supabase link --project-ref <TARGET_PROJECT_REF>`
4. Set DB password in shell: `$env:SUPABASE_DB_PASSWORD="<TARGET_DB_PASSWORD>"`
5. Apply migrations: `supabase db push --linked --include-all`

This replays migration files in `supabase/migrations` that are missing from the remote migration history.

Keep This Repo Synced with the Live Project
Use this when SQL changes are made directly in Supabase and you want them captured as a migration file.

Note: `supabase db pull` and `supabase db dump` require Docker Desktop on this machine.

1. Ensure this repo is linked to the live project:
   - `supabase link --project-ref imbildjnexfchapoaojd`
2. Set DB password:
   - `$env:SUPABASE_DB_PASSWORD="<LIVE_DB_PASSWORD>"`
3. Check migration state:
   - `supabase migration list --linked`
4. Pull live schema diff into a new migration file:
   - `supabase db pull --linked`
5. Re-check migration state:
   - `supabase migration list --linked`

Optional Data Seed Dump
If you need sample data for teammates, dump public schema data:

- `supabase db dump --linked --data-only --schema public --file supabase/seed.sql`

Verification Queries
- `select * from public.user_profiles limit 1;`
- `select * from public.pipeline_stages limit 20;`
- `select routine_name from information_schema.routines where specific_schema = 'public' order by routine_name;`
