- **Live URL:** `https://krikbuzz-live-xfmx.onrender.com/`

# Krikbuzz Live — AI-Powered Cricket Match Centre

**Krikbuzz Live** is a full-stack, mobile-first real-time cricket match centre built for **AccioJob India AI Open Round 2 (Full Stack Developer | Build)**. It streams a clearly labelled **simulated T5 cricket match** (`demo`) over native WebSockets with ordered replay recovery, PostgreSQL persistence, authenticated next-over predictions, moderated real-time fan chat, async AI ball commentary, and grounded **Ask the Match** Q&A.

> **Important:** The live feed is an automated **simulated demo** (`Mumbai Mavericks vs Bengaluru Blazers`), not an actual live cricket broadcast.

**Related Docs:** [ARCHITECTURE.md](ARCHITECTURE.md) • [WALKTHROUGH.md](WALKTHROUGH.md) • [SUBMISSION.md](SUBMISSION.md)

---

## Features

- **Live Scoreboard & Scorecard**: Real-time runs, wickets, overs (`completed.balls`), current run rate, required run rate, chase target tracker, crease batter/bowler stats, full batting & bowling tables, and recent deliveries strip.
- **Native WebSocket Hub & Replay Recovery**: Built with `ws` (no Socket.IO). Match-scoped rooms, ping/pong heartbeat, ordered missed-ball replay from PostgreSQL, live event buffering during replay (zero duplicates / race conditions), exponential backoff reconnect, and sequence gap detection via REST catch-up.
- **Always-Live Cricket Simulator**: Single server-side simulator persisting every delivery to PostgreSQL _before_ broadcasting. Tracks legal balls, wides, no-balls, strike rotation, over completion, innings breaks, chase targets, and endless match cycles with a globally increasing sequence number (`seq`) that never resets across cycles or restarts.
- **Authentication & Authorization**: `bcryptjs` password hashing, JWT bearer tokens, public signup locked to the `fan` role, environment-provisioned `admin` and optional restricted `demo fan` accounts, duplicate email protection (`409`), and server-enforced admin-only simulator controls (`401`/`403`).
- **Next-Over Predictions & Leaderboard**: Authenticated fans predict run buckets (`0-5`, `6-10`, `11+`) before an over begins. Enforced with database uniqueness constraints, atomic server-side locking on the very first delivery of the target over (including wides/no-balls), exact-once settlement (`10` exact / `3` adjacent / `0` otherwise), partial-over handling, and live leaderboard broadcasts.
- **Moderated Real-Time Fan Chat**: Persistent match chat rendered as plain text (XSS-safe), rolling `5 messages / 10s` per-user rate limit (`429`), local abuse filter + AI contextual moderation (`422` for abusive content), and safe `503` failure handling when moderation is unavailable.
- **AI Commentary & Grounded Ask the Match**: Configurable **Gemini** or **Groq** LLM via environment variables. Ball commentary runs asynchronously _after_ broadcasting the delivery with bounded concurrency, timeouts, retry, and explicitly labelled deterministic fallback commentary. **Ask the Match** computes all stats programmatically from PostgreSQL, rejects prompt injection & unsupported questions, and validates numeric grounding.
- **Innings Summaries (G2)**: Automatically generates and persists 3 factual highlights whenever an innings completes.
- **Installable PWA & Bonus UX**: Web app manifest + service worker that caches public scorecard data (never auth responses) for offline last-known scores, optional browser speech recognition voice input for Ask the Match, and toast notifications on wickets.

---

## Technology Stack

| Layer      | Technology                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------- |
| Frontend   | React 18, Vite 6, Tailwind CSS v4, Lucide Icons                                                                  |
| Backend    | Node.js (ESM), Express 4                                                                                         |
| Database   | PostgreSQL via `pg` (compatible with Neon, Supabase, Render, Railway, local Postgres)                            |
| Real-time  | Native WebSockets (`ws`)                                                                                         |
| Auth       | `jsonwebtoken` (JWT) + `bcryptjs`                                                                                |
| AI         | Gemini (`gemini-3.5-flash-lite`) or Groq (`llama-3.1-8b-instant`) via env vars                                   |
| Testing    | Node.js built-in test runner (`node:test`) + embedded PGlite WASM Postgres test adapter + 50-client WS load test |
| Deployment | Single long-running Node.js service serving API, WebSockets, and built React SPA on the same origin              |

