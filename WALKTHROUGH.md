# Krikbuzz Live — Beginner-Friendly Technical Walkthrough

This guide walks through how **Krikbuzz Live** works under the hood so you can explain every piece clearly during a technical interview or walkthrough.

---

## 1. Main Folders & Files

- **`server/index.js`** — Starts a single Express + HTTP server, initializes PostgreSQL tables, provisions the optional admin account, attaches the native WebSocket hub on `/ws`, starts the automatic match simulator, and serves the built React app from `dist/`.
- **`server/schema.sql` & `server/db.js`** — Holds the PostgreSQL tables (`users`, `matches`, `balls`, `predictions`, `chat_messages`, `innings_summaries`) and safe parameterized query + transaction helpers using `pg`.
- **`server/cricketEngine.js`** — Pure cricket math with zero database or network code. Easy to unit test. Handles legal balls, wides, no-balls, strike rotation, overs display (`1.2`, not `1.33`), run rate, wickets, chase target, and match completion.
- **`server/simulator.js`** — Runs on a 3-second default interval to advance the single `"demo"` match. Saves every ball and prediction update inside a PostgreSQL transaction *before* broadcasting.
- **`server/wsHub.js`** — Native WebSocket server using `ws`. Manages match rooms, heartbeat ping/pong, missed-ball replay from PostgreSQL, and live buffering so no balls are dropped or duplicated.
- **`server/predictions.js`** — Prediction scoring (`10 / 3 / 0`), atomic locking/settlement SQL queries, and leaderboard aggregation.
- **`server/chat.js`** — Rolling 10-second rate limiter (`5` submissions max), local profanity/abuse filter, and layered AI moderation with safe failure handling.
- **`server/ai.js`** — Connects to Gemini or Groq via env vars with timeouts, retries, and bounded concurrency (`max 2`). Powers async ball commentary, innings summaries, and grounded **Ask the Match** answers.
- **`server/routes/auth.js` & `server/routes/matches.js`** — All REST API routes implementing the exact mandatory contracts.
- **`src/`** — React + Vite + Tailwind frontend. Key files are `src/App.jsx`, `src/api.js`, `src/hooks/useMatchSocket.js`, and focused components inside `src/components/`.

---

## 2. How Signup and Login Work

1. When a fan signs up at `POST /api/auth/signup`, the backend validates email, password length, and name.
2. It checks if the email already exists (`409 Conflict` if duplicate).
3. It hashes the password with **bcrypt** (`bcryptjs`, 10 salt rounds). Plaintext passwords are never stored.
4. It **hardcodes `role = 'fan'`** in the SQL `INSERT`, ignoring any `role` field a caller might sneak into the request body.
5. It signs a **JWT** containing `{ sub: userId, email, name, role }` using `JWT_SECRET` and returns `{ token, user }`. The frontend stores it in `localStorage` and sends `Authorization: Bearer <token>` on protected requests.
6. The `admin` account is only created/updated at server startup from `ADMIN_EMAIL` and `ADMIN_PASSWORD` environment variables.

---

## 3. How the Simulator Generates and Persists a Delivery

Every 3 seconds by default, `MatchSimulator.tick()` runs:
1. Opens a PostgreSQL transaction (`BEGIN`) and locks the `demo` match row with `SELECT ... FOR UPDATE`.
2. Loads the current `state_json` (so if the server restarts, it picks up right where it left off!).
3. Increments `seq = last_seq + 1` (this counter **never** resets, even when a new match cycle starts).
4. Calls `applyDelivery()` in `server/cricketEngine.js` to calculate the next match state.
5. Inserts the ball into `balls` and updates `matches` in the same transaction.
6. Atomically locks any pending predictions for that over, and settles predictions if the over (or innings) just ended.
7. Commits the transaction (`COMMIT`).
8. **Only after commit**, broadcasts the ball immediately over WebSocket.
9. Fires AI commentary generation in the background (without delaying the ball broadcast!). When AI returns, it updates the row in `balls` and sends a separate `{ type: "commentary", seq, commentary }` event.

---

## 4. How the Scoreboard Calculates Cricket Statistics

All math happens inside `server/cricketEngine.js`:
- **Overs display**: `Math.floor(legalBalls / 6) + "." + (legalBalls % 6)`. So 7 legal balls displays as `1.1` (1 completed over + 1 legal ball), never decimal math `1.17`.
- **Wides & No-balls**: Add extra runs and count toward the bowler's runs conceded, but do **not** increment `legalBalls`. A wide also does not count as a ball faced for the batter.
- **Run rate**: `(totalRuns * 6) / legalBalls` (rounded to 2 decimals; `0` if `legalBalls === 0`).
- **Strike rotation**: Rotates on odd completed batting runs (not wickets) and always rotates at the end of a completed over (every 6 legal balls).
- **Innings end**: When `legalBalls === maxLegalBalls` (30 for T5), `wickets === 10`, or in Innings 2 when `runs >= target`.

---

## 5. How WebSocket Broadcasting Works

- We use the lightweight native **`ws`** library attached to the same HTTP server as Express (`/ws`).
- Clients are grouped into rooms using a `Map<matchId, Set<ClientState>>`.
- When a ball commits, `wsHub.broadcastBall(matchId, ballMessage)` serializes the JSON **once** and sends it to every open client in that match room.
- A ping/pong heartbeat runs every 25 seconds to clean up dead/half-open connections automatically.

---

## 6. How Reconnection Replay Prevents Missed Balls

