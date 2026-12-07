# SplitDecision

[**Open SplitDecision**](https://splitdecision-roan.vercel.app)

SplitDecision helps groups compare options using private participant rankings and dealbreakers, then recommends a feasible choice that balances average satisfaction with fairness to the least-satisfied participant.

## Requirements

- Node.js 20.19+ or 22.12+ (a current LTS release is recommended)
- npm (included with Node.js)
- A Supabase project with Anonymous Sign-Ins enabled

## Set up the Supabase database

1. Create a project in Supabase.
2. In **Authentication → Sign In / Providers**, enable **Anonymous Sign-Ins**.
3. Open **SQL Editor** and apply the SQL migrations in timestamp order. For a new project, run [`202612060001_phase2_shared_rooms.sql`](supabase/migrations/202612060001_phase2_shared_rooms.sql) first, then [`202612070001_weighted_preferences_and_voting_closure.sql`](supabase/migrations/202612070001_weighted_preferences_and_voting_closure.sql). A successful run reports “Success. No rows returned.” The first migration creates shared rooms, constraints, RLS, RPC functions, Realtime markers, and demo data. The second adds private preference-strength gaps and server-enforced deadlines/finalization without dropping existing tables or data. If the Phase 2 migration is already installed, run only the second migration.
4. From the project’s API settings, copy the project URL and a **publishable key**. The older public `anon` key is also supported. Never use a `secret` or `service_role` key in this browser application.

Each migration is intended to be applied once and in order. Keep them in the repository as the database setup source of truth. Do not drop existing database objects to recover from an error; inspect the current schema first and use a non-destructive repair migration if needed.

## Install and run locally

From the repository root:

```sh
npm ci
cp .env.example .env.local
```

Edit `.env.local` and provide the values (no quotes required):

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLIC_PUBLISHABLE_KEY
```

Alternatively, use `VITE_SUPABASE_ANON_KEY` for the legacy public anon key. If both key variables are present, the publishable key takes precedence. These `VITE_` values are included in browser code; use only the public publishable/anon key. Do not put a Supabase secret or service-role key in `.env.local`, Vercel, or any client-side variable.

Start the development server:

```sh
npm run dev
```

Open the local URL printed by Vite, usually `http://localhost:5173`. To test from a phone on the same Wi-Fi, run `npm run dev -- --host 0.0.0.0`, then open the Network URL Vite prints. Local network HTTP may disable browser clipboard and share APIs; the room link controls provide a selectable-link fallback. HTTPS hosting enables secure-context browser APIs where supported.

## Features

- Create shared decisions for Dining, Travel, Activities, or Custom categories, with editable starter suggestions for the first three.
- Rank options and set **weighted preference strengths** between adjacent choices. Equal strengths preserve the original rank scoring; **dealbreakers** remain hard exclusions.
- Set a **voting deadline** and let the creator **finalize voting** early. Supabase enforces both closure rules.
- Open a full **decision history** for rooms available to the current browser guest.
- Share room URLs for **multi-device collaboration**, with independent private submissions, synchronized aggregate results, and satisfaction spread for each option.

## Application behavior and security

- Decision rooms are shared through UUID URLs. Guests authenticate anonymously; their guest identity persists in that browser profile.
- Each guest can read only their own raw ranking and dealbreakers. The database returns shared aggregate scores and submission indicators for the room.
- PostgreSQL constraints and RLS protect table access. Security-definer RPCs validate membership, bind preference writes to the authenticated guest, and prevent direct edits to another participant’s rows.
- Room updates use Realtime event markers and an eight-second polling fallback.
- The recommendation calculation is kept in [`src/lib/algorithm.ts`](src/lib/algorithm.ts), separate from persistence in [`src/lib/storage.ts`](src/lib/storage.ts).
- A selected date closes at the end of that date in the creator’s local timezone; the deadline is stored as an instant and displayed in each viewer’s local timezone.
- Results show each option’s satisfaction spread as the difference between the highest and lowest participant satisfaction.

## Tests and production build

Run the unit and repository tests, static checks, and production build:

```sh
npm test
npm run lint
npm run build
```

Run the live Supabase integration check after configuring `.env.local` and applying the migration:

```sh
npm run test:supabase
```

This check creates temporary rooms and two anonymous Auth users, verifies shared aggregate results and private rankings, checks that one guest cannot edit another guest’s preferences, and deletes the temporary room. Supabase does not remove anonymous Auth users when the test signs them out.

Run the two-profile browser collaboration test:

```sh
npx playwright install chromium
npm run test:browser
```

If you want to use an already installed Chrome/Chromium binary, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its path before running the test. This test also creates and deletes a temporary room and leaves its anonymous Auth users in Supabase. If the development server is not at `http://127.0.0.1:5173`, set `SPLITDECISION_TEST_URL` to its base URL.

## Deploy to Vercel

The project is a Vite single-page application. [`vercel.json`](vercel.json) rewrites browser routes such as `/decision/:id` to the app entry point, so a shared room URL can be opened directly after deployment.

1. Submit the repository to your Git provider using your normal workflow, then create a Vercel project from it. Git and GitHub operations are intentionally not performed by this setup guide.
2. In Vercel project settings, use **Vite** (or the detected defaults):
   - Build command: `npm run build`
   - Output directory: `dist`
   - Install command: `npm ci`
3. Add these **public client** environment variables in Vercel for the Production environment, and for Preview/Development if those deployments should connect to Supabase:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` (or `VITE_SUPABASE_ANON_KEY`)
4. Deploy through Vercel. After changing environment variables, trigger a new deployment because Vite embeds them at build time.
5. Open the deployed home page and a room URL directly. Create a room, open its URL in another browser/device, submit preferences, and confirm aggregate results synchronize.

The app currently uses anonymous authentication and does not use OAuth or email redirect flows. If authentication providers or redirects are added later, update the Supabase Auth URL configuration with the production domain and required redirect URLs. Never configure a Supabase secret/service-role key as a Vercel `VITE_` variable.

## Project structure

- `src/App.tsx`, `src/App.css`: React routes and interface
- `src/lib/algorithm.ts`: recommendation calculation
- `src/lib/storage.ts`, `src/lib/supabase.ts`: async repository and Supabase client
- `src/types.ts`: shared domain types
- `supabase/migrations/`: database schema, RLS, RPCs, realtime setup, demo data
- `scripts/`: live database and browser verification checks
