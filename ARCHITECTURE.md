# Krikbuzz Live — System Architecture

This document describes the architecture, data model, real-time protocols, concurrency guarantees, AI safety pipelines, trade-offs, and scaling roadmap for **Krikbuzz Live** (a single-service simulated live cricket match centre).

---

## 1. System Architecture Diagram

```mermaid
flowchart TB
  subgraph Client["Browser / Mobile PWA (Single Origin)"]
    UI["React 18 + Vite + Tailwind UI"]
    WSClient["useMatchSocket Hook\n(backoff, dedupe, gap recovery)"]
    SW["Service Worker (sw.js)\nPublic scorecard cache only"]
  end

  subgraph Server["Single Long-Running Node.js Service (0.0.0.0:PORT)"]
    Express["Express 4 REST API\n(/api/*)"]
    Auth["Auth & RBAC\n(JWT + bcrypt)"]
    WSHub["Native WebSocket Hub\n(/ws via ws package)"]
    Sim["Match Simulator\n(server/simulator.js)"]
    Engine["Pure Cricket Engine\n(server/cricketEngine.js)"]
    Pred["Predictions & Leaderboard\n(server/predictions.js)"]
    ChatMod["Chat Rate Limit & Filter\n(server/chat.js)"]
    AI["AI Service\n(Gemini / Groq + Concurrency Limiter)"]
    Static["Static SPA Assets (dist/)"]
  end

  PG[("PostgreSQL (pg Pool)\nNeon / Supabase / Local")]
  LLM["External LLM API\n(Gemini 2.5 Flash or Groq Llama 3.1)"]

  UI -- "REST /api/* + Bearer JWT" --> Express
  UI <--> WSClient
  WSClient <-- "ws:// or wss:// /ws?matchId=demo&since=SEQ" --> WSHub
  UI -. "Offline scorecard fallback" .- SW
  Express --> Static
  Express --> Auth
  Express --> Pred
  Express --> ChatMod
  Express --> AI
  Sim --> Engine
  Sim -- "Tx: persist ball + lock/settle predictions" --> PG
  Sim -- "Broadcast after COMMIT" --> WSHub
  Sim -. "Async commentary & innings summary" .-> AI
  WSHub -- "Replay seq > since" --> PG
  Express --> PG
  AI -- "Timeout + retry + max 2 concurrent" --> LLM
```

**Why a single service & shared origin?**
- Zero CORS configuration issues across REST and WebSocket endpoints.
- WebSocket URL automatically mirrors the page protocol (`ws://` on HTTP, `wss://` on HTTPS).
- Simplifies free-tier deployment (Render/Railway/Fly.io) with one build command, one start command, and one `/api/health` check.

---

## 2. Database Schema & Entity Relationships

Schema file: [`server/schema.sql`](server/schema.sql). Initialization is automatic and idempotent (`CREATE TABLE IF NOT EXISTS`).

```mermaid
erDiagram
  users ||--o{ predictions : "submits"
  users ||--o{ chat_messages : "posts"
  matches ||--o{ balls : "records"
  matches ||--o{ predictions : "scopes"
  matches ||--o{ chat_messages : "hosts"
  matches ||--o{ innings_summaries : "summarizes"

  users {
    bigserial id PK
    text email UK
    text password_hash
    text name
    text role "CHECK ('fan', 'admin')"
    timestamptz created_at
  }

  matches {
    text id PK "Always-live 'demo'"
    text title
    text format "T5 Simulated"
    boolean is_simulated
    text status "live|innings_break|completed|paused"
    int overs_per_innings
    int match_cycle
    bigint last_seq "Monotonic across cycles"
    jsonb state_json
    timestamptz updated_at
  }

  balls {
    bigserial id PK
    text match_id FK
    int match_cycle
    bigint seq "UNIQUE (match_id, seq)"
    int innings "1 or 2"
    int over_number "1-indexed"
    int ball_in_over
    int legal_ball_count
    text over_display "e.g. 1.3"
    text batter
    text bowler
    int batting_runs
    int extras
    int total_runs
    boolean is_wicket
    text delivery_type
    boolean is_legal_ball
    text commentary
    text commentary_source "pending|ai|fallback"
    jsonb scoreboard_snapshot
    timestamptz created_at
  }

  predictions {
    bigserial id PK
    text match_id FK
    bigint user_id FK
    int match_cycle
    int innings
    int over_number "1-indexed"
    text bucket "0-5|6-10|11+"
    text status "pending|locked|settled|void"
    int actual_runs
    text actual_bucket
    int points "10|3|0"
    timestamptz locked_at
    timestamptz settled_at
  }

  chat_messages {
    bigserial id PK
    text match_id FK
    bigint user_id FK
    text user_name
    text text
    text moderation_status "approved"
    text moderation_mode "ai|local_only_dev"
    timestamptz created_at
  }

  innings_summaries {
    bigserial id PK
    text match_id FK
    int match_cycle
    int innings "UNIQUE (match_id, match_cycle, innings)"
    text batting_team
    int total_runs
    int wickets
    text overs_display
    numeric run_rate
    jsonb highlights
    text source "ai|deterministic"
    timestamptz created_at
  }
```

