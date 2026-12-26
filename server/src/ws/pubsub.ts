import { EventEmitter } from 'node:events';
import { createClient, type RedisClientType } from 'redis';
import type { ServerWsMessage } from '@krikbuzz/shared';

export interface PubSubEnvelope {
  matchId: string;
  message: ServerWsMessage;
}

export interface PubSubAdapter {
  readonly kind: 'redis' | 'memory';
  connect(): Promise<void>;
  publish(matchId: string, message: ServerWsMessage): Promise<void>;
  subscribe(handler: (envelope: PubSubEnvelope) => void): void;
  close(): Promise<void>;
}

const CHANNEL_PREFIX = 'krikbuzz:match:';

export class MemoryPubSub implements PubSubAdapter {
  readonly kind = 'memory' as const;
  private emitter = new EventEmitter();

  async connect(): Promise<void> {}

  async publish(matchId: string, message: ServerWsMessage): Promise<void> {
    this.emitter.emit('msg', { matchId, message } satisfies PubSubEnvelope);
  }

  subscribe(handler: (envelope: PubSubEnvelope) => void): void {
    this.emitter.on('msg', handler);
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

/**
 * Redis Pub/Sub adapter (G1): scales WebSocket fan-out cleanly across 2+ app instances.
 * Any instance publishing a ball, chat message, commentary, or leaderboard update
 * reaches every client connected to ANY instance within milliseconds.
 */
export class RedisPubSub implements PubSubAdapter {
  readonly kind = 'redis' as const;
  private pubClient: RedisClientType;
  private subClient: RedisClientType;
  private handlers: Array<(envelope: PubSubEnvelope) => void> = [];

  constructor(redisUrl: string) {
    this.pubClient = createClient({ url: redisUrl });
    this.subClient = createClient({ url: redisUrl });

    this.pubClient.on('error', (err) => {
      console.error('[redis:pub] error:', err.message);
    });
    this.subClient.on('error', (err) => {
      console.error('[redis:sub] error:', err.message);
    });
  }

  async connect(): Promise<void> {
    await Promise.all([this.pubClient.connect(), this.subClient.connect()]);
    await this.subClient.pSubscribe(`${CHANNEL_PREFIX}*`, (raw, channel) => {
      const matchId = channel.slice(CHANNEL_PREFIX.length);
      try {
        const message = JSON.parse(raw) as ServerWsMessage;
        for (const h of this.handlers) {
          h({ matchId, message });
        }
      } catch (err) {
        console.error('[redis:sub] failed to parse message:', err);
      }
    });
  }

  async publish(matchId: string, message: ServerWsMessage): Promise<void> {
    await this.pubClient.publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(message));
  }

  subscribe(handler: (envelope: PubSubEnvelope) => void): void {
    this.handlers.push(handler);
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.subClient.quit(), this.pubClient.quit()]);
  }
}

export async function createPubSub(redisUrl: string): Promise<PubSubAdapter> {
  if (redisUrl) {
    try {
      const redis = new RedisPubSub(redisUrl);
      await redis.connect();
      console.log('[pubsub] Connected to Redis Pub/Sub for horizontal WS fan-out (G1).');
      return redis;
    } catch (err) {
      console.warn(
        '[pubsub] Failed to connect to REDIS_URL, falling back to in-memory Pub/Sub:',
        (err as Error).message
      );
    }
  }
  return new MemoryPubSub();
}
