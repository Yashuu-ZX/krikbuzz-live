import { Router } from 'express';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../auth/middleware.js';
import type { Store } from '../db/store.js';
import type { WicketPushService } from '../services/push.js';

const subscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
  matchId: z.string().optional(),
});

export function createPushRouter(store: Store, pushService: WicketPushService): Router {
  const router = Router();

  router.get('/push/vapid-public-key', (_req, res) => {
    res.json({
      enabled: pushService.isEnabled,
      publicKey: pushService.publicKey,
    });
  });

  router.post('/push/subscribe', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = subscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid push subscription payload.' });
        return;
      }
      await store.savePushSubscription({
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        matchId: parsed.data.matchId ?? 'demo',
        userId: req.user?.id ?? null,
      });
      res.status(201).json({ subscribed: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/push/unsubscribe', async (req, res, next) => {
    try {
      const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
      if (endpoint) {
        await store.deletePushSubscription(endpoint);
      }
      res.json({ subscribed: false });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
