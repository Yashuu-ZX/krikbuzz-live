import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return value.toLowerCase() === 'true' || value === '1';
}

function parseIntSafe(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export type AiProviderName = 'auto' | 'gemini' | 'groq' | 'openrouter' | 'none';

export interface AppConfig {
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  corsOrigin: string;
  jwtSecret: string;
  jwtExpiresInSeconds: number;
  databaseUrl: string;
  redisUrl: string;
  simulatorEnabled: boolean;
  simulatorIntervalMs: number;
  demoMatchOvers: number;
  seedAdminEmail: string;
  seedAdminPassword: string;
  seedAdminName: string;
  seedFanEmail: string;
  seedFanPassword: string;
  seedFanName: string;
  aiProvider: AiProviderName;
  geminiApiKey: string;
  geminiModel: string;
  groqApiKey: string;
  groqModel: string;
  openRouterApiKey: string;
  openRouterModel: string;
  aiTimeoutMs: number;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  clientDistPath: string;
  schemaSqlPath: string;
}

function parseExpiresToSeconds(value: string | undefined): number {
  if (!value) return 7 * 24 * 60 * 60;
  const match = /^(\d+)([smhd])$/.exec(value.trim());
  if (!match) return 7 * 24 * 60 * 60;
  const amount = Number(match[1]);
  const unit = match[2];
  const mult = unit === 's' ? 1 : unit === 'm' ? 60 : unit === 'h' ? 3600 : 86400;
  return amount * mult;
}

export function loadConfig(overrides?: Partial<AppConfig>): AppConfig {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';

  let jwtSecret = process.env.JWT_SECRET ?? '';
  if (!jwtSecret) {
    if (isProduction) {
      // Ephemeral strong fallback keeps the process safe if Render didn't inject yet,
      // while logging a clear warning so operators set JWT_SECRET explicitly.
      jwtSecret = crypto.randomBytes(32).toString('hex');
      console.warn('[config] WARNING: JWT_SECRET not set in production; using ephemeral secret.');
    } else {
      jwtSecret = 'dev-only-krikbuzz-local-secret-change-in-production';
    }
  }

  const rawProvider = (process.env.AI_PROVIDER ?? 'auto').toLowerCase() as AiProviderName;
  const aiProvider: AiProviderName = ['auto', 'gemini', 'groq', 'openrouter', 'none'].includes(rawProvider)
    ? rawProvider
    : 'auto';

  const base: AppConfig = {
    port: parseIntSafe(process.env.PORT, 4000),
    nodeEnv,
    isProduction,
    corsOrigin: process.env.CORS_ORIGIN ?? '*',
    jwtSecret,
    jwtExpiresInSeconds: parseExpiresToSeconds(process.env.JWT_EXPIRES_IN),
    databaseUrl: process.env.DATABASE_URL?.trim() ?? '',
    redisUrl: process.env.REDIS_URL?.trim() ?? '',
    simulatorEnabled: parseBool(process.env.SIMULATOR_ENABLED, true),
    simulatorIntervalMs: parseIntSafe(process.env.SIMULATOR_INTERVAL_MS, 2500),
    demoMatchOvers: Math.min(20, Math.max(2, parseIntSafe(process.env.DEMO_MATCH_OVERS, 20))),
    seedAdminEmail: (process.env.SEED_ADMIN_EMAIL ?? 'admin@krikbuzz.live').toLowerCase(),
    seedAdminPassword: process.env.SEED_ADMIN_PASSWORD ?? 'Admin@Krikbuzz2026!',
    seedAdminName: process.env.SEED_ADMIN_NAME ?? 'Match Admin',
    seedFanEmail: (process.env.SEED_FAN_EMAIL ?? 'fan@krikbuzz.live').toLowerCase(),
    seedFanPassword: process.env.SEED_FAN_PASSWORD ?? 'Fan@Krikbuzz2026!',
    seedFanName: process.env.SEED_FAN_NAME ?? 'Rohit Fan',
    aiProvider,
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() ?? '',
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.0-flash',
    groqApiKey: process.env.GROQ_API_KEY?.trim() ?? '',
    groqModel: process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant',
    openRouterApiKey: process.env.OPENROUTER_API_KEY?.trim() ?? '',
    openRouterModel: process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.0-flash-001',
    aiTimeoutMs: parseIntSafe(process.env.AI_TIMEOUT_MS, 6000),
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY?.trim() ?? '',
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY?.trim() ?? '',
    vapidSubject: process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@krikbuzz.live',
    clientDistPath: path.resolve(__dirname, '../../client/dist'),
    schemaSqlPath: path.resolve(__dirname, '../src/db/schema.sql'),
  };

  return { ...base, ...overrides };
}
