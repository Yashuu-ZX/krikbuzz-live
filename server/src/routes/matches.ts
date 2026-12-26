import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { computeScoreboard } from '@krikbuzz/shared';
import type { AuthenticatedRequest } from '../auth/middleware.js';
import type { Store } from '../db/store.js';
import type { BallSimulatorEngine, SimulateOutcome } from '../simulator/engine.js';

const simulateSchema = z
  .object({
    action: z.enum(['next', 'pause', 'resume', 'reset']).optional(),
    outcome: z.enum(['0', '1', '2', '3', '4', '6', 'W', 'WD', 'NB', 'B', 'LB']).optional(),
  })
  .optional();

export function createMatchesRouter(
  store: Store,
  simulator: BallSimulatorEngine,
  requireAdmin: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
): Router {
  const router = Router();

  // Exact required contract: GET /api/matches
  router.get('/matches', async (_req, res, next) => {
    try {
      const matches = await store.listMatches();
      const enriched = await Promise.all(
        matches.map(async (m) => {
          const balls = await store.getCycleBalls(m.id, m.cycle);
          const scoreboard = computeScoreboard({
            matchId: m.id,
            teamACode: m.teamA.code,
            teamBCode: m.teamB.code,
            totalOvers: m.totalOvers,
            status: m.status,
            currentInnings: m.currentInnings,
            cycle: m.cycle,
            balls,
            target: m.target,
            updatedAt: m.updatedAt,
          });
          return { ...m, scoreboard };
        })
      );
      res.json({ matches: enriched });
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id', async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const balls = await store.getCycleBalls(match.id, match.cycle);
      const scoreboard = computeScoreboard({
        matchId: match.id,
        teamACode: match.teamA.code,
        teamBCode: match.teamB.code,
        totalOvers: match.totalOvers,
        status: match.status,
        currentInnings: match.currentInnings,
        cycle: match.cycle,
        balls,
        target: match.target,
        updatedAt: match.updatedAt,
      });
      res.json({ match: { ...match, scoreboard } });
    } catch (err) {
      next(err);
    }
  });

  // Exact required contract: GET /api/matches/:id/balls?since=<seq> -> { "balls": [...] }
  router.get('/matches/:id/balls', async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const rawSince = req.query.since;
      const since =
        rawSince === undefined || rawSince === ''
          ? 0
          : Number.isFinite(Number(rawSince)) && Number(rawSince) >= 0
            ? Math.floor(Number(rawSince))
            : NaN;

      if (Number.isNaN(since)) {
        res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer.' });
        return;
      }

      const balls = await store.getBallsSince(match.id, since);
      res.json({ balls, lastSeq: match.lastSeq, cycle: match.cycle });
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/scoreboard', async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const balls = await store.getCycleBalls(match.id, match.cycle);
      const scoreboard = computeScoreboard({
        matchId: match.id,
        teamACode: match.teamA.code,
        teamBCode: match.teamB.code,
        totalOvers: match.totalOvers,
        status: match.status,
        currentInnings: match.currentInnings,
        cycle: match.cycle,
        balls,
        target: match.target,
        updatedAt: match.updatedAt,
      });
      res.json({ scoreboard });
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/summaries', async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const summaries = await store.getInningsSummaries(match.id, match.cycle);
      res.json({ summaries });
    } catch (err) {
      next(err);
    }
  });

  // Exact required contract: POST /api/matches/:id/simulate — ADMIN ONLY
  router.post('/matches/:id/simulate', requireAdmin, async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }

      const parsed = simulateSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid simulate payload.' });
        return;
      }

      const action = parsed.data?.action ?? 'next';
      if (action === 'pause') {
        const updated = await simulator.setAutoSimulate(match.id, false);
        res.json({ status: 'paused', match: updated });
        return;
      }
      if (action === 'resume') {
        const updated = await simulator.setAutoSimulate(match.id, true);
        res.json({ status: 'resumed', match: updated });
        return;
      }
      if (action === 'reset') {
        const updated = await simulator.resetCycle(match.id);
        res.json({ status: 'reset', match: updated });
        return;
      }

      const result = await simulator.bowlNext(match.id, {
        outcome: parsed.data?.outcome as SimulateOutcome | undefined,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
