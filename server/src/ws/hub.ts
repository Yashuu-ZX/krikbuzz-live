import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ServerWsMessage } from '@krikbuzz/shared';
import { computeScoreboard } from '@krikbuzz/shared';
import type { Store } from '../db/store.js';
import type { PubSubAdapter } from './pubsub.js';

interface TrackedClient {
  ws: WebSocket;
  matchId: string;
  alive: boolean;
  /** True while fetching & sending missed balls since the client's `since` cursor. */
  replaying: boolean;
  /** Highest ball `seq` already sent to this client during replay or live mode. */
  lastSentBallSeq: number;
  /** Live messages buffered while replay is in progress to guarantee strict ordering & zero gaps. */
  pendingLive: ServerWsMessage[];
}

export class MatchWsHub {
  private wss: WebSocketServer;
  private rooms = new Map<string, Set<TrackedClient>>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(
    httpServer: HttpServer,
    private store: Store,
    private pubsub: PubSubAdapter
  ) {
    this.wss = new WebSocketServer({
      server: httpServer,
      path: '/ws',
      perMessageDeflate: false, // Faster low-latency fan-out for 50+ concurrent clients
    });

    this.pubsub.subscribe(({ matchId, message }) => {
      this.fanOutLocal(matchId, message);
    });

    this.wss.on('connection', (ws, req) => {
      void this.handleConnection(ws, req.url ?? '/ws');
    });

    // Heartbeat keeps proxy/Render connections alive and prunes half-open sockets
    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const client of clients) {
          if (!client.alive) {
            client.ws.terminate();
            clients.delete(client);
            continue;
          }
          client.alive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 25_000);
    this.heartbeatTimer.unref?.();
  }

  getConnectedCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const set of this.rooms.values()) total += set.size;
    return total;
  }

  async publish(matchId: string, message: ServerWsMessage): Promise<void> {
    await this.pubsub.publish(matchId, message);
  }

  private safeSend(ws: WebSocket, payload: string): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Fan out a message to every local socket subscribed to `matchId`.
   * Pre-serializes JSON once per broadcast so 50+ clients get identical frames within milliseconds.
   */
  private fanOutLocal(matchId: string, message: ServerWsMessage): void {
    const clients = this.rooms.get(matchId);
    if (!clients || clients.size === 0) return;

    const serialized = JSON.stringify(message);
    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        clients.delete(client);
        continue;
      }
      if (client.replaying) {
        // Buffer live deliveries until replay finishes so missed balls ALWAYS precede live ones
        client.pendingLive.push(message);
        continue;
      }
      if (message.type === 'ball') {
        if (message.seq <= client.lastSentBallSeq) continue; // Deduplicate
        client.lastSentBallSeq = message.seq;
      }
      this.safeSend(client.ws, serialized);
    }
  }

  private async handleConnection(ws: WebSocket, rawUrl: string): Promise<void> {
    let url: URL;
    try {
      url = new URL(rawUrl, 'http://localhost');
    } catch {
      ws.close(1008, 'Invalid WebSocket URL');
      return;
    }

    const matchId = (url.searchParams.get('matchId') ?? 'demo').trim();
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const parsedSince = hasSince ? Number(sinceParam) : 0;
    const sinceSeq = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

    const match = await this.store.getMatch(matchId);
    if (!match) {
      this.safeSend(ws, JSON.stringify({ type: 'error', message: `Match "${matchId}" not found.` }));
      ws.close(1008, 'Match not found');
      return;
    }

    const client: TrackedClient = {
      ws,
      matchId,
      alive: true,
      replaying: true,
      lastSentBallSeq: sinceSeq,
      pendingLive: [],
    };

    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    room.add(client);

    ws.on('pong', () => {
      client.alive = true;
    });

    ws.on('message', (data) => {
      try {
        const parsed = JSON.parse(String(data)) as { type?: string };
        if (parsed.type === 'ping') {
          this.safeSend(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    const cleanup = () => {
      const r = this.rooms.get(matchId);
      if (r) {
        r.delete(client);
        if (r.size === 0) this.rooms.delete(matchId);
      }
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);

    try {
      // 1. Load missed balls strictly after `sinceSeq` AND current cycle balls for scoreboard snapshot
      const [missedBalls, cycleBalls] = await Promise.all([
        this.store.getBallsSince(matchId, sinceSeq),
        this.store.getCycleBalls(matchId, match.cycle),
      ]);

      // 2. If client provided `since`, replay every missed ball in strict ascending seq order FIRST
      //    (so automated tests listening on /ws?matchId=demo&since=X immediately receive all missed balls).
      if (hasSince) {
        // Replay missed balls before snapshot or send snapshot first?
        // Sending snapshot first gives UI immediate state, and every ball frame still carries `type: "ball"` & ascending `seq`.
        const currentScoreboard = computeScoreboard({
          matchId: match.id,
          teamACode: match.teamA.code,
          teamBCode: match.teamB.code,
          totalOvers: match.totalOvers,
          status: match.status,
          currentInnings: match.currentInnings,
          cycle: match.cycle,
          balls: cycleBalls,
          target: match.target,
          updatedAt: match.updatedAt,
        });

        this.safeSend(
          ws,
          JSON.stringify({
            type: 'snapshot',
            matchId: match.id,
            lastSeq: match.lastSeq,
            status: match.status,
            scoreboard: currentScoreboard,
            replayFromSeq: sinceSeq,
          } satisfies ServerWsMessage)
        );

        let replayCount = 0;
        // Incrementally build scoreboard across replayed balls within the same cycle for accuracy
        const replayCycleBalls: typeof cycleBalls = [];
        const preReplayBalls = cycleBalls.filter((b) => b.seq <= sinceSeq);
        replayCycleBalls.push(...preReplayBalls);

        for (const ball of missedBalls) {
          if (ball.seq <= client.lastSentBallSeq) continue;
          if (ball.cycle === match.cycle) {
            replayCycleBalls.push(ball);
          }
          const ballSnapshot =
            ball.cycle === match.cycle
              ? computeScoreboard({
                  matchId: match.id,
                  teamACode: match.teamA.code,
                  teamBCode: match.teamB.code,
                  totalOvers: match.totalOvers,
                  status: match.status,
                  currentInnings: ball.innings,
                  cycle: ball.cycle,
                  balls: replayCycleBalls,
                  target: ball.innings === 2 ? match.target : null,
                  updatedAt: ball.timestamp,
                })
              : currentScoreboard;

          client.lastSentBallSeq = ball.seq;
          replayCount += 1;
          this.safeSend(
            ws,
            JSON.stringify({
              type: 'ball',
              matchId,
              seq: ball.seq,
              ball,
              scoreboard: ballSnapshot,
              replayed: true,
            } satisfies ServerWsMessage)
          );
        }

        // 3. Drain live messages buffered during replay, preserving strict seq order & deduplicating
        const bufferedBalls = client.pendingLive
          .filter((m): m is Extract<ServerWsMessage, { type: 'ball' }> => m.type === 'ball')
          .sort((a, b) => a.seq - b.seq);
        const bufferedOthers = client.pendingLive.filter((m) => m.type !== 'ball');

        for (const msg of bufferedBalls) {
          if (msg.seq <= client.lastSentBallSeq) continue;
          client.lastSentBallSeq = msg.seq;
          this.safeSend(ws, JSON.stringify(msg));
        }
        for (const msg of bufferedOthers) {
          this.safeSend(ws, JSON.stringify(msg));
        }

        client.pendingLive = [];
        client.replaying = false;

        this.safeSend(
          ws,
          JSON.stringify({
            type: 'replay_complete',
            matchId,
            replayedCount: replayCount,
            lastSeq: client.lastSentBallSeq,
          } satisfies ServerWsMessage)
        );
      } else {
        // Fresh connection without `since`: send snapshot immediately and subscribe to live stream
        const latestMatch = (await this.store.getMatch(matchId)) ?? match;
        const scoreboard = computeScoreboard({
          matchId: latestMatch.id,
          teamACode: latestMatch.teamA.code,
          teamBCode: latestMatch.teamB.code,
          totalOvers: latestMatch.totalOvers,
          status: latestMatch.status,
          currentInnings: latestMatch.currentInnings,
          cycle: latestMatch.cycle,
          balls: cycleBalls,
          target: latestMatch.target,
          updatedAt: latestMatch.updatedAt,
        });
        client.lastSentBallSeq = latestMatch.lastSeq;
        this.safeSend(
          ws,
          JSON.stringify({
            type: 'snapshot',
            matchId: latestMatch.id,
            lastSeq: latestMatch.lastSeq,
            status: latestMatch.status,
            scoreboard,
            replayFromSeq: latestMatch.lastSeq,
          } satisfies ServerWsMessage)
        );

        const buffered = client.pendingLive;
        client.pendingLive = [];
        client.replaying = false;
        for (const msg of buffered) {
          if (msg.type === 'ball') {
            if (msg.seq <= client.lastSentBallSeq) continue;
            client.lastSentBallSeq = msg.seq;
          }
          this.safeSend(ws, JSON.stringify(msg));
        }
      }
    } catch (err) {
      console.error('[ws] error initializing client:', err);
      client.pendingLive = [];
      client.replaying = false;
    }
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
