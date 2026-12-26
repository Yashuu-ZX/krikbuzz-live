import type {
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  UserRole,
} from '@krikbuzz/shared';
import {
  buildLeaderboardFromPredictions,
  type NewBallInput,
  type PushSubscriptionRecord,
  type Store,
  type StoredUser,
} from './store.js';

export class DuplicateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateError';
  }
}

export class MemoryStore implements Store {
  readonly kind = 'memory' as const;

  private users = new Map<string, StoredUser>();
  private usersByEmail = new Map<string, string>();
  private matches = new Map<string, MatchSummary>();
  private ballsByMatch = new Map<string, BallEvent[]>();
  private predictionsByMatch = new Map<string, PredictionRecord[]>();
  private chatByMatch = new Map<string, ChatMessage[]>();
  private summariesByMatch = new Map<string, InningsSummary[]>();
  private pushSubs = new Map<string, PushSubscriptionRecord>();

  async init(): Promise<void> {
    // Nothing to initialize for in-memory store
  }

  async close(): Promise<void> {
    // Nothing to close
  }

  async createUser(input: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    role: UserRole;
  }): Promise<StoredUser> {
    const email = input.email.toLowerCase();
    if (this.usersByEmail.has(email)) {
      throw new DuplicateError('An account with this email already exists.');
    }
    const user: StoredUser = {
      id: input.id,
      email,
      name: input.name,
      passwordHash: input.passwordHash,
      role: input.role,
      createdAt: new Date().toISOString(),
    };
    this.users.set(user.id, user);
    this.usersByEmail.set(email, user.id);
    return { ...user };
  }

  async getUserByEmail(email: string): Promise<StoredUser | null> {
    const id = this.usersByEmail.get(email.toLowerCase());
    if (!id) return null;
    const u = this.users.get(id);
    return u ? { ...u } : null;
  }

  async getUserById(id: string): Promise<StoredUser | null> {
    const u = this.users.get(id);
    return u ? { ...u } : null;
  }

  async upsertMatch(match: MatchSummary): Promise<MatchSummary> {
    const existing = this.matches.get(match.id);
    const saved: MatchSummary = existing ? { ...existing } : { ...match };
    this.matches.set(match.id, saved);
    if (!this.ballsByMatch.has(match.id)) this.ballsByMatch.set(match.id, []);
    if (!this.predictionsByMatch.has(match.id)) this.predictionsByMatch.set(match.id, []);
    if (!this.chatByMatch.has(match.id)) this.chatByMatch.set(match.id, []);
    if (!this.summariesByMatch.has(match.id)) this.summariesByMatch.set(match.id, []);
    return { ...saved };
  }

  async listMatches(): Promise<MatchSummary[]> {
    return Array.from(this.matches.values()).map((m) => ({ ...m }));
  }

  async getMatch(matchId: string): Promise<MatchSummary | null> {
    const m = this.matches.get(matchId);
    return m ? { ...m } : null;
  }

  async updateMatchState(
    matchId: string,
    patch: Partial<Pick<MatchSummary, 'status' | 'currentInnings' | 'target' | 'cycle' | 'autoSimulate'>>
  ): Promise<MatchSummary | null> {
    const m = this.matches.get(matchId);
    if (!m) return null;
    if (patch.status !== undefined) m.status = patch.status;
    if (patch.currentInnings !== undefined) m.currentInnings = patch.currentInnings;
    if (patch.target !== undefined) m.target = patch.target;
    if (patch.cycle !== undefined) m.cycle = patch.cycle;
    if (patch.autoSimulate !== undefined) m.autoSimulate = patch.autoSimulate;
    m.updatedAt = new Date().toISOString();
    return { ...m };
  }

  async appendBall(input: NewBallInput): Promise<BallEvent> {
    const match = this.matches.get(input.matchId);
    if (!match) {
      throw new Error(`Match not found: ${input.matchId}`);
    }
    const seq = match.lastSeq + 1;
    match.lastSeq = seq;
    match.updatedAt = input.timestamp;

    const ball: BallEvent = {
      ...input,
      seq,
      commentary: null,
      commentarySource: null,
    };

    const list = this.ballsByMatch.get(input.matchId) ?? [];
    list.push(ball);
    this.ballsByMatch.set(input.matchId, list);
    return { ...ball };
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallEvent[]> {
    const list = this.ballsByMatch.get(matchId) ?? [];
    return list
      .filter((b) => b.seq > sinceSeq)
      .sort((a, b) => a.seq - b.seq)
      .map((b) => ({ ...b }));
  }

  async getCycleBalls(matchId: string, cycle: number): Promise<BallEvent[]> {
    const list = this.ballsByMatch.get(matchId) ?? [];
    return list
      .filter((b) => b.cycle === cycle)
      .sort((a, b) => a.seq - b.seq)
      .map((b) => ({ ...b }));
  }

  async updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'llm' | 'fallback'
  ): Promise<BallEvent | null> {
    const list = this.ballsByMatch.get(matchId) ?? [];
    const found = list.find((b) => b.seq === seq);
    if (!found) return null;
    found.commentary = commentary;
    found.commentarySource = source;
    return { ...found };
  }

  async createPrediction(input: {
    id: string;
    matchId: string;
    userId: string;
    userName: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord> {
    const list = this.predictionsByMatch.get(input.matchId) ?? [];
    const dup = list.find(
      (p) =>
        p.userId === input.userId &&
        p.cycle === input.cycle &&
        p.innings === input.innings &&
        p.over === input.over
    );
    if (dup) {
      throw new DuplicateError('You have already submitted a prediction for this over.');
    }
    const record: PredictionRecord = {
      ...input,
      actualRuns: null,
      actualBucket: null,
      points: null,
      scored: false,
      createdAt: new Date().toISOString(),
    };
    list.push(record);
    this.predictionsByMatch.set(input.matchId, list);
    return { ...record };
  }

  async getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
    const list = this.predictionsByMatch.get(matchId) ?? [];
    return list
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => ({ ...p }));
  }

  async getPredictionsForOver(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number
  ): Promise<PredictionRecord[]> {
    const list = this.predictionsByMatch.get(matchId) ?? [];
    return list
      .filter((p) => p.cycle === cycle && p.innings === innings && p.over === over)
      .map((p) => ({ ...p }));
  }

  async scoreOverPredictions(params: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
    actualRuns: number;
    actualBucket: PredictionBucket;
    scoreFn: (predicted: PredictionBucket, actualRuns: number) => number;
  }): Promise<number> {
    const list = this.predictionsByMatch.get(params.matchId) ?? [];
    let count = 0;
    for (const p of list) {
      if (
        p.cycle === params.cycle &&
        p.innings === params.innings &&
        p.over === params.over &&
        !p.scored
      ) {
        p.actualRuns = params.actualRuns;
        p.actualBucket = params.actualBucket;
        p.points = params.scoreFn(p.bucket, params.actualRuns);
        p.scored = true;
        count += 1;
      }
    }
    return count;
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const list = this.predictionsByMatch.get(matchId) ?? [];
    return buildLeaderboardFromPredictions(list);
  }

  async addChatMessage(msg: ChatMessage): Promise<ChatMessage> {
    const list = this.chatByMatch.get(msg.matchId) ?? [];
    list.push({ ...msg });
    // Keep memory bounded while keeping recent history rich
    if (list.length > 500) {
      list.splice(0, list.length - 500);
    }
    this.chatByMatch.set(msg.matchId, list);
    return { ...msg };
  }

  async getChatMessages(matchId: string, limit = 60): Promise<ChatMessage[]> {
    const list = this.chatByMatch.get(matchId) ?? [];
    return list.slice(-limit).map((m) => ({ ...m }));
  }

  async saveInningsSummary(summary: InningsSummary): Promise<InningsSummary> {
    const list = this.summariesByMatch.get(summary.matchId) ?? [];
    const idx = list.findIndex(
      (s) => s.cycle === summary.cycle && s.innings === summary.innings
    );
    if (idx >= 0) {
      list[idx] = { ...summary };
    } else {
      list.push({ ...summary });
    }
    this.summariesByMatch.set(summary.matchId, list);
    return { ...summary };
  }

  async getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummary[]> {
    const list = this.summariesByMatch.get(matchId) ?? [];
    return list
      .filter((s) => (cycle === undefined ? true : s.cycle === cycle))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((s) => ({ ...s }));
  }

  async savePushSubscription(sub: PushSubscriptionRecord): Promise<void> {
    this.pushSubs.set(sub.endpoint, { ...sub });
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    this.pushSubs.delete(endpoint);
  }

  async listPushSubscriptions(matchId?: string): Promise<PushSubscriptionRecord[]> {
    return Array.from(this.pushSubs.values())
      .filter((s) => !matchId || !s.matchId || s.matchId === matchId)
      .map((s) => ({ ...s }));
  }
}
