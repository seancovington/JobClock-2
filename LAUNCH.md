# Launch JobClock

JobClock is a static PWA backed by Supabase. The app can be hosted by any static host.

## Recommended First Launch: Netlify

1. Create or open a Netlify account.
2. Create a new site from the GitHub repository.
3. Add these environment variables in Netlify before deploying:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `ADMIN_PASSCODE`
4. Use these settings:
   - Build command: `npm run build`
   - Publish directory: `.`
5. After deploy, open the public URL and confirm the status strip says `Shared Supabase`.
6. On iPhone, open the public URL in Safari and choose Share > Add to Home Screen.

## What Is Already Configured

- `netlify.toml` sets the build command, publish directory, and cache headers.
- `scripts/write-config.mjs` creates `src/config.js` from Netlify environment variables.
- `src/config.example.js` documents the local config shape.
- `manifest.webmanifest` makes the app installable.
- `sw.js` supports offline fallback and updates cached files.

## Production Security Reminder

This prototype currently uses permissive Supabase row-level policies so the family workflow can be tested quickly. Before using it for sensitive payroll or private work records, add Supabase Auth and stricter role policies.
