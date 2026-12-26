import type {
  AskResponse,
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
  ScoreboardSnapshot,
} from '@krikbuzz/shared';

const TOKEN_STORAGE_KEY = 'krikbuzz_token';
const USER_STORAGE_KEY = 'krikbuzz_user';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly data?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser(): PublicUser | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PublicUser) : null;
  } catch {
    return null;
  }
}

export function saveAuthSession(token: string, user: PublicUser): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAuthSession(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
  }

  if (!res.ok) {
    const message =
      (typeof json.error === 'string' && json.error) ||
      (typeof json.message === 'string' && json.message) ||
      `Request failed (${res.status})`;
    throw new ApiError(message, res.status, json);
  }

  return json as T;
}

export const api = {
  signup(body: { name: string; email: string; password: string }) {
    return request<{ token: string; user: PublicUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  login(body: { email: string; password: string }) {
    return request<{ token: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  me() {
    return request<{ user: PublicUser }>('/api/auth/me');
  },
  listMatches() {
    return request<{ matches: MatchSummary[] }>('/api/matches');
  },
  getMatch(matchId: string) {
    return request<{ match: MatchSummary }>(`/api/matches/${encodeURIComponent(matchId)}`);
  },
  getBallsSince(matchId: string, since = 0) {
    return request<{ balls: BallEvent[]; lastSeq: number; cycle: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    );
  },
  getScoreboard(matchId: string) {
    return request<{ scoreboard: ScoreboardSnapshot }>(
      `/api/matches/${encodeURIComponent(matchId)}/scoreboard`
    );
  },
  getSummaries(matchId: string) {
    return request<{ summaries: InningsSummary[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/summaries`
    );
  },
  submitPrediction(matchId: string, body: { innings: 1 | 2; over: number; bucket: PredictionBucket }) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },
  getMyPredictions(matchId: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },
  getChat(matchId: string) {
    return request<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`
    );
  },
  sendChat(matchId: string, text: string) {
    return request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) }
    );
  },
  askMatch(matchId: string, question: string) {
    return request<AskResponse>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },
  simulate(
    matchId: string,
    body: { action?: 'next' | 'pause' | 'resume' | 'reset'; outcome?: string }
  ) {
    return request<{ ball?: BallEvent | null; scoreboard?: ScoreboardSnapshot; status?: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },
  getVapidPublicKey() {
    return request<{ enabled: boolean; publicKey: string | null }>('/api/push/vapid-public-key');
  },
  subscribePush(sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    matchId: string;
  }) {
    return request<{ subscribed: boolean }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(sub),
    });
  },
};