---

## Local Setup

```bash
# 1. Install dependencies
npm install

# 2. Create the local private environment file and edit it
Copy-Item .env.example .env.local
# Set DATABASE_URL and JWT_SECRET; AI credentials are optional unless you
# want live Gemini/Groq commentary and moderation. Never prefix backend values with VITE_.

# 3. Build React frontend
npm run build

# 4. Verify configured PostgreSQL / AI connectivity (AI is required for this check to pass)
npm run verify:env

# 5. Start the unified server (API + WebSocket + built UI)
npm start
```

Open `http://localhost:3000`.

The backend loads `.env.local` first, then `.env` as a fallback; variables already set by the shell or hosting provider take precedence. Vite also loads `.env.local` and `.env` from the project root. For local development, set `NODE_ENV=development` (or remove that line and use the default); production hosting must set `NODE_ENV=production`. Only `VITE_PUBLIC_*` variables may be exposed to browser code, and the Vite config rejects secret-like variable names; this app currently needs no frontend credentials because API and WebSocket requests use relative URLs. `.env` and all `.env.*` files (except `.env.example`) are ignored by Git.

### Credentials and where to get them

- **`DATABASE_URL` (required):** A PostgreSQL connection string. In Neon, open your project and use **Connect** to copy the connection string (pooled is suitable); Supabase provides one under its database connection settings. Local PostgreSQL can be used for development. Keep the full URL only in `.env.local` or the hosting provider's secret environment settings.
- **`JWT_SECRET` (required for production):** Generate a random secret locally; it is not issued by a service. Production requires at least 32 characters. For example: `node --input-type=module -e "import { randomBytes } from 'node:crypto'; console.log(randomBytes(48).toString('hex'))"`. Store it only in `.env.local` / the host's secret settings.
- **`GEMINI_API_KEY` or `GROQ_API_KEY` (optional for fallback mode; required to verify live AI):** Create a Gemini key in Google AI Studio at `https://aistudio.google.com/app/apikey`, or a Groq key at `https://console.groq.com/keys`. Set one key and optionally set `AI_PROVIDER=gemini` or `AI_PROVIDER=groq` (default `auto`).
- **`ADMIN_EMAIL` and `ADMIN_PASSWORD` (optional):** Choose these yourself to provision an admin account. They are not third-party API credentials. Keep the password at least 8 characters and do not reuse it.

The browser must never receive `DATABASE_URL`, `JWT_SECRET`, admin passwords, or Gemini/Groq keys. Do not add these values to any `VITE_*` variable.

For development with Vite HMR:

```bash
npm run dev:server   # Terminal 1: API + WS + simulator on http://localhost:3000
npm run dev          # Terminal 2: React UI on http://localhost:5173 (proxies /api & /ws)
```

---

## Environment Variables (`.env.example`)