Key constraints & indexes:
- `users.email` is `UNIQUE`.
- `balls` has `UNIQUE (match_id, seq)` and B-tree indexes on `(match_id, seq ASC)` (fast replay) and `(match_id, match_cycle, innings, over_number)` (fast atomic prediction lock checks).
- `predictions` has `UNIQUE (match_id, user_id, match_cycle, innings, over_number)` preventing duplicate submissions even under concurrent requests.
- `innings_summaries` has `UNIQUE (match_id, match_cycle, innings)`.
- Every SQL query uses parameterized placeholders (`$1, $2, ...`).

---

## 3. REST API Architecture

Routes are mounted under `/api` in [`server/index.js`](server/index.js), [`server/routes/auth.js`](server/routes/auth.js), and [`server/routes/matches.js`](server/routes/matches.js):

| Method & Path | Auth | Purpose | Key Status Codes |
| --- | --- | --- | --- |
| `GET /api/health` | Public | Liveness check (`{"status":"ok"}`) | `200` |
| `GET /api/meta` | Public | Safe metadata (AI configured?, connected fans, simulation flag) | `200` |
| `POST /api/auth/signup` | Public | Register a `fan` user (ignores client `role`) | `201`, `400`, `409` |
| `POST /api/auth/login` | Public | Verify credentials and issue JWT | `200`, `400`, `401` |
| `GET /api/auth/me` | Bearer JWT | Verify active session & return user profile | `200`, `401` |
| `GET /api/matches` | Public | List matches (always includes `"demo"`) | `200` |
| `GET /api/matches/:id` | Public | Full match snapshot + innings summaries | `200`, `404` |
| `GET /api/matches/:id/balls?since=SEQ` | Public | Ordered replay (`seq > since`, ascending) | `200`, `400`, `404` |
| `POST /api/matches/:id/predictions` | Bearer JWT | Submit next-over bucket prediction | `201`, `400`, `401`, `409` |
| `GET /api/matches/:id/predictions/me` | Bearer JWT | Fetch authenticated user's predictions | `200`, `401` |
| `GET /api/matches/:id/leaderboard` | Public | Ranked prediction leaderboard | `200`, `404` |
| `GET /api/matches/:id/chat` | Public | Fetch last 60 approved chat messages | `200` |
| `POST /api/matches/:id/chat` | Bearer JWT | Submit moderated chat message | `201`, `400`, `401`, `422`, `429`, `503` |
| `POST /api/matches/:id/ask` | Public | Grounded Q&A over stored match data | `200`, `400`, `404` |
| `POST /api/matches/:id/simulate` | Bearer JWT (`admin`) | Step/pause/resume/reset demo simulator | `200`, `400`, `401`, `403`, `404` |

---

## 4. WebSocket Broadcast & Reconnect Replay Flow

The native `ws` hub (`server/wsHub.js`) prevents the classic replay-vs-live race condition by **registering the socket in the match room before querying PostgreSQL**.

```mermaid
sequenceDiagram
  participant C as Client (since=42)
  participant H as WsHub (server/wsHub.js)
  participant DB as PostgreSQL
  participant S as Simulator

  C->>H: Connect WS /ws?matchId=demo&since=42
  H->>H: Add client to room["demo"] with replaying=true, lastSentSeq=42
  H->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 42 ORDER BY seq ASC
  Note over S,H: Concurrent live ball seq=44 commits during DB query
  S->>H: broadcastBall(seq=44)
  H->>H: client.replaying === true → push seq=44 into client.liveBuffer
  DB-->>H: Returns [seq=43]
  H-->>C: Send ball seq=43 (lastSentSeq=43)
  Note over H: Synchronous drain (NO await inside!)
  H->>H: Sort liveBuffer, skip seq <= lastSentSeq
  H-->>C: Send ball seq=44 (lastSentSeq=44)
  H->>H: Clear liveBuffer, set replaying=false
  H-->>C: Send {type:"sync", lastSeq:44}
  Note over C: Client deduplicates by seq & triggers REST catch-up if any gap appears
```

