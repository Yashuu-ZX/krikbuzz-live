import { Router } from 'express';
import { z } from 'zod';
import { askTheMatch } from '../ai/ask.js';
import type { LlmClient } from '../ai/llm.js';
import type { Store } from '../db/store.js';

const askSchema = z.object({
  question: z.string().trim().min(1, 'Please enter a question.').max(300, 'Question is too long.'),
});

export function createAskRouter(store: Store, llm: LlmClient): Router {
  const router = Router();

  // Exact required contract: POST /api/matches/:id/ask { question } -> { "answer": "..." }
  router.post('/matches/:id/ask', async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }

      const parsed = askSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid question.' });
        return;
      }

      const cycleBalls = await store.getCycleBalls(match.id, match.cycle);
      const response = await askTheMatch(llm, match, cycleBalls, parsed.data.question);
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
