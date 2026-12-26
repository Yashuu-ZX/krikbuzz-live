import crypto from 'node:crypto';
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import type { LlmClient } from '../ai/llm.js';
import { moderateChatMessage } from '../ai/moderation.js';
import type { AuthenticatedRequest } from '../auth/middleware.js';
import type { Store } from '../db/store.js';
import { SlidingWindowRateLimiter } from '../middleware/rateLimit.js';
import type { MatchWsHub } from '../ws/hub.js';

const chatSchema = z.object({
  text: z.string().trim().min(1, 'Message cannot be empty.').max(280, 'Message must be 280 characters or fewer.'),
});

export function createChatRouter(
  store: Store,
  hub: MatchWsHub,
  llm: LlmClient,
  requireAuth: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
): Router {
  const router = Router();
  // M5 exact requirement: 5 messages per 10 seconds per user
  const chatLimiter = new SlidingWindowRateLimiter(5, 10_000);
  const pruneInterval = setInterval(() => chatLimiter.prune(), 60_000);
  pruneInterval.unref?.();

  router.get('/matches/:id/chat', async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const messages = await store.getChatMessages(match.id, 60);
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  // Exact required contract: POST /api/matches/:id/chat { text }
  // Returns 429 on >5 msgs/10s, 422 on abusive content blocked by moderation.
  router.post('/matches/:id/chat', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }

      const parsed = chatSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid chat message.' });
        return;
      }

      const user = req.user!;
      const limit = chatLimiter.consume(`${match.id}:${user.id}`);
      res.setHeader('X-RateLimit-Limit', String(limit.limit));
      res.setHeader('X-RateLimit-Remaining', String(limit.remaining));

      if (!limit.allowed) {
        const retrySec = Math.ceil(limit.retryAfterMs / 1000);
        res.setHeader('Retry-After', String(retrySec));
        res.status(429).json({
          error: `Rate limit exceeded: max 5 messages per 10 seconds. Please wait ${retrySec}s.`,
          retryAfterMs: limit.retryAfterMs,
        });
        return;
      }

      const moderation = await moderateChatMessage(llm, parsed.data.text);
      if (!moderation.allowed) {
        res.status(422).json({
          error: moderation.reason ?? 'Message blocked by AI moderation.',
          reason: moderation.reason ?? 'Abusive content detected.',
          flagged: true,
          source: moderation.source,
        });
        return;
      }

      const message = await store.addChatMessage({
        id: crypto.randomUUID(),
        matchId: match.id,
        userId: user.id,
        userName: user.name,
        role: user.role,
        text: parsed.data.text,
        createdAt: new Date().toISOString(),
      });

      await hub.publish(match.id, {
        type: 'chat',
        matchId: match.id,
        message,
      });

      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
