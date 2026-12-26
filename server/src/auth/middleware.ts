import type { NextFunction, Request, Response } from 'express';
import type { PublicUser } from '@krikbuzz/shared';
import type { Store } from '../db/store.js';
import { verifyToken } from './jwt.js';

export interface AuthenticatedRequest extends Request {
  user?: PublicUser;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

export function createAuthMiddleware(store: Store, jwtSecret: string) {
  const loadUserFromRequest = async (req: Request): Promise<PublicUser | null> => {
    const token = extractBearerToken(req);
    if (!token) return null;
    const payload = verifyToken(token, jwtSecret);
    if (!payload) return null;
    const stored = await store.getUserById(payload.sub);
    if (!stored) return null;
    // Always trust the authoritative role stored in the database
    return {
      id: stored.id,
      email: stored.email,
      name: stored.name,
      role: stored.role,
      createdAt: stored.createdAt,
    };
  };

  const optionalAuth = async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      const user = await loadUserFromRequest(req);
      if (user) req.user = user;
    } catch {
      // Ignore optional auth lookup failures
    }
    next();
  };

  const requireAuth = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = await loadUserFromRequest(req);
      if (!user) {
        res.status(401).json({ error: 'Authentication required. Please log in with a Bearer token.' });
        return;
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };

  const requireAdmin = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = await loadUserFromRequest(req);
      if (!user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (user.role !== 'admin') {
        res.status(403).json({ error: 'Forbidden: admin role required.' });
        return;
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };

  return { optionalAuth, requireAuth, requireAdmin };
}