Additional reliability mechanisms:
- **Heartbeat**: Server sends WebSocket `ping` every 25s; unresponsive clients are terminated and pruned.
- **Exponential backoff**: Client reconnects with delays `1s → 2s → 4s → 8s → 15s (max)`.
- **Sequence gap detection**: If client receives `seq > lastSeq + 1`, it calls `GET /api/matches/demo/balls?since=lastSeq`.
- **Non-blocking AI**: Balls are broadcast immediately upon DB commit. AI commentary and innings summaries run asynchronously and broadcast as separate `commentary` and `innings_summary` events.

---

## 5. Concurrent Prediction Locking & Scoring

Over numbering is **1-indexed** throughout the API, DB, WebSockets, and UI (`over: 1` = legal balls 1–6).

```mermaid
flowchart TD
  Submit["POST /api/matches/demo/predictions"] --> TxP["BEGIN + SELECT matches ... FOR UPDATE"]
  TxP --> CheckStarted{"Any ball exists for\n(match_cycle, innings, over)?"}
  CheckStarted -- Yes --> Lock409["ROLLBACK → HTTP 409 Locked"]
  CheckStarted -- No --> CheckDup{"Existing prediction for\n(user, cycle, innings, over)?"}
  CheckDup -- Yes --> Dup409["ROLLBACK → HTTP 409 Duplicate"]
  CheckDup -- No --> Insert["INSERT status='pending' → COMMIT → HTTP 201"]

  BallTick["Simulator tick()"] --> TxB["BEGIN + SELECT matches ... FOR UPDATE"]
  TxB --> InsertBall["INSERT ball (seq = last_seq + 1)\nover_number = floor(legalBallsBefore / 6) + 1"]
  InsertBall --> LockPred["UPDATE predictions SET status='locked'\nWHERE status='pending' AND same over"]
  LockPred --> OverEnd{"Over completed OR\ninnings ended mid-over?"}
  OverEnd -- Yes --> Settle["Settle rows WHERE status IN ('pending','locked')\nExact=10, Adjacent=3, Else=0"]
  OverEnd -- No --> CommitB["COMMIT → Broadcast ball immediately"]
  Settle --> Void["If innings ended: mark future unbowled overs 'void'"]
  Void --> CommitB
  CommitB --> BroadcastLB["Broadcast updated leaderboard if rows settled"]
```

Why `SELECT ... FOR UPDATE` on the `matches` row?
- Serializes concurrent prediction inserts and simulator ball commits for the same match, eliminating race conditions where a prediction sneaks in while the first delivery (even a wide or no-ball) is being persisted.
- Combined with `UNIQUE (match_id, user_id, match_cycle, innings, over_number)` and `WHERE status IN ('pending', 'locked')`, duplicate predictions and double settlement are impossible.

---

## 6. AI Commentary, Moderation & Grounded Q&A Pipeline

```mermaid
flowchart LR
  subgraph Commentary["Async Ball Commentary"]
    Ball["Committed Ball JSON\n(factual fields only)"] --> Limiter["Concurrency Limiter\n(max 2 active)"]
    Limiter --> LLM1["Gemini / Groq\n(6s timeout, 1 retry)"]
    LLM1 -- OK --> SaveAI["Update DB (source='ai')\nBroadcast commentary"]
    LLM1 -- Fail / Unconfigured --> SaveFB["Deterministic line\n(source='fallback')"]
  end

  subgraph Moderation["Layered Chat Moderation"]
    Msg["Chat text"] --> RL["Rolling 5/10s limiter\n(429 if exceeded)"]
    RL --> Local["Local profanity/abuse filter\n(422 if matched)"]
    Local --> LLMMod{"AI configured?"}
    LLMMod -- Yes --> AIMod["LLM JSON moderation\n(<message> isolated tags)"]
    AIMod -- allowed=true --> SaveChat["Persist + WS broadcast"]
    AIMod -- allowed=false --> Rej422["HTTP 422 (not saved)"]
    AIMod -- error/timeout --> Err503["HTTP 503 (never bypassed)"]
    LLMMod -- No --> FallbackFlag{"ALLOW_LOCAL_MODERATION_FALLBACK?"}
    FallbackFlag -- true --> SaveChatDev["Persist (local_only_dev)"]
    FallbackFlag -- false --> Err503b["HTTP 503 Unconfigured"]
  end

  subgraph Ask["Ask the Match (Grounded Q&A)"]
    Q["User question"] --> Guard["Prompt-injection &\noff-topic / unsupported check"]
    Guard -- Unsafe / Unsupported --> Refuse["Refusal / unavailable msg"]
    Guard -- Valid --> Facts["Programmatic JS facts\nfrom PostgreSQL rows"]
    Facts --> LLMQ["LLM formats answer from\nVERIFIED_FACTS JSON"]
    LLMQ --> NumCheck{"All numbers present\nin VERIFIED_FACTS?"}
    NumCheck -- Yes --> ReturnAI["Return ai_grounded"]
    NumCheck -- No / Fail --> ReturnDet["Return verified_data answer"]
  end
```

