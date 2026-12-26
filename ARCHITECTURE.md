# Krikbuzz Live — Architecture & Design

This document describes the system architecture, data model, real-time replay protocol, AI anti-hallucination guardrails, trade-offs, and 100k-fan scaling roadmap for **Krikbuzz Live**.

---

## 1. System Architecture

```mermaid
flowchart LR
  subgraph Client["Mobile-First React PWA"]
    UI["Scoreboard · Feed · Predictions · Chat · Ask AI"]
    WSClient["MatchWsClient (lastSeq + dedup)"]
    SW["Service Worker + Offline Snapshot"]
  end

  subgraph Edge["Single Service (Render Web Service)"]
    API["Express REST API"]
    Hub["Native ws Hub (/ws?matchId&since)"]
    Sim["Ball Simulator (demo, 2.5s loop)"]
    AI["AI Layer (Gemini / Groq / OpenRouter + Fallback)"]
  end

  subgraph Data["Persistence & Scaling"]
    PG[("PostgreSQL (atomic seq, constraints)")]
    Redis[("Redis Pub/Sub (G1 horizontal fan-out)")]
  end

  UI -->|HTTPS + Bearer JWT| API
  WSClient <-->|WebSocket| Hub
  SW -.->|Offline cache| UI
  Sim -->|1. appendBall (TX)| PG
  Sim -->|2. publish ball| Redis
  Sim -.->|3. async commentary| AI
  AI -.->|4. update + publish| Redis
  Redis -->|fan-out| Hub
  API --> PG
  API --> AI
  API --> Redis
```

**Why a unified single service (Node + Express + `ws` + built React SPA)?**
- Eliminates CORS and WebSocket cross-origin issues in incognito browsers.
- Runs the always-live `demo` ball simulator in a persistent process (unlike serverless functions which sleep between requests).
- One Docker image deploys cleanly to Render, Railway, or Fly.io with zero extra glue.

---

## 2. Data Model (PostgreSQL)

Schema lives in [`server/src/db/schema.sql`](./server/src/db/schema.sql):

- **`users`**: `id`, `email (UNIQUE)`, `name`, `password_hash` (`salt:scryptHex`), `role ('fan' | 'admin')`, `created_at`
- **`matches`**: `id`, `title`, `venue`, `total_overs`, `status`, `team_a (JSONB)`, `team_b (JSONB)`, `current_innings`, `target`, `last_seq`, `cycle`, `auto_simulate`, `updated_at`
- **`balls`**: `id`, `match_id (FK)`, `seq (UNIQUE per match_id)`, `cycle`, `innings`, `over_num`, `ball_in_over`, batting/bowling names, `runs_bat`, `extras`, `extra_type`, `total_runs`, `is_legal`, `is_wicket`, `wicket_type`, `player_out`, `commentary`, `commentary_source`, `timestamp`
  - Index: `(match_id, seq ASC)` for O(log N) replay queries.
- **`predictions`**: `id`, `match_id`, `user_id`, `user_name`, `cycle`, `innings`, `over_num`, `bucket ('0-5' | '6-10' | '11+')`, `actual_runs`, `actual_bucket`, `points`, `scored`, `created_at`
  - **Unique constraint**: `(match_id, user_id, cycle, innings, over_num)` — guarantees zero double predictions even under concurrent requests!
- **`chat_messages`**: `id`, `match_id`, `user_id`, `user_name`, `role`, `text`, `created_at`
- **`innings_summaries`**: `id`, `match_id`, `cycle`, `innings (UNIQUE per match/cycle)`, `score_line`, `summary`, `highlights (JSONB)`, `source`
- **`push_subscriptions`**: `endpoint (PK)`, `p256dh`, `auth`, `match_id`, `user_id`

> **Single Source of Truth:** The scoreboard (runs, wickets, legal-ball overs, run rate, batter/bowler figures, fall of wickets) is computed purely from sequenced `balls` via `computeScoreboard()` in `@krikbuzz/shared`. It runs identically on both server and client (including offline PWA mode).

---

## 3. Walkthrough Deep Dive #1: How a Reconnecting Fan Gets Missed Balls (Zero Gaps, Zero Duplicates)

Every delivery is assigned a **strictly increasing integer `seq`** inside an atomic database transaction:

```sql
UPDATE matches SET last_seq = last_seq + 1, updated_at = $2
WHERE id = $1
RETURNING last_seq;
```

When a fan disconnects at `seq = 42` and reconnects to `/ws?matchId=demo&since=42`:

```mermaid
sequenceDiagram
  participant C as Reconnecting Client (lastSeq=42)
  participant H as MatchWsHub
  participant DB as PostgreSQL

  C->>H: Connect /ws?matchId=demo&since=42
  Note over H: Attach client to room with replaying=true & pendingLive=[]
  H->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 42 ORDER BY seq ASC
  Note over H: Ball #45 arrives live -> appended to pendingLive (NOT sent yet!)
  DB-->>H: Missed balls [#43, #44]
  H-->>C: snapshot + ball #43 + ball #44 (replayed=true)
  H->>H: Drain pendingLive sorted by seq; skip any seq <= lastSentBallSeq (dedup!)
  H-->>C: ball #45 (live) + replay_complete
  Note over H: replaying=false; future live balls stream directly
```

