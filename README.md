# Krikbuzz Live — Real-Time Cricket Match Centre with AI

A mobile-first, broadcast-grade live cricket match centre featuring sub-second WebSocket fan-out, gap-free reconnect replay, locked over-by-over predictions with live leaderboard, AI-moderated fan chat, grounded AI commentary and Q&A, Redis pub/sub scaling, and an offline-capable PWA scorecard.

Built for the **AccioJob India AI Open — Round 2 (Full Stack Developer · Build)**.

---

## Feature Status

### Mandatory Requirements
| ID | Requirement | Status | Notes |
|----|-------------|--------|-------|
| **M1** | Auth & server-enforced roles (`fan`, `admin`) | ✅ Done | `scrypt` password hashing + `timingSafeEqual`, HMAC-SHA256 JWT Bearer auth. Signup strictly forces `role: "fan"`. `POST /api/matches/:id/simulate` requires `admin` (401/403 enforced). |
| **M2** | Sequenced live feed & exact scoreboard | ✅ Done | Always-live `demo` match (ball every 2.5s, loops forever). Strictly increasing `seq` via atomic DB transaction. Overs/run rate count **legal balls only** (wides & no-balls add runs, do not increment overs). |
| **M3** | Realtime WS fan-out (<1s) & reconnect replay | ✅ Done | Native `ws` hub at `/ws?matchId=<id>&since=<seq>`. Race-free replay-before-live buffer + deduplication. Verified with 50 concurrent WebSocket clients (<1s). |
| **M4** | Predictions & live leaderboard | ✅ Done | Predict `0-5`, `6-10`, or `11+` before an over starts. Locked server-side on first ball, unique DB constraint prevents double predictions, scored after over (10 exact / 3 adjacent / 0 otherwise), live WS leaderboard. |
| **M5** | Fan chat + rate limit + AI moderation | ✅ Done | Realtime WS fan chat, sliding-window rate limiter (**5 msgs / 10s**, HTTP 429), layered rule + LLM moderation blocking abuse (**HTTP 422**). |
| **M6** | Grounded AI commentary & "Ask the match" | ✅ Done | (a) Async non-blocking 1-line ball commentary from ball data only. (b) Server-side fact extraction + out-of-scope refusal + post-generation numeric verifier (`verifyNoInventedNumbers`) prevents invented stats. Supports **Gemini, Groq, OpenRouter** + verified deterministic fallback. |
| **M7** | Product quality & UX | ✅ Done | Mobile-first responsive UI (bottom nav on phone, broadcast 2-column cockpit on desktop), loading/empty/error states, ARIA live regions, semantic HTML, keyboard focus rings. |

### Good-to-Have
| ID | Requirement | Status | Notes |
|----|-------------|--------|-------|
| **G1** | Scale WS hub across 2 instances with Redis pub/sub | ✅ Done | `RedisPubSub` adapter auto-activates when `REDIS_URL` is set (`docker-compose.yml` + `nginx.conf` included). |
| **G2** | AI innings summary with 3 highlights | ✅ Done | Automatically generated and broadcast when innings 1 or 2 ends; displayed in a modal and banner. |

### Bonus Features (+30 pts)
| Feature | Status | Notes |
|---------|--------|-------|
| **Offline PWA Scorecard** | ✅ Done | `manifest.webmanifest`, Service Worker (`sw.js`) network-first API cache, plus local snapshot persistence (`localStorage`) so scorecard renders cleanly offline and auto-syncs on reconnect. |
| **Push Notifications for Wickets** | ✅ Done | Bell toggle in header enables Notification API alerts + full VAPID Web Push subscription endpoints (`/api/push/*`) and SW `push` handler. |
| **Voice "Ask the match"** | ✅ Done | Microphone button uses Web Speech API (`SpeechRecognition`) with optional read-aloud (`speechSynthesis`) toggle. |

---

## Required API & WebSocket Contract

