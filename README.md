# mavlono.net — backend (API)

REST API for [mavlono.net](https://www.mavlono.net), a platform for Persian-Tajik poetry.
Built with **Node.js + Express 5**, stores data in **Supabase (PostgreSQL)**, explains poems
with the **Anthropic Claude API** and stores poet photos on **Cloudinary**.

The frontend lives in a separate repository/folder: [`../client`](../client).

## What it does

| Area | Routes |
|---|---|
| Poems (feed, search, random, like, comment) | `/api/poems/...` |
| Poets | `/api/poets/...` |
| Readers (register, login, profile) | `/api/users/...` |
| AI explanation of a poem or a highlighted part (streamed) | `POST /api/ai/send` |
| Quotes saved from poems | `/api/quotes` |
| Private saved-poem collection | `/api/saved` |
| Visit logging | `POST /api/visits` |
| Admin panel API (poems, poets, users, comments, visits) | `/api/admin/...` |
| Health check | `GET /api/health` |

## Requirements

- **Node.js 20 or newer** and npm (`node -v` to check)
- A free **[Supabase](https://supabase.com)** project (the database)
- An **[Anthropic](https://console.anthropic.com)** API key (AI explanations)
- A **[Cloudinary](https://cloudinary.com)** account (poet photos uploaded from the admin panel)

Without the Anthropic and Cloudinary keys the API still starts; only AI explanations and
photo uploads stop working.

## 1. Install dependencies

```sh
cd server
npm install
```

## 2. Set up the database

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New query**, paste the whole content of [`sql/schema.sql`](sql/schema.sql)
   and click **Run**. This creates all tables and locks them with row level security.
3. Open **Project Settings → API** and copy: the **Project URL**, and the **`service_role`**
   secret key (needed in the next step).

> The `service_role` key bypasses row level security. Keep it only on the server — never in the
> frontend, in git, or in chat.

## 3. Configure the environment

```sh
cp .env.example .env
```

Open `.env` and fill in the values:

| Variable | Required | Description |
|---|---|---|
| `SUPABASE_URL` | yes | Supabase Project URL |
| `SUPABASE_SERVICE_KEY` | yes | Supabase `service_role` key. Tables are locked, so the API cannot read data without it |
| `SUPABASE_KEY` | no | Supabase public `anon` key (only a fallback, it cannot read data) |
| `JWT_SECRET` | yes | Long random string that signs login tokens. Generate: `openssl rand -hex 32` |
| `ADMIN_PASSWORD` | yes | Password for the admin panel. Admin login is disabled while it is empty |
| `ANTHROPIC_API_KEY` | for AI | Key for AI explanations |
| `ANTHROPIC_MODEL` | no | Model to use (default `claude-sonnet-5-5`) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | for photos | Cloudinary credentials |
| `PORT` | no | Port to listen on (default `3000`) |

`.env` is git-ignored. Do not commit it.

Check that the database settings work:

```sh
node test-db.js
# Success! 0 poems in the database.   (0 is normal for a new, empty database)
```

## 4. Run

```sh
npm start        # or: npm run dev
```

```
Server listening on port 3000
```

Verify: open <http://localhost:3000/api/health> — it should answer
`{"status":"Platform API running seamlessly."}`.

The server has no auto-reload; stop it with `Ctrl+C` and start it again after code changes.

### First data

The database starts empty. Run the [frontend](../client/README.md), then:

1. Open `/admin/login` and enter `ADMIN_PASSWORD`.
2. Add poets and poems in the admin panel.
3. Readers register at `/auth` on the website.

## Deployment

Any Node host works (the production site runs on Render):

- **Build command:** `npm install`
- **Start command:** `npm start`
- Add the same variables as in `.env` in the host's environment settings. Do not set `PORT`
  if the host provides one.
- Set the frontend's `VITE_API_URL` to this service's public URL.

## Project structure

```
index.js              entry point: middleware and route mounting
db.js                 Supabase client (service role key)
visitsDb.js           Supabase client used by visit logging
routes/               one file per area (poems, poets, users, ai, quotes, saved, visits, admin)
middlewares/          adminAuth.js (admin token), userAuth.js (reader token)
utils/                Cloudinary helpers
sql/schema.sql        full database schema
test-db.js            database connection check
```

## Troubleshooting

- **`supabaseUrl is required` or empty results** — `.env` is missing or `SUPABASE_URL` /
  `SUPABASE_SERVICE_KEY` is empty. Run `node test-db.js`.
- **Every request returns empty lists or `permission denied`** — the service role key is not set;
  with row level security on, the anon key cannot read anything.
- **Admin login says it is not configured** — set `ADMIN_PASSWORD` and restart.
- **`EADDRINUSE` (port already in use)** — another program uses the port; change `PORT`.
- **AI explanation fails** — check `ANTHROPIC_API_KEY` and the server log for the API error.
- **First request on a free Render plan is slow** — the service sleeps when idle and takes up to a
  minute to wake up.