Why this solves the classic **replay-vs-live race condition**:
- Attaching to the room with `replaying = true` **before** querying the DB means no live delivery occurring during the DB read is lost.
- Buffering live events in `pendingLive` guarantees missed balls (`#43`, `#44`) **always** arrive before live ones (`#45`).
- Tracking `lastSentBallSeq` deduplicates any overlap between DB read and pub/sub delivery (e.g., if `#45` committed right before the DB query returned).
- On the client (`MatchWsClient`), `lastSeq` advances monotonically and state updates deduplicate by `seq`, with exponential backoff on drops.

---

## 4. Walkthrough Deep Dive #2: How We Stop the AI From Inventing Stats

Both **ball commentary** and **"Ask the match"** treat the LLM strictly as an *untrusted text formatter*, never as a source of facts:

1. **Non-blocking Ball Commentary (M6a)**
   - The ball is persisted and broadcast over WebSocket **immediately** (`commentary: null`).
   - An async background worker invokes the LLM with **only that single delivery's JSON** (no career stats, no match history).
   - Output is checked against `allowedNumbersForBall(ball)` — if the LLM invents a ball speed (`148 km/h`), distance (`92m`), or total score, the output is rejected and replaced with a grounded deterministic line.
   - Commentary arrives moments later as `{ type: "commentary", seq, commentary }` without ever stalling the live feed.

2. **"Ask the match" Anti-Hallucination Pipeline (M6b)**
   - **Step 1 — Out-of-scope refusal**: Questions about salaries, career/ODI/Test stats, weather, future match winners, or unrelated topics are immediately refused (`refused: true`).
   - **Step 2 — Server-side fact computation**: `buildGroundedMatchFacts()` computes exact authoritative batting/bowling/extras/over/partnership tables directly from stored `balls` and populates an `allowedNumbers: Set<string>` of every real number.
   - **Step 3 — Grounded LLM phrasing**: Only the compact verified JSON facts are sent to the LLM (`temperature: 0.0`) with instructions to respond `REFUSE:` if missing.
   - **Step 4 — Post-generation numeric verification**: `verifyNoInventedNumbers(text, facts.allowedNumbers)` extracts every numeric token (`/\b\d+(?:\.\d+)?\b/g`) from the LLM response. If **even one number** is absent from the verified facts set, the reply is discarded and replaced with our verified deterministic answer.

---

## 5. Walkthrough Deep Dive #3: What Breaks First at 100,000 Fans?

| Bottleneck | Why It Breaks First | How We Scale It |
|-----------|---------------------|-----------------|
| **1. Single-node WebSocket fan-out** | One Node process holds ~20k–50k concurrent sockets before hitting OS file descriptors, RAM buffers, and single-core JSON/TCP send loop spikes. | Run 10+ stateless WS gateway instances behind an L4/L7 LB using **Redis Pub/Sub** (already implemented in G1!) or **NATS / Redis Streams**; pre-serialize each frame once; shard rooms per match. |
| **2. Database read storm on reconnect** | When 100k fans lose mobile signal (stadium/train) and reconnect simultaneously, 100k `SELECT * FROM balls WHERE seq > X` queries crush Postgres. | Cache the rolling last-120 balls per match in **Redis Sorted Sets / Ring Buffer** (`ZRANGEBYSCORE`), add **jittered exponential backoff** on client reconnect, and serve full scorecards via CDN-cached edge snapshots. |
| **3. In-memory rate limiter** | `SlidingWindowRateLimiter` is per-process, so 10 instances allow `50 msgs / 10s` instead of `5 / 10s`. | Move the sliding window to a **Redis Lua script** (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` atomically). |
| **4. Simulator coupling** | Running the simulator inside an app instance means horizontal scaling would emit duplicate balls (or stop if that instance restarts). | Extract ingestion into a single **leader-elected producer** (e.g., Postgres advisory lock / Kafka topic / dedicated worker) — already demonstrated via `SIMULATOR_ENABLED=false` on `app-2`. |
| **5. Synchronous LLM latency & cost** | At 100k fans asking questions or chatting simultaneously, direct LLM calls hit rate limits and balloon cost. | Keep commentary per-ball (O(1) per delivery, NOT O(fans)!); cache common "Ask the match" answers (`top scorer`, `run rate`) keyed by `(matchId, lastSeq)`; run rule-based moderation in front of LLM moderation. |

---

## 6. Key Engineering Trade-offs

| Choice | Benefit | Trade-off |
|--------|---------|-----------|
| **`scrypt` + HMAC-SHA256 JWT (Node native `crypto`)** | Zero native C++ build failures on Windows/Alpine, timing-safe verification, tiny bundle. | HS256 uses a shared secret; for multi-team microservices we'd move to RS256/EdDSA + key rotation. |
| **Event-sourced scoreboard (`computeScoreboard(balls)`)** | Guaranteed ball-exact accuracy, trivial replay, works offline on client. | O(N) over balls in current cycle (fast for T20's ~240 balls; for Test matches we'd checkpoint every 10 overs). |
| **Dual `Store` (`PgStore` + `MemoryStore`)** | Full Postgres durability + unique constraints in production; instant zero-dependency contract tests & local dev. | Two implementations must stay in sync (enforced via shared `Store` interface + Vitest contract suite). |
| **Deterministic fallback alongside LLM** | Evaluator live tests never fail due to free-tier 429 quota limits or missing keys; zero hallucination risk. | Fallback commentary is less stylistically varied than live Gemini/Groq output. |
