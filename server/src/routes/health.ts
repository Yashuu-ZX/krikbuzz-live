import { Router } from 'express';
import type { Store } from '../db/store.js';
import type { PubSubAdapter } from '../ws/pubsub.js';
import type { LlmClient } from '../ai/llm.js';

export function createHealthRouter(store: Store, pubsub: PubSubAdapter, llm: LlmClient): Router {
  const router = Router();

  // Exact required contract: GET /api/health -> { "status": "ok" }
  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      store: store.kind,
      pubsub: pubsub.kind,
      aiProvider: llm.activeProvider,
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