| Variable                          | Required       | Default                 | Description                                                                       |
| --------------------------------- | -------------- | ----------------------- | --------------------------------------------------------------------------------- |
| `PORT`                            | No             | `3000`                  | Server port (bound to `0.0.0.0`)                                                  |
| `NODE_ENV`                        | No             | `development`           | `production` or `development`                                                     |
| `DATABASE_URL`                    | **Yes**        | —                       | PostgreSQL connection string (Neon / Supabase / local)                            |
| `DATABASE_SSL`                    | No             | `auto`                  | `auto`, `true`, or `false`                                                        |
| `JWT_SECRET`                      | **Yes (prod)** | ephemeral in dev        | Secret key for signing JWTs (min **32 chars** in production)                      |
| `JWT_EXPIRES_IN`                  | No             | `7d`                    | Token TTL                                                                         |
| `ADMIN_EMAIL`                     | Optional       | —                       | Email for server-provisioned `admin` account                                      |
| `ADMIN_PASSWORD`                  | Optional       | —                       | Password (min 8 chars) for `admin` account                                        |
| `ADMIN_NAME`                      | No             | `Match Admin`           | Display name for `admin` account                                                  |
| `DEMO_FAN_EMAIL`                  | Optional       | —                       | Email for restricted evaluator account (always `role: "fan"`)                     |
| `DEMO_FAN_PASSWORD`               | Optional       | —                       | Password (min 6 chars) for restricted evaluator account                           |
| `DEMO_FAN_NAME`                   | No             | `Evaluator Fan`         | Display name for restricted evaluator account                                     |
| `SIMULATOR_ENABLED`               | No             | `true`                  | Auto-start the simulated demo match on boot                                       |
| `SIMULATOR_INTERVAL_MS`           | No             | `3000`                  | Interval between deliveries (`500–3000` ms)                                       |
| `MATCH_OVERS`                     | No             | `5`                     | Overs per innings for the simulated T5 format                                     |
| `AI_PROVIDER`                     | No             | `auto`                  | `auto`, `gemini`, or `groq`                                                       |
| `GEMINI_API_KEY`                  | Optional       | —                       | Google Gemini API key                                                             |
| `GEMINI_MODEL`                    | No             | `gemini-3.5-flash-lite` | Gemini model name                                                                 |
| `GROQ_API_KEY`                    | Optional       | —                       | Groq API key                                                                      |
| `GROQ_MODEL`                      | No             | `llama-3.1-8b-instant`  | Groq model name                                                                   |
| `AI_TIMEOUT_MS`                   | No             | `6000`                  | Per-request AI timeout                                                            |
| `AI_MAX_CONCURRENCY`              | No             | `2`                     | Bounded concurrency for async AI calls                                            |
| `ALLOW_LOCAL_MODERATION_FALLBACK` | No             | `false`                 | Explicitly allow local-only chat moderation when no AI key is set (dev/test only) |

---

## Evaluator Test Login Instructions

No passwords or credentials are hardcoded in the repository or committed to Git history.

1. **Instant Self-Registration (Recommended for evaluators)**:
   - Open the app → click **Sign in** → switch to **Sign up** → register with any email and password (min 6 chars).
   - Public registration strictly assigns the restricted `fan` role (even if `role: "admin"` is sent in the API payload).
2. **Optional Pre-Provisioned Restricted Demo Fan Account**:
   - The deployer may set `DEMO_FAN_EMAIL`, `DEMO_FAN_PASSWORD`, and `DEMO_FAN_NAME` in the hosting environment to expose a pre-created `fan` account for evaluators.
   - This account is always enforced as `role: "fan"` (cannot access `POST /api/matches/:id/simulate`) and must use a different email from `ADMIN_EMAIL`.
   - Evaluator credentials (if provisioned on the deployed host): provided separately in the submission form / host environment, never committed in Git.
3. **Admin Authorization Testing**:
   - Calling `POST /api/matches/demo/simulate` without a token returns `401`.
   - Calling `POST /api/matches/demo/simulate` with any `fan` token returns `403`.
   - The `admin` account is provisioned exclusively via `ADMIN_EMAIL` and `ADMIN_PASSWORD` environment variables on the server.

---

## Exact API Contract Summary

