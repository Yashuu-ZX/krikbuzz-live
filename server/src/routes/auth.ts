import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { PublicUser } from '@krikbuzz/shared';
import { hashPassword, signToken, verifyPassword } from '../auth/jwt.js';
import type { AuthenticatedRequest } from '../auth/middleware.js';
import type { AppConfig } from '../config.js';
import { DuplicateError } from '../db/memoryStore.js';
import type { Store } from '../db/store.js';

const signupSchema = z.object({
  email: z.string().trim().email('Valid email is required.').max(120),
  password: z.string().min(6, 'Password must be at least 6 characters.').max(128),
  name: z.string().trim().min(1, 'Name is required.').max(80),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required.'),
  password: z.string().min(1, 'Password is required.'),
});

function toPublicUser(u: { id: string; email: string; name: string; role: PublicUser['role']; createdAt?: string }): PublicUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    createdAt: u.createdAt,
  };
}

export function createAuthRouter(
  store: Store,
  config: AppConfig,
  requireAuth: (req: AuthenticatedRequest, res: import('express').Response, next: import('express').NextFunction) => Promise<void>
): Router {
  const router = Router();

  // Exact required contract: POST /api/auth/signup {email,password,name} -> { token, user }
  // Security: ALWAYS assigns role 'fan' regardless of any extra fields sent in the body.
  router.post('/auth/signup', async (req, res, next) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid signup payload.' });
        return;
      }

      const email = parsed.data.email.toLowerCase();
      const passwordHash = hashPassword(parsed.data.password);
      const created = await store.createUser({
        id: crypto.randomUUID(),
        email,
        name: parsed.data.name,
        passwordHash,
        role: 'fan',
      });

      const user = toPublicUser(created);
      const token = signToken(user, config.jwtSecret, config.jwtExpiresInSeconds);
      res.status(201).json({ token, user });
    } catch (err) {
      if (err instanceof DuplicateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  // Exact required contract: POST /api/auth/login {email,password} -> { token, user }
  router.post('/auth/login', async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid login payload.' });
        return;
      }

      const stored = await store.getUserByEmail(parsed.data.email.toLowerCase());
      if (!stored || !verifyPassword(parsed.data.password, stored.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const user = toPublicUser(stored);
      const token = signToken(user, config.jwtSecret, config.jwtExpiresInSeconds);
      res.status(200).json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
