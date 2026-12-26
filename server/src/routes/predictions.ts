import crypto from 'node:crypto';
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { computeScoreboard, PREDICTION_BUCKETS } from '@krikbuzz/shared';
import type { AuthenticatedRequest } from '../auth/middleware.js';
import { DuplicateError } from '../db/memoryStore.js';
import type { Store } from '../db/store.js';

const predictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2), z.coerce.number().int().min(1).max(2)]).transform((v) => v as 1 | 2),
  over: z.coerce.number().int().min(1).max(20),
  bucket: z.enum(PREDICTION_BUCKETS),
});

export function createPredictionsRouter(
  store: Store,
  requireAuth: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
): Router {
  const router = Router();

  // Exact required contract:
  // POST /api/matches/:id/predictions { innings, over, bucket } with bucket 0-5 | 6-10 | 11+
  router.post('/matches/:id/predictions', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }

      const parsed = predictionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid prediction. Provide innings (1 or 2), over (1-20), and bucket ("0-5", "6-10", or "11+").',
        });
        return;
      }

      const { innings, over, bucket } = parsed.data;
      if (over > match.totalOvers) {
        res.status(400).json({ error: `Over must be between 1 and ${match.totalOvers}.` });
        return;
      }

      // Server-side lock check: cannot predict an over that has already started or finished
      const cycleBalls = await store.getCycleBalls(match.id, match.cycle);
      const sb = computeScoreboard({
        matchId: match.id,
        teamACode: match.teamA.code,
        teamBCode: match.teamB.code,
        totalOvers: match.totalOvers,
        status: match.status,
        currentInnings: match.currentInnings,
        cycle: match.cycle,
        balls: cycleBalls,
        target: match.target,
      });

      if (innings < match.currentInnings) {
        res.status(409).json({ error: `Innings ${innings} is already complete — predictions are locked.` });
        return;
      }

      const overAlreadyHasBall = cycleBalls.some((b) => b.innings === innings && b.over === over);
      if (overAlreadyHasBall) {
        res.status(409).json({
          error: `Predictions for innings ${innings}, over ${over} are locked because the over has already started.`,
        });
        return;
      }

      const nextOpenOver = sb.active.currentOverStarted
        ? sb.active.currentOverNumber + 1
        : sb.active.currentOverNumber;

      if (innings === match.currentInnings && over < nextOpenOver) {
        res.status(409).json({
          error: `Predictions for over ${over} are locked. Next open over is ${nextOpenOver}.`,
        });
        return;
      }

      const user = req.user!;
      const prediction = await store.createPrediction({
        id: crypto.randomUUID(),
        matchId: match.id,
        userId: user.id,
        userName: user.name,
        cycle: match.cycle,
        innings,
        over,
        bucket,
      });

      res.status(201).json({ prediction });
    } catch (err) {
      if (err instanceof DuplicateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.get('/matches/:id/predictions/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const predictions = await store.getUserPredictions(match.id, req.user!.id);
      res.json({ predictions });
    } catch (err) {
      next(err);
    }
  });

  // Exact required contract: GET /api/matches/:id/leaderboard
  router.get('/matches/:id/leaderboard', async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const leaderboard = await store.getLeaderboard(match.id);
      res.json({ leaderboard });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
