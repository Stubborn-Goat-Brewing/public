# Database setup

The live site and the dev site use separate Supabase projects. This folder holds the
database setup as code, so both can be built the same way.

- `migrations/` holds the database structure, applied in filename order. The `*_baseline.sql`
  file is a full copy of the live structure as of 2026-12-24 (tables, functions, access rules,
  triggers, storage buckets and their file rules). It has no business data.
- `seed.sql` holds the setup rows a fresh database needs: the organization, locations, roles,
  permissions, inventory categories and areas, event types and genres. It has no staff,
  products, orders or invoices.
- `tests/` holds SQL checks.

## Making a database change

1. Add a new file to `migrations/` named `YYYYMMDDHHMMSS_short_description.sql`.
2. Apply it to the **dev** project and test on a preview.
3. When the pull request is merged, apply the same file to the **live** project.

Never edit an existing migration file after it has been applied anywhere.

## Building a new dev database

1. Create an empty Supabase project.
2. Run `migrations/*_baseline.sql`, then every later migration in order, then `seed.sql`.
3. Turn on the Google sign-in provider and add the preview URLs to the Auth redirect list.
4. Sign in once, then give your account the System Administrator role.

The baseline leaves out Supabase's internal default permissions for the `supabase_admin`
account, because every new Supabase project already sets them.
