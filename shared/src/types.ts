export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt?: string;
}

export interface MatchTeam {
  code: string;
  name: string;
  color: string;
  accent: string;
}

export type MatchStatus = 'live' | 'innings_break' | 'completed';

export interface MatchSummary {
  id: string;
  title: string;
  venue: string;
  series: string;
  format: 'T20';
  totalOvers: number;
  status: MatchStatus;
  teamA: MatchTeam;
  teamB: MatchTeam;
  currentInnings: 1 | 2;
  target: number | null;
  lastSeq: number;
  cycle: number;
  autoSimulate: boolean;
  updatedAt: string;
  scoreboard?: ScoreboardSnapshot;
}

export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped' | null;

export interface BallEvent {
  id: string;
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  /** 1-indexed over number (e.g., 1 for 0.1..0.6, 2 for 1.1..1.6) */
  over: number;
  /** 1-indexed legal ball number inside the over (0 if extra before first legal ball or unchanged) */
  ballInOver: number;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  playerOut: string | null;
  commentary: string | null;
  commentarySource: 'llm' | 'fallback' | null;
  timestamp: string;
}

export interface BatterStats {
  name: string;
  team: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
  onStrike: boolean;
}

export interface BowlerStats {
  name: string;
  team: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface InningsScoreboard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  thisOver: string[];
  currentOverNumber: number; // 1-indexed active over
  currentOverStarted: boolean;
  currentOverRuns: number;
  completedOvers: Record<number, number>; // overNumber (1-indexed) -> total runs in that over
  currentStriker: string | null;
  currentNonStriker: string | null;
  currentBowler: string | null;
  partnershipRuns: number;
  partnershipBalls: number;
  lastWicket: {
    playerOut: string;
    wicketType: WicketType;
    scoreAtFall: string;
    over: string;
  } | null;
  fallOfWickets: Array<{
    wicketNumber: number;
    playerOut: string;
    runs: number;
    overs: string;
  }>;
  batters: BatterStats[];
  bowlers: BowlerStats[];
}

export interface ScoreboardSnapshot {
  matchId: string;
  status: MatchStatus;
  currentInnings: 1 | 2;
  totalOvers: number;
  lastSeq: number;
  cycle: number;
  target: number | null;
  requiredRuns: number | null;
  requiredBalls: number | null;
  requiredRunRate: number | null;
  resultText: string | null;
  innings1: InningsScoreboard;
  innings2: InningsScoreboard | null;
  active: InningsScoreboard;
  updatedAt: string;
}

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export interface PredictionRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  cycle: number;
  innings: 1 | 2;
  over: number; // 1-indexed over predicted
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  scored: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  totalPoints: number;
  exactHits: number;
  adjacentHits: number;
  totalPredictions: number;
  accuracy: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  role: UserRole;
  text: string;
  createdAt: string;
}

export interface InningsSummary {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  scoreLine: string;
  summary: string;
  highlights: [string, string, string] | string[];
  source: 'llm' | 'fallback';
  createdAt: string;
}

export interface AskResponse {
  answer: string;
  grounded: boolean;
  refused: boolean;
  source: 'llm' | 'deterministic';
  factsUsed?: string[];
}

// WebSocket message union
export type ServerWsMessage =
  | {
      type: 'snapshot';
      matchId: string;
      lastSeq: number;
      status: MatchStatus;
      scoreboard: ScoreboardSnapshot;
      replayFromSeq: number;
    }
  | {
      type: 'ball';
      matchId: string;
      seq: number;
      ball: BallEvent;
      scoreboard: ScoreboardSnapshot;
      replayed?: boolean;
    }
  | {
      type: 'replay_complete';
      matchId: string;
      replayedCount: number;
      lastSeq: number;
    }
  | {
      type: 'commentary';
      matchId: string;
      seq: number;
      commentary: string;
      source: 'llm' | 'fallback';
    }
  | {
      type: 'chat';
      matchId: string;
      message: ChatMessage;
    }
  | {
      type: 'leaderboard';
      matchId: string;
      entries: LeaderboardEntry[];
      scoredOver?: { innings: 1 | 2; over: number; actualRuns: number; actualBucket: PredictionBucket };
    }
  | {
      type: 'innings_summary';
      matchId: string;
      summary: InningsSummary;
    }
  | {
      type: 'match_status';
      matchId: string;
      status: MatchStatus;
      cycle: number;
      autoSimulate: boolean;
      message?: string;
    }
  | {
      type: 'pong';
      ts: number;
    }
  | {
      type: 'error';
      message: string;
    };