- `GET /api/health` → `200 {"status":"ok"}`
- `POST /api/auth/signup` → `{"email","password","name"}` → `201 {"token","user":{...}}` (always `role: "fan"`)
- `POST /api/auth/login` → `{"email","password"}` → `200 {"token","user":{...}}`
- `GET /api/auth/me` → Auth required → `200 {"user":{...}}`
- `GET /api/matches` → `200 {"matches":[...]}` (always includes `id: "demo"`)
- `GET /api/matches/:id` → `200 {"match":{...},"summaries":[...]}`
- `GET /api/matches/:id/balls?since=SEQ` → `200 {"balls":[...]}` (strictly `seq > since`, ascending)
- `WS /ws?matchId=demo&since=SEQ` → `{ "type": "ball", "seq": N, ... }` + separate `commentary`, `chat`, `leaderboard`, `prediction_locked`, `innings_summary`, `sync` events
- `POST /api/matches/:id/predictions` → Auth required → `{"innings":1,"over":2,"bucket":"6-10"}` (1-indexed overs; `"0-5"`, `"6-10"`, `"11+"`)
- `GET /api/matches/:id/predictions/me` → Auth required → `200 {"predictions":[...]}`
- `GET /api/matches/:id/leaderboard` → `200 {"matchId","leaderboard":[...]}`
- `GET /api/matches/:id/chat` → `200 {"messages":[...]}`
- `POST /api/matches/:id/chat` → Auth required → `{"text":"Great shot!"}` (`429` rate limit, `422` abusive, `503` moderation unavailable)
- `POST /api/matches/:id/ask` → `{"question":"Who is the top scorer?"}` → `200 {"answer":"...","source":"..."}`
- `POST /api/matches/:id/simulate` → Admin only (`401`/`403`) → `{"action":"step"|"pause"|"resume"|"reset_cycle"}`

---

## Requirement Status (M1–M7)

| ID     | Requirement                                                                                                        | Status   | Notes                                                                                             |
| ------ | ------------------------------------------------------------------------------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------- |
| **M1** | Auth & RBAC (bcrypt, JWT, fan/admin, env admin, validation, `400/401/403/409`)                                     | Complete | Verified in automated tests; optional env-provisioned `DEMO_FAN_*` added                          |
| **M2** | Always-live `demo` simulator, full cricket rules, monotonic `seq`, DB persistence                                  | Complete | Verified across restarts/cycles & unit tests                                                      |
| **M3** | Native `ws` hub, rooms, ordered replay, live buffering, dedupe, heartbeat, backoff                                 | Complete | Verified with 50-client WS load test (0 missed, 0 dup, max 22 ms)                                 |
| **M4** | Next-over predictions, DB unique constraint, atomic lock on 1st ball (incl. extras), `10/3/0` scoring, leaderboard | Complete | Verified in integration tests including wide lock test                                            |
| **M5** | Persistent chat, 5/10s rate limit (`429`), local + AI moderation (`422`), safe `503`, XSS-safe rendering           | Complete | Rate limit & `422` verified; live LLM moderation requires `GEMINI_API_KEY`/`GROQ_API_KEY`         |
| **M6** | Configurable Gemini/Groq AI commentary, grounded Ask the Match, guardrails & honest fallbacks                      | Complete | Deterministic grounding & refusal tests verified; live LLM output requires API key in hosting env |
| **M7** | Responsive dark navy/lime UI, loading/empty/error states, accessibility, toasts, PWA polish                        | Complete | Clean production Vite build; live deployed browser check pending deployment                       |

### Good-to-Have & Bonus Status

| Feature                                        | Status          | Notes                                                                                         |
| ---------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------- |
| G2 — AI Innings Summary (3 factual highlights) | Complete        | Persisted in `innings_summaries`, uses AI when configured else deterministic verified summary |
| Installable PWA + offline last-known scorecard | Complete        | `public/manifest.webmanifest` + `public/sw.js` (never caches auth/chat/predictions/AI)        |
| Voice input for Ask the Match                  | Complete        | Uses browser `SpeechRecognition` / `webkitSpeechRecognition` where supported                  |
| Wicket toast notifications                     | Complete        | Triggers on incoming live wicket ball events                                                  |
| Redis Pub/Sub multi-instance scaling           | Not implemented | Documented honestly in [ARCHITECTURE.md](ARCHITECTURE.md)                                     |

---

## Testing & Actual Results

```bash
npm test       # Uses embedded PGlite by default; only TEST_DATABASE_URL opts into a dedicated PostgreSQL test DB
npm run loadtest  # 50-concurrent-client WebSocket broadcast & reconnect replay benchmark
npm run verify:env # Checks secret-prefix safety plus configured PostgreSQL and AI connectivity
```

