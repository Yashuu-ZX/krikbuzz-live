import type {
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchStatus,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
  UserRole,
} from '@krikbuzz/shared';

export interface StoredUser extends PublicUser {
  passwordHash: string;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
  matchId: string | null;
  userId: string | null;
}

export interface NewBallInput {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: BallEvent['extraType'];
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: BallEvent['wicketType'];
  playerOut: string | null;
  timestamp: string;
}

export interface Store {
  readonly kind: 'postgres' | 'memory';
  init(): Promise<void>;
  close(): Promise<void>;

  // Users
  createUser(input: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    role: UserRole;
  }): Promise<StoredUser>;
  getUserByEmail(email: string): Promise<StoredUser | null>;
  getUserById(id: string): Promise<StoredUser | null>;

  // Matches
  upsertMatch(match: MatchSummary): Promise<MatchSummary>;
  listMatches(): Promise<MatchSummary[]>;
  getMatch(matchId: string): Promise<MatchSummary | null>;
  updateMatchState(
    matchId: string,
    patch: Partial<Pick<MatchSummary, 'status' | 'currentInnings' | 'target' | 'cycle' | 'autoSimulate'>>
  ): Promise<MatchSummary | null>;

  // Balls (strictly increasing seq per match)
  appendBall(input: NewBallInput): Promise<BallEvent>;
  getBallsSince(matchId: string, sinceSeq: number): Promise<BallEvent[]>;
  getCycleBalls(matchId: string, cycle: number): Promise<BallEvent[]>;
  updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'llm' | 'fallback'
  ): Promise<BallEvent | null>;

  // Predictions & leaderboard
  createPrediction(input: {
    id: string;
    matchId: string;
    userId: string;
    userName: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord>;
  getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]>;
  getPredictionsForOver(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number
  ): Promise<PredictionRecord[]>;
  scoreOverPredictions(params: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
    actualRuns: number;
    actualBucket: PredictionBucket;
    scoreFn: (predicted: PredictionBucket, actualRuns: number) => number;
  }): Promise<number>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntry[]>;

  // Chat
  addChatMessage(msg: ChatMessage): Promise<ChatMessage>;
  getChatMessages(matchId: string, limit?: number): Promise<ChatMessage[]>;

  // Innings summaries (G2)
  saveInningsSummary(summary: InningsSummary): Promise<InningsSummary>;
  getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummary[]>;

  // Push subscriptions (Bonus)
  savePushSubscription(sub: PushSubscriptionRecord): Promise<void>;
  deletePushSubscription(endpoint: string): Promise<void>;
  listPushSubscriptions(matchId?: string): Promise<PushSubscriptionRecord[]>;
}

export function buildLeaderboardFromPredictions(predictions: PredictionRecord[]): LeaderboardEntry[] {
  const byUser = new Map<
    string,
    {
      userId: string;
      userName: string;
      totalPoints: number;
      exactHits: number;
      adjacentHits: number;
      totalPredictions: number;
    }
  >();

  for (const p of predictions) {
    if (!p.scored) continue;
    const entry = byUser.get(p.userId) ?? {
      userId: p.userId,
      userName: p.userName,
      totalPoints: 0,
      exactHits: 0,
      adjacentHits: 0,
      totalPredictions: 0,
    };
    entry.userName = p.userName;
    entry.totalPredictions += 1;
    entry.totalPoints += p.points ?? 0;
    if (p.points === 10) entry.exactHits += 1;
    else if (p.points === 3) entry.adjacentHits += 1;
    byUser.set(p.userId, entry);
  }

  const sorted = Array.from(byUser.values()).sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.exactHits !== a.exactHits) return b.exactHits - a.exactHits;
    return a.userName.localeCompare(b.userName);
  });

  return sorted.map((e, idx) => ({
    rank: idx + 1,
    userId: e.userId,
    userName: e.userName,
    totalPoints: e.totalPoints,
    exactHits: e.exactHits,
    adjacentHits: e.adjacentHits,
    totalPredictions: e.totalPredictions,
    accuracy:
      e.totalPredictions > 0
        ? Math.round(((e.exactHits + e.adjacentHits * 0.5) / e.totalPredictions) * 100)
        : 0,
  }));
}

export type { MatchStatus };