| Method | Path | Auth | Behavior |
|--------|------|------|----------|
| `GET` | `/api/health` | Public | `{ "status": "ok", ... }` |
| `POST` | `/api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (always `role: "fan"`) |
| `POST` | `/api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET` | `/api/matches` | Public | List matches with live scoreboard snapshots |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` strictly after `seq`, sorted ascending |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | JSON frames with `"type": "ball"` and strictly increasing integer `"seq"` |
| `POST` | `/api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`). `409` if locked/duplicate. |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked leaderboard entries |
| `POST` | `/api/matches/:id/chat` | Bearer | `{ text }`. `429` over 5 msgs/10s; `422` on abusive content. |
| `POST` | `/api/matches/:id/ask` | Public | `{ question }` → `{ answer, grounded, refused, source }` |
| `POST` | `/api/matches/:id/simulate` | Admin only | `401` unauth, `403` fan, `201` admin (trigger ball or pause/resume/reset) |

---

## Test Logins (Seeded Idempotently)

Configurable via `.env` (`SEED_ADMIN_*` / `SEED_FAN_*`):

| Role | Email | Password |
|------|-------|----------|
| **Fan** | `fan@krikbuzz.live` | `Fan@Krikbuzz2026!` |
| **Admin** | `admin@krikbuzz.live` | `Admin@Krikbuzz2026!` |

> Change `SEED_ADMIN_PASSWORD` in production environment settings if desired.

---

## Local Setup

### Prerequisites
- Node.js 20+ (tested on Node 22/26)
- Optional: PostgreSQL 16 (defaults to zero-config in-memory store if `DATABASE_URL` is unset)
- Optional: Redis 7 (defaults to in-memory pub/sub if `REDIS_URL` is unset)

### Quick Start
```bash
# 1. Install dependencies across all workspaces
npm install

# 2. Copy environment template (never commit .env!)
cp .env.example .env

# 3. Build shared, server, and client
npm run build

# 4. Run the unified server (API + WebSocket + Simulator + React PWA)
npm start
```
Open `http://localhost:4000` in your browser.

### Environment Variables
See [`.env.example`](./.env.example) for the complete list (`DATABASE_URL`, `JWT_SECRET`, `REDIS_URL`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `SIMULATOR_INTERVAL_MS`, `VAPID_*`).

### Multi-Instance Redis Pub/Sub Demo (G1)
```bash
docker compose up --build
```
Starts Postgres + Redis + `app-1` (simulator ON) + `app-2` (simulator OFF, receives live balls via Redis Pub/Sub) behind Nginx at `http://localhost:8080`.

---

## Testing & Verification

```bash
# Run unit tests + full HTTP/WS contract tests (includes 50-client WS fan-out < 1s)
npm test

# Type-check all workspaces
npm run typecheck

# Load-test ANY running URL (local or live Render deployment) with 50 concurrent WS clients
BASE_URL=https://your-app.onrender.com npm run test:load
```

---

## Deploying to Render

1. Push this repo to GitHub (public repository).
2. In Render, choose **New → Blueprint** and select the repo (uses [`render.yaml`](./render.yaml)).
3. Optionally add `GEMINI_API_KEY` (or `GROQ_API_KEY` / `OPENROUTER_API_KEY`) in the Render service environment variables.
4. Once live, verify:
   - `GET /api/health` returns `{"status":"ok",...}`
   - Open the URL in an **incognito window**
   - Run `BASE_URL=https://your-app.onrender.com npm run test:load`

---

## AI Usage Log

This project was developed solo with AI-assisted coding tools (Gemini / Antigravity) used for:
- Scaffolding the TypeScript monorepo (`shared`, `server`, `client`), Express routes, and Tailwind components.
- Drafting the PostgreSQL schema, `scrypt`/JWT auth module, and Vitest contract tests.
- Designing the replay-before-live WebSocket buffer and post-generation numeric verification guardrail.
- Reviewing every file for edge cases (wides/no-balls legality, duplicate prediction race conditions, moderation obfuscation, offline caching).

All requirements, architecture decisions, security controls, and test cases were reviewed and verified end-to-end.