This solves the classic replay-vs-live race condition:
1. Client connects to `/ws?matchId=demo&since=42`.
2. **Step 1 (Crucial!):** The server adds the client to the room **before** querying PostgreSQL, with `replaying = true`.
3. While the DB query for `seq > 42` is running, any brand-new live ball (say `seq 44`) is pushed into the client's temporary `liveBuffer`.
4. Once the DB query returns `[43]`, the server sends `43` (`lastSentSeq = 43`).
5. Next, inside a **synchronous loop (no `await`)**, it sorts `liveBuffer`, skips anything `<= lastSentSeq`, sends `44`, clears the buffer, and sets `replaying = false`.
6. On the frontend (`src/hooks/useMatchSocket.js`), we also keep a `Set` of seen sequence numbers to deduplicate, detect unexpected gaps (calling `GET /api/matches/demo/balls?since=LAST_SEQ`), and reconnect with exponential backoff (`1s → 2s → 4s → 8s → 15s`).

---

## 7. How Predictions Are Locked and Settled

- Over numbers are **1-indexed** everywhere (`over: 1` = legal balls 1–6).
- A unique constraint `UNIQUE (match_id, user_id, match_cycle, innings, over_number)` in PostgreSQL guarantees one prediction per user per over, even under concurrent requests.
- When submitting a prediction, the server locks the match row (`FOR UPDATE`) and checks if **any ball** already exists in `balls` for `(match_cycle, innings, over_number)` — including wides and no-balls. If so, it rejects with HTTP `409`.
- When the very first delivery of an over commits, the simulator runs `UPDATE predictions SET status = 'locked' ... WHERE status = 'pending'` in the exact same transaction.
- When the over completes (or the innings ends mid-over), `settlePredictionsForOver()` computes the actual runs bucket (`0-5`, `6-10`, `11+`), awards `10` (exact), `3` (adjacent), or `0` points, and updates only rows still in `('pending', 'locked')` so each prediction can be settled **only once**.

---

## 8. How Chat Moderation and Rate Limiting Work

1. Empty or >300-character messages are rejected with `400`.
2. **Rate limit**: Each user's recent submission timestamps are tracked in a rolling 10-second window. More than 5 submissions returns `429 Too Many Requests` with a `Retry-After` header.
3. **Layer 1 (Local filter)**: Fast regex check (with simple leetspeak normalization) catches obvious slurs, profanity, harassment, and threats -> returns `422` immediately.
4. **Layer 2 (AI moderation)**: When Gemini or Groq is configured, the message is analyzed inside `<message>` tags for contextual abuse -> `422` if disallowed.
5. **Safe failure handling**: If the AI moderator fails or times out, the server returns `503` and does **not** post or broadcast the message. It never silently bypasses moderation.
6. Messages are rendered as plain React text (no `dangerouslySetInnerHTML`), preventing XSS.

---

## 9. How AI Hallucinations Are Prevented

- **Ball commentary**: Receives only factual delivery JSON (no invented history, crowd size, or ball speeds). Output is bounded to one short sentence; if the LLM fails or returns junk, an explicitly tagged `[Fallback]` deterministic line is used.
- **Ask the Match**:
  1. Checks for prompt-injection phrases ("ignore previous instructions", "system prompt", etc.) and refuses safely.
  2. Checks for unsupported stats (weather, pitch report, DRS, bowling speed, real-world players) and responds that stored match data is unavailable.
  3. Computes **every single number** in JavaScript directly from PostgreSQL rows (`computeMatchFacts`).
  4. Passes the verified JSON + user question (isolated inside `<question>` tags) to the LLM.
  5. Validates that every number in the LLM's answer exists in the verified facts JSON (`isAnswerGrounded`). If the LLM invents a number or is unavailable, the server returns a deterministic verified answer directly from PostgreSQL.

---

## 10. What Would Break First at 100,000 Concurrent Fans?

1. **Single-process WebSocket memory & event loop**: Holding 100,000 TLS WebSocket sockets and JSON-stringifying/writing to all of them sequentially on one Node.js loop would spike CPU, memory (~1–3 GB just for socket buffers), and p95 latency past 1 second.
2. **Database connection pool exhaustion during reconnect storms**: If a brief blip dropped 100,000 clients and they all reconnected simultaneously querying `SELECT * FROM balls WHERE seq > X`, PostgreSQL's connection pool (`max: 15`) would queue up and time out.
3. **In-memory rate limiting**: Running multiple servers without shared state would let a user send 5 messages per server instance instead of 5 globally.
4. **LLM quota limits**: External AI APIs would throttle under heavy Ask-the-Match traffic unless cached/rate-limited.

---

## 11. How Redis and Load Balancing Would Scale It

- **Horizontal WebSocket tier**: Run N stateless Node.js instances behind a load balancer (e.g., NGINX/ALB/Cloudflare) supporting WebSockets.
- **Single Simulator Leader**: Run the match simulator as a **separate worker process** (or guard it with a Redis distributed lock / Postgres advisory lock) so you never accidentally run duplicate simulators producing conflicting balls.
- **Redis Pub/Sub Fan-out**: The simulator commits each ball to PostgreSQL and publishes it to a Redis channel (`match:demo`). Every WebSocket server subscribes and fans out only to its own local sockets.
- **Hot Replay Ring Buffer in Redis**: Store the latest ~500 balls in a Redis Sorted Set / List so 99% of reconnecting clients replay from memory in sub-millisecond time without hitting PostgreSQL.
- **Redis Rate Limiting**: Move the rolling 10-second chat window into Redis (sliding window sorted set or Lua script) so limits are enforced globally across all instances.
- **Jittered Backoff**: Add random jitter to client reconnect delays to prevent thundering-herd spikes after deployments.
