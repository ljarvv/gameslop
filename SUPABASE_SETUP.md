# Supabase setup for GAMESLOP

One-time setup, ~10 minutes. After step 2 the app shell works with magic-link
email auth; Discord and Google need their own OAuth apps (steps 3–4).

## 1. Create the project

1. Go to https://supabase.com/dashboard and create a new project
   (name: `gameslop`, region: pick the closest one, generate a strong DB password).
2. When it finishes provisioning, open **Project Settings → API** and copy:
   - **Project URL** (looks like `https://abcdefgh.supabase.co`)
   - **anon / public** key

## 2. Wire up the frontend

1. Copy `.env.example` to `.env.local` and paste both values:
   ```
   VITE_SUPABASE_URL=https://abcdefgh.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```
2. Restart the dev server (`npm run dev`). Magic-link email auth now works
   out of the box (Supabase's built-in email service — fine for dev, rate-limited).

## 3. Run the database migration

Dashboard → **SQL Editor** → New query → paste the contents of
`supabase/migrations/00001_profiles.sql` → Run.

This creates the `profiles` table (auto-populated on signup, world-readable,
owner-writable) — the foundation for creators, votes, and comments later.

## 4. Discord OAuth (primary)

1. https://discord.com/developers/applications → **New Application** → name it `GAMESLOP`.
2. **OAuth2** tab → copy **Client ID** and reset/copy **Client Secret**.
3. Under **Redirects**, add the callback URL shown in the Supabase dashboard:
   `https://<your-project-ref>.supabase.co/auth/v1/callback`
4. Supabase dashboard → **Authentication → Sign In / Providers → Discord**:
   enable it and paste the Client ID + Secret.

## 5. Google OAuth

1. https://console.cloud.google.com/ → create a project (or reuse one) →
   **APIs & Services → OAuth consent screen**: External, app name `GAMESLOP`,
   add your email; you can leave it in Testing mode for now (add yourself as a test user).
2. **Credentials → Create credentials → OAuth client ID** → type **Web application**:
   - Authorized JavaScript origins: `http://localhost:5173`
   - Authorized redirect URIs: `https://<your-project-ref>.supabase.co/auth/v1/callback`
3. Supabase dashboard → **Authentication → Sign In / Providers → Google**:
   enable it and paste the Client ID + Secret.

## 6. Allow localhost redirects

Supabase dashboard → **Authentication → URL Configuration**:
- Site URL: `http://localhost:5173`
- (Add your production URL here later, plus it under Redirect URLs.)

## Done

`npm run dev` → click **Log in** → all three methods should round-trip back to
the app with an avatar chip in the header.