---

## 7. Authentication & Authorization

- **Passwords**: Hashed with `bcryptjs` (`10` salt rounds). Never returned in any API response.
- **Tokens**: Signed HS256 JWTs (`sub`, `email`, `name`, `role`) via `JWT_SECRET`. In production (`NODE_ENV=production`), startup throws if `JWT_SECRET` is shorter than 32 characters.
- **Role enforcement**:
  - Public `POST /api/auth/signup` hardcodes `role = 'fan'`.
  - Optional evaluator demo account (`DEMO_FAN_EMAIL` / `DEMO_FAN_PASSWORD`) is always enforced as `role = 'fan'` and refuses to share `ADMIN_EMAIL`.
  - `ADMIN_EMAIL` / `ADMIN_PASSWORD` is the sole mechanism that creates or maintains an `admin` account.
  - `POST /api/matches/:id/simulate` chains `requireAuth` (`401`) and `requireAdmin` (`403`).

---

## 8. Architectural Decisions & Trade-Offs

| Decision | Benefit | Trade-Off |
| --- | --- | --- |
| Single Node.js service (Express + `ws` + static SPA) | Zero CORS errors, shared origin, easy single-container deployment | Couples HTTP/WS scaling with the simulator process |
| Native `ws` instead of Socket.IO | Lower frame overhead, exact protocol control, easy replay buffering | Manual implementation of rooms, heartbeat, and backoff |
| Persist-before-broadcast with `seq` | Guaranteed crash recovery & exact ordered replay | Small DB commit latency (~5–15ms) before broadcast |
| `SELECT ... FOR UPDATE` on `matches` row | Bulletproof locking against races on prediction submit vs. first ball | Serializes writes per match (fine for 1 match; needs sharding at massive multi-match write rates) |
| Async AI commentary after ball broadcast | Ball delivery latency stays ~9–22ms regardless of LLM speed | Commentary line updates briefly after the delivery card appears |
| Programmatic stats + numeric check for Ask the Match | Eliminates arithmetic hallucinations | Conservative guardrail occasionally falls back to structured deterministic prose |
| In-memory rolling chat rate limiter | Zero extra infra for single-instance deployment | Not shared across multiple server replicas |

---

## 9. Scalability Limitations & Architecture for 100,000 Concurrent Fans

### What Breaks First at 100,000 Fans
1. **Single Node.js WebSocket process**: Socket buffers, TLS overhead, and serial JSON writes across 100,000 clients exhaust event-loop CPU and push broadcast latency beyond 1 second.
2. **PostgreSQL reconnect storm**: If a network blip drops 100,000 clients simultaneously, replaying `SELECT * FROM balls WHERE seq > X` directly against a 15-connection pool exhausts Postgres connections.
3. **In-memory rate limiting**: Running multiple replicas without shared state breaks the global 5-messages/10s cap.
4. **LLM API rate limits**: Uncached concurrent `Ask the Match` or chat moderation bursts hit external provider quotas.

### Proposed 100,000-Fan Architecture

```mermaid
flowchart TB
  Fans["100,000 Fans\n(Jittered exponential backoff)"] --> LB["Load Balancer / Edge\n(WebSocket sticky-free routing)"]
  LB --> W1["Stateless WS + API Node 1"]
  LB --> W2["Stateless WS + API Node 2"]
  LB --> WN["Stateless WS + API Node N"]

  SimWorker["Dedicated Simulator Worker\n(Postgres advisory lock / leader election)"] --> PG[("Primary PostgreSQL\n+ Read Replicas")]
  SimWorker --> Redis[("Redis Cluster\nPub/Sub + Replay Ring Buffer + Rate Limits")]

  W1 <--> Redis
  W2 <--> Redis
  WN <--> Redis
  W1 --> PG
  W2 --> PG
  WN --> PG
```

Key upgrades for 100k scale:
- **Separate Simulator Worker** guarded by a Postgres advisory lock so duplicate simulators never run.
- **Redis Pub/Sub** fan-out so each WebSocket node writes only to its local connections.
- **Redis Hot Replay Ring Buffer** (last ~500 balls in a Sorted Set) so 99% of reconnects replay from RAM without touching PostgreSQL.
- **Redis Sliding-Window Rate Limiter** (Lua script) shared globally across all API nodes.
- **Jittered Reconnect Backoff** on clients to prevent thundering-herd spikes during deployments.
- **Response Caching** for popular `Ask the Match` queries keyed by `(matchCycle, lastSeq, normalizedQuestion)`.