**Actual results recorded locally on Node.js v26.15.1 (embedded PGlite Postgres engine):**

- `npm test`: **17 / 17 passed**, `0` failed (`5.03s`)
- `npm run loadtest`:
  - Concurrent clients: `50` | Balls broadcast: `8` | Total expected frames: `400`
  - Missed: `0` | Duplicates: `0` | Out-of-order: `0`
  - Reconnected clients replay verified: `5`
  - Latency: **p50 = `9 ms`, p95 = `21 ms`, max = `22 ms`**
- `npm run build`: Clean Vite production build (`dist/index.html` 1.20 kB, CSS 34.07 kB, JS 210.51 kB)

---

## Known Limitations

- **Test database isolation**: Automated tests use embedded PGlite by default and only use a dedicated PostgreSQL database when `TEST_DATABASE_URL` is explicitly set. They never write to the app's `DATABASE_URL`.
- **External LLM API key not configured locally**: AI commentary, AI chat moderation, and AI Ask the Match phrasing were verified using the deterministic fallback/guardrail code paths. Configure `GEMINI_API_KEY` or `GROQ_API_KEY` in production to activate live LLM calls.
- **Single-instance in-memory chat rate limiting**: Rolling `5 / 10s` limits live in process memory; multi-instance deployments need Redis.
- **No Redis Pub/Sub**: Multi-instance horizontal scaling is proposed in `ARCHITECTURE.md`, not implemented here.
- **Live deployment pending**: Deploying to Render/Railway and verifying the public URL in an unauthenticated browser session requires user hosting/database credentials.

---

## Honest AI Usage Log

| Tool                                     | Tasks Assisted                                                                                                                                                                                                                                               | Verification Performed                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Google Antigravity (AI coding assistant) | Project scaffolding, PostgreSQL schema & backend routes, cricket scoring engine, native `ws` hub & replay buffering, React/Tailwind UI components, test suite & load test, documentation (`README.md`, `ARCHITECTURE.md`, `WALKTHROUGH.md`, `SUBMISSION.md`) | Executed `npm test` (caught and fixed a `ReferenceError` for `oversDisplay` in `server/cricketEngine.js`; re-ran to 17/17 passing), ran `npm run loadtest` (50 clients, 0 missed/duplicates, max 22 ms), ran `npm run build`, ran a production server smoke test verifying `/api/health`, `/api/matches`, `/api/meta`, and SPA serving on `/`, and scanned source files for leaked secrets |

_Note: Before final submission, review every file, update live test results after connecting Neon/Supabase + Gemini/Groq, and record the verified public URL in `SUBMISSION.md`._

---

## Deployment Instructions (Long-Running Node.js Service)

Use a **long-running Node.js host** (Render, Railway, Fly.io) — **not** serverless-only hosting — so the simulator and WebSocket hub stay alive continuously without your laptop running.

1. **Provision PostgreSQL** (Neon or Supabase free tier — verify availability through **January 31, 2027**) and copy the connection string into `DATABASE_URL`.
2. **Deploy via [`render.yaml`](render.yaml)** (or create a Web Service manually):
   - Build command: `npm install && npm run build`
   - Start command: `npm start`
   - Health check path: `/api/health`
3. **Set environment variables**: `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET` (32+ random chars), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, optional `DEMO_FAN_EMAIL` / `DEMO_FAN_PASSWORD`, and `GEMINI_API_KEY` or `GROQ_API_KEY`.
4. **Verify live deployment** (in an unauthenticated browser/incognito window):
   - Confirm `https://<your-app>/api/health` returns `{"status":"ok"}`.
   - Confirm the scoreboard updates automatically every 3 seconds over `wss://<your-app>/ws?matchId=demo&since=0`.
   - Confirm `GET /api/matches/demo/balls?since=0` returns strictly increasing `seq` values.
   - Sign up as a fan, place a prediction, send a chat message, and test **Ask the Match**.
   - Keep hosting and database services active through **January 31, 2027** (note: Render free tier sleeps after inactivity; upgrade or ensure an external uptime check keeps `/api/health` warm if required).
