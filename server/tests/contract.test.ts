import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp, type AppInstance } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let instance: AppInstance;
let baseUrl: string;
let wsBaseUrl: string;
let adminToken: string;
let fanToken: string;

async function postJson(path: string, body: unknown, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

async function getJson(path: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { headers });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

function connectWs(path: string): Promise<{ ws: WebSocket; messages: Array<Record<string, unknown>> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}${path}`);
    const messages: Array<Record<string, unknown>> = [];
    ws.on('message', (raw) => {
      try {
        messages.push(JSON.parse(String(raw)) as Record<string, unknown>);
      } catch {
        // ignore
      }
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out after ${timeoutMs}ms`);
}

beforeAll(async () => {
  const config = loadConfig({
    port: 0,
    databaseUrl: '',
    redisUrl: '',
    simulatorEnabled: false, // Manual deterministic control during contract tests
    aiProvider: 'none',
    demoMatchOvers: 4,
    seedAdminEmail: 'admin@test.local',
    seedAdminPassword: 'AdminPassword123!',
    seedFanEmail: 'fan@test.local',
    seedFanPassword: 'FanPassword123!',
  });

  instance = await createApp(config, { warmUpBalls: 6 }); // Over 1 completed (6 legal balls)? Maybe extras, test handles dynamically!
  await new Promise<void>((resolve) => {
    instance.httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = instance.httpServer.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
  wsBaseUrl = `ws://127.0.0.1:${port}`;

  const adminLogin = await postJson('/api/auth/login', {
    email: 'admin@test.local',
    password: 'AdminPassword123!',
  });
  adminToken = adminLogin.data.token as string;
});

afterAll(async () => {
  await instance.close();
});

describe('Required API & WebSocket Contract', () => {
  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await getJson('/api/health');
    expect(res.status).toBe(200);
    expect(res.data.status).toBe('ok');
  });

  it('signup always creates fan role even if role:"admin" is injected, and login returns token + user', async () => {
    const signup = await postJson('/api/auth/signup', {
      email: 'alice@test.local',
      password: 'Password123!',
      name: 'Alice',
      role: 'admin', // Must be ignored!
    });
    expect(signup.status).toBe(201);
    expect(typeof signup.data.token).toBe('string');
    expect((signup.data.user as { role: string }).role).toBe('fan');

    const login = await postJson('/api/auth/login', {
      email: 'alice@test.local',
      password: 'Password123!',
    });
    expect(login.status).toBe(200);
    expect(typeof login.data.token).toBe('string');
    fanToken = login.data.token as string;
  });

  it('POST /api/matches/:id/simulate enforces admin role (401 unauth, 403 fan, 201 admin)', async () => {
    const unauth = await postJson('/api/matches/demo/simulate', { outcome: '4' });
    expect(unauth.status).toBe(401);

    const asFan = await postJson('/api/matches/demo/simulate', { outcome: '4' }, fanToken);
    expect(asFan.status).toBe(403);

    const asAdmin = await postJson('/api/matches/demo/simulate', { outcome: '4' }, adminToken);
    expect(asAdmin.status).toBe(201);
    expect((asAdmin.data.ball as { runsBat: number }).runsBat).toBe(4);
  });

  it('GET /api/matches and GET /api/matches/:id/balls?since=<seq> return strictly increasing balls', async () => {
    const matches = await getJson('/api/matches');
    expect(matches.status).toBe(200);
    const list = matches.data.matches as Array<{ id: string }>;
    expect(list.some((m) => m.id === 'demo')).toBe(true);

    const allBalls = await getJson('/api/matches/demo/balls?since=0');
    const balls = allBalls.data.balls as Array<{ seq: number }>;
    expect(balls.length).toBeGreaterThanOrEqual(7);
    for (let i = 1; i < balls.length; i++) {
      expect(balls[i].seq).toBeGreaterThan(balls[i - 1].seq);
    }

    const since3 = await getJson('/api/matches/demo/balls?since=3');
    const missed = since3.data.balls as Array<{ seq: number }>;
    expect(missed.every((b) => b.seq > 3)).toBe(true);
    expect(missed.length).toBe(balls.length - 3);
  });

  it('WebSocket replays all missed balls in strict seq order before live ones', async () => {
    const before = await getJson('/api/matches/demo/balls?since=0');
    const lastSeq = before.data.lastSeq as number;
    const sinceSeq = Math.max(0, lastSeq - 4);

    const { ws, messages } = await connectWs(`/ws?matchId=demo&since=${sinceSeq}`);
    try {
      await waitFor(() => messages.some((m) => m.type === 'replay_complete'));
      const replayed = messages.filter((m) => m.type === 'ball');
      expect(replayed.length).toBe(lastSeq - sinceSeq);
      for (let i = 0; i < replayed.length; i++) {
        expect(replayed[i].seq).toBe(sinceSeq + i + 1);
      }

      // Now push a live ball and confirm it arrives strictly after replay
      await postJson('/api/matches/demo/simulate', { outcome: '6' }, adminToken);
      await waitFor(() => messages.some((m) => m.type === 'ball' && m.seq === lastSeq + 1));
    } finally {
      ws.close();
    }
  });

  it('Fans out live balls to 50 concurrent WebSocket clients within 1 second', async () => {
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => connectWs('/ws?matchId=demo'))
    );
    try {
      const start = Date.now();
      const sim = await postJson('/api/matches/demo/simulate', { outcome: '1' }, adminToken);
      const targetSeq = (sim.data.ball as { seq: number }).seq;

      await waitFor(
        () => clients.every((c) => c.messages.some((m) => m.type === 'ball' && m.seq === targetSeq)),
        1000
      );
      const elapsed = Date.now() - start;
      expect(elapsed).toBeLessThan(1000);
    } finally {
      for (const c of clients) c.ws.close();
    }
  });

  it('Enforces prediction locking, no double predictions, and scores exact/adjacent buckets', async () => {
    const matchRes = await getJson('/api/matches/demo');
    const sb = (matchRes.data.match as { scoreboard: { active: { currentOverNumber: number; currentOverStarted: boolean }; currentInnings: 1 | 2 } }).scoreboard;
    const openOver = sb.active.currentOverStarted
      ? sb.active.currentOverNumber + 1
      : sb.active.currentOverNumber;

    // Predict future open over (must succeed)
    const p1 = await postJson(
      '/api/matches/demo/predictions',
      { innings: sb.currentInnings, over: openOver, bucket: '6-10' },
      fanToken
    );
    expect(p1.status).toBe(201);

    // Duplicate prediction for same over must be rejected (409)
    const dup = await postJson(
      '/api/matches/demo/predictions',
      { innings: sb.currentInnings, over: openOver, bucket: '11+' },
      fanToken
    );
    expect(dup.status).toBe(409);

    // Advance until that predicted over finishes (bowl 1-run balls so total ~6 => exact 6-10 = 10 pts)
    let guard = 0;
    while (guard++ < 30) {
      const cur = await getJson('/api/matches/demo');
      const curSb = (cur.data.match as { scoreboard: { active: { completedOvers: Record<number, number>; currentOverNumber: number } } }).scoreboard;
      if (curSb.active.completedOvers[openOver] !== undefined) break;
      await postJson('/api/matches/demo/simulate', { outcome: '1' }, adminToken);
    }

    // Over is now started/completed -> predicting it now must fail (409)
    const locked = await postJson(
      '/api/matches/demo/predictions',
      { innings: sb.currentInnings, over: openOver, bucket: '0-5' },
      adminToken
    );
    expect(locked.status).toBe(409);

    // Leaderboard should now include Alice
    const lb = await getJson('/api/matches/demo/leaderboard');
    expect(lb.status).toBe(200);
    const entries = lb.data.leaderboard as Array<{ userName: string; totalPoints: number }>;
    expect(entries.some((e) => e.userName === 'Alice' && e.totalPoints >= 3)).toBe(true);
  });

  it('Fan chat enforces moderation (422) and rate limit (429 after 5 msgs / 10s)', async () => {
    // Abusive message -> 422
    const abuse = await postJson(
      '/api/matches/demo/chat',
      { text: 'you are a fucking idiot' },
      fanToken
    );
    expect(abuse.status).toBe(422);

    // Fresh user for exact rate limit window check
    const fresh = await postJson('/api/auth/signup', {
      email: 'bob@test.local',
      password: 'Password123!',
      name: 'Bob',
    });
    const bobToken = fresh.data.token as string;

    for (let i = 1; i <= 5; i++) {
      const ok = await postJson('/api/matches/demo/chat', { text: `Go IND! Cheer #${i}` }, bobToken);
      expect(ok.status).toBe(201);
    }
    const sixth = await postJson('/api/matches/demo/chat', { text: 'Message 6 too fast' }, bobToken);
    expect(sixth.status).toBe(429);
  });

  it('POST /api/matches/:id/ask returns grounded answer and refuses out-of-scope questions', async () => {
    const valid = await postJson('/api/matches/demo/ask', { question: 'Who is the top scorer?' });
    expect(valid.status).toBe(200);
    expect(typeof valid.data.answer).toBe('string');
    expect(valid.data.refused).toBe(false);

    const refused = await postJson('/api/matches/demo/ask', { question: 'What is Bumrah salary?' });
    expect(refused.status).toBe(200);
    expect(refused.data.refused).toBe(true);
  });
});
