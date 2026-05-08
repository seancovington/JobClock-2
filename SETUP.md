# JobClock Setup

JobClock still works locally with browser storage. To make the job bank shared across phones and computers, connect it to Supabase.

## 1. Create Supabase Tables

1. Create a Supabase project.
2. Open the Supabase SQL editor.
3. Run [`supabase/schema.sql`](./supabase/schema.sql).

The policies in this schema are intentionally permissive for prototype testing. Before using this for real payroll or private work data, replace them with authenticated role-based policies.

## 2. Add Project Keys

Copy [`src/config.example.js`](./src/config.example.js) to `src/config.js`, then fill in:

```js
export const SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co";
export const SUPABASE_ANON_KEY = "YOUR_SUPABASE_ANON_KEY";
```

The anon key is designed to be public in browser apps, but the table policies decide what that key can do.

## 3. Run Locally

```sh
python3 -m http.server 4173
```

Then open:

```txt
http://localhost:4173/
```

## 4. Deploy

This is a static PWA. You can deploy the folder to Netlify, Vercel, Cloudflare Pages, or any static host. Once deployed, users can open the URL on iPhone and add it to the home screen.

## Next Security Step

The next pass should replace the prototype user picker with Supabase Auth sign-in and policies that allow:

- admins to create, assign, and close jobs
- workers to claim open jobs
- workers to edit only their own time sessions
- everyone to read the job bank
