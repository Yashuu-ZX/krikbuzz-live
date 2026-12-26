import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { LlmClient } from './ai/llm.js';
import { hashPassword } from './auth/jwt.js';
import { createAuthMiddleware } from './auth/middleware.js';
import type { AppConfig } from './config.js';
import { MemoryStore } from './db/memoryStore.js';
import { PgStore } from './db/pgStore.js';
import type { Store } from './db/store.js';
import { createAskRouter } from './routes/ask.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';
import { createPushRouter } from './routes/push.js';
import { WicketPushService } from './services/push.js';
import { BallSimulatorEngine } from './simulator/engine.js';
import { createDemoMatchSeed } from './simulator/rosters.js';
import { MatchWsHub } from './ws/hub.js';
import { createPubSub, type PubSubAdapter } from './ws/pubsub.js';

export interface AppInstance {
  app: express.Express;
  httpServer: http.Server;
  store: Store;
  pubsub: PubSubAdapter;
  hub: MatchWsHub;
  simulator: BallSimulatorEngine;
  llm: LlmClient;
  close(): Promise<void>;
}

async function seedInitialData(store: Store, config: AppConfig): Promise<void> {
  // Seed admin user idempotently
  const existingAdmin = await store.getUserByEmail(config.seedAdminEmail);
  if (!existingAdmin) {
    await store.createUser({
      id: crypto.randomUUID(),
      email: config.seedAdminEmail,
      name: config.seedAdminName,
      passwordHash: hashPassword(config.seedAdminPassword),
      role: 'admin',
    });
  }

  // Seed demo fan user idempotently
  const existingFan = await store.getUserByEmail(config.seedFanEmail);
  if (!existingFan) {
    await store.createUser({
      id: crypto.randomUUID(),
      email: config.seedFanEmail,
      name: config.seedFanName,
      passwordHash: hashPassword(config.seedFanPassword),
      role: 'fan',
    });
  }

  // Seed always-live 'demo' match idempotently
  await store.upsertMatch(createDemoMatchSeed(config.demoMatchOvers));
}

export async function createApp(
  config: AppConfig,
  deps?: { store?: Store; pubsub?: PubSubAdapter; warmUpBalls?: number }
): Promise<AppInstance> {
  const store =
    deps?.store ??
    (config.databaseUrl ? new PgStore(config.databaseUrl, config.schemaSqlPath) : new MemoryStore());

  await store.init();
  await seedInitialData(store, config);

  const pubsub = deps?.pubsub ?? (await createPubSub(config.redisUrl));
  const llm = new LlmClient(config);
  const pushService = new WicketPushService(config, store);

  const app = express();
  app.disable('x-powered-by');
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: false,
    })
  );
  app.use(express.json({ limit: '128kb' }));

  const httpServer = http.createServer(app);
  const hub = new MatchWsHub(httpServer, store, pubsub);
  const simulator = new BallSimulatorEngine(
    store,
    hub,
    llm,
    pushService,
    config.simulatorIntervalMs
  );

  // Warm up the always-live demo match with a lively opening if empty
  const warmUpBalls = deps?.warmUpBalls ?? 14;
  if (warmUpBalls > 0) {
    await simulator.warmUpMatch('demo', warmUpBalls);
  }
  if (config.simulatorEnabled) {
    simulator.startAuto('demo');
  }

  const { optionalAuth, requireAuth, requireAdmin } = createAuthMiddleware(store, config.jwtSecret);

  // Mount API routes (exact contract paths)
  app.use('/api', createHealthRouter(store, pubsub, llm));
  app.use('/api', createAuthRouter(store, config, requireAuth));
  app.use('/api', createMatchesRouter(store, simulator, requireAdmin));
  app.use('/api', createPredictionsRouter(store, requireAuth));
  app.use('/api', createChatRouter(store, hub, llm, requireAuth));
  app.use('/api', createAskRouter(store, llm));
  app.use('/api', optionalAuth, createPushRouter(store, pushService));

  // Explicit 404 for unknown API paths (never return HTML for /api/*)
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve built React PWA frontend from the same single service
  const distDir = config.clientDistPath;
  if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    // SPA fallback for client-side routes
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        name: 'Krikbuzz Live API',
        status: 'ok',
        message: 'Frontend build not found. Run `npm run build` to serve the web client.',
      });
    });
  }

  // Centralized error handler (never leaks stack traces to clients)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server] unhandled error:', err);
    if ((err as { type?: string })?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    res.status(500).json({ error: 'Internal server error.' });
  });

  const close = async () => {
    simulator.stopAll();
    await hub.close();
    await pubsub.close();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    await store.close();
  };

  return { app, httpServer, store, pubsub, hub, simulator, llm, close };
}
