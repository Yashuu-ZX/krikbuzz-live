import type {
  BallEvent,
  BatterStats,
  BowlerStats,
  InningsScoreboard,
  MatchStatus,
  PredictionBucket,
  ScoreboardSnapshot,
} from './types.js';
import { PREDICTION_BUCKETS } from './types.js';

/** Convert legal balls count to cricket overs string, e.g. 14 -> "2.2". */
export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  const completed = Math.floor(safe / 6);
  const rem = safe % 6;
  return `${completed}.${rem}`;
}

/** Calculate run rate rounded to 2 decimal places (legal balls only). */
export function calcRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

/** Format a single delivery for the compact "this over" pill strip. */
export function formatBallLabel(ball: Pick<BallEvent, 'runsBat' | 'extras' | 'extraType' | 'isWicket'>): string {
  if (ball.isWicket) {
    if (ball.extraType === 'no_ball') return 'W+NB';
    return 'W';
  }
  if (ball.extraType === 'wide') {
    return ball.extras > 1 ? `${ball.extras}WD` : 'WD';
  }
  if (ball.extraType === 'no_ball') {
    return ball.runsBat > 0 ? `${ball.runsBat}+NB` : 'NB';
  }
  if (ball.extraType === 'bye') return `${ball.extras}B`;
  if (ball.extraType === 'leg_bye') return `${ball.extras}LB`;
  return String(ball.runsBat);
}

export function isValidBucket(value: unknown): value is PredictionBucket {
  return typeof value === 'string' && (PREDICTION_BUCKETS as readonly string[]).includes(value);
}

/** Map total runs scored in an over to its prediction bucket. */
export function getRunsBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Score a prediction against the actual over runs:
 * - Exact bucket match: 10 points
 * - Adjacent bucket match: 3 points (0-5 <-> 6-10, 6-10 <-> 11+)
 * - Opposite ends (0-5 <-> 11+): 0 points
 */
export function scorePrediction(predicted: PredictionBucket, actualRuns: number): {
  actualBucket: PredictionBucket;
  points: number;
} {
  const actualBucket = getRunsBucket(actualRuns);
  const pIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const aIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const diff = Math.abs(pIdx - aIdx);
  const points = diff === 0 ? 10 : diff === 1 ? 3 : 0;
  return { actualBucket, points };
}

function createEmptyInnings(
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string
): InningsScoreboard {
  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    extras: {
      total: 0,
      wides: 0,
      noBalls: 0,
      byes: 0,
      legByes: 0,
    },
    thisOver: [],
    currentOverNumber: 1,
    currentOverStarted: false,
    currentOverRuns: 0,
    completedOvers: {},
    currentStriker: null,
    currentNonStriker: null,
    currentBowler: null,
    partnershipRuns: 0,
    partnershipBalls: 0,
    lastWicket: null,
    fallOfWickets: [],
    batters: [],
    bowlers: [],
  };
}

function computeInnings(
  balls: BallEvent[],
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
  totalOvers: number
): InningsScoreboard {
  const result = createEmptyInnings(innings, battingTeam, bowlingTeam);
  if (balls.length === 0) return result;

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const overRunsMap = new Map<number, number>();
  const overLegalCountMap = new Map<number, number>();
  const overBallsMap = new Map<number, string[]>();
  const overBowlerMap = new Map<number, { bowler: string; runs: number; legalBalls: number }>();

  const ensureBatter = (name: string): BatterStats => {
    let b = batterMap.get(name);
    if (!b) {
      b = {
        name,
        team: battingTeam,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: null,
        onStrike: false,
      };
      batterMap.set(name, b);
    }
    return b;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let b = bowlerMap.get(name);
    if (!b) {
      b = {
        name,
        team: bowlingTeam,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runs: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      };
      bowlerMap.set(name, b);
    }
    return b;
  };

  let lastStriker: string | null = null;
  let lastNonStriker: string | null = null;
  let lastBowler: string | null = null;
  let partnershipRuns = 0;
  let partnershipBalls = 0;

  for (const ball of balls) {
    result.runs += ball.totalRuns;

    const prevOverRuns = overRunsMap.get(ball.over) ?? 0;
    overRunsMap.set(ball.over, prevOverRuns + ball.totalRuns);

    const prevOverBalls = overBallsMap.get(ball.over) ?? [];
    prevOverBalls.push(formatBallLabel(ball));
    overBallsMap.set(ball.over, prevOverBalls);

    // Extras breakdown
    if (ball.extras > 0) {
      result.extras.total += ball.extras;
      if (ball.extraType === 'wide') result.extras.wides += ball.extras;
      else if (ball.extraType === 'no_ball') result.extras.noBalls += ball.extras;
      else if (ball.extraType === 'bye') result.extras.byes += ball.extras;
      else if (ball.extraType === 'leg_bye') result.extras.legByes += ball.extras;
    }

    const batter = ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);
    const bowler = ensureBowler(ball.bowler);

    // Batter runs & balls faced (wides do not count as balls faced by batter)
    batter.runs += ball.runsBat;
    if (ball.extraType !== 'wide') {
      batter.balls += 1;
    }
    if (ball.runsBat === 4) batter.fours += 1;
    if (ball.runsBat === 6) batter.sixes += 1;

    // Bowler stats (byes/leg byes are not conceded by bowler)
    const bowlerRunsThisBall =
      ball.extraType === 'bye' || ball.extraType === 'leg_bye' ? 0 : ball.totalRuns;
    bowler.runs += bowlerRunsThisBall;
    if (ball.extraType === 'wide') bowler.wides += 1;
    if (ball.extraType === 'no_ball') bowler.noBalls += 1;

    const overBowler = overBowlerMap.get(ball.over) ?? {
      bowler: ball.bowler,
      runs: 0,
      legalBalls: 0,
    };
    overBowler.bowler = ball.bowler;
    overBowler.runs += bowlerRunsThisBall;

    if (ball.isLegal) {
      result.legalBalls += 1;
      bowler.legalBalls += 1;
      overBowler.legalBalls += 1;
      overLegalCountMap.set(ball.over, (overLegalCountMap.get(ball.over) ?? 0) + 1);
      partnershipBalls += 1;
    }
    overBowlerMap.set(ball.over, overBowler);

    partnershipRuns += ball.totalRuns;

    if (ball.isWicket) {
      result.wickets += 1;
      const outName = ball.playerOut || ball.batter;
      const outBatter = ensureBatter(outName);
      outBatter.out = true;
      outBatter.dismissal =
        ball.wicketType === 'caught'
          ? `c field b ${ball.bowler}`
          : ball.wicketType === 'bowled'
            ? `b ${ball.bowler}`
            : ball.wicketType === 'lbw'
              ? `lbw b ${ball.bowler}`
              : ball.wicketType === 'stumped'
                ? `st wk b ${ball.bowler}`
                : 'run out';
      if (ball.wicketType !== 'run_out') {
        bowler.wickets += 1;
      }
      const overStr = formatOvers(result.legalBalls);
      result.fallOfWickets.push({
        wicketNumber: result.wickets,
        playerOut: outName,
        runs: result.runs,
        overs: overStr,
      });
      result.lastWicket = {
        playerOut: outName,
        wicketType: ball.wicketType,
        scoreAtFall: `${result.runs}/${result.wickets}`,
        over: overStr,
      };
      partnershipRuns = 0;
      partnershipBalls = 0;
    }

    lastStriker = ball.batter;
    lastNonStriker = ball.nonStriker;
    lastBowler = ball.bowler;
  }

  // Finalize overs & rates
  result.overs = formatOvers(result.legalBalls);
  result.runRate = calcRunRate(result.runs, result.legalBalls);
  result.partnershipRuns = partnershipRuns;
  result.partnershipBalls = partnershipBalls;

  // Completed overs & maidens
  for (const [overNum, legalCount] of overLegalCountMap.entries()) {
    if (legalCount >= 6) {
      result.completedOvers[overNum] = overRunsMap.get(overNum) ?? 0;
      const ob = overBowlerMap.get(overNum);
      if (ob && ob.runs === 0 && ob.legalBalls >= 6) {
        const b = bowlerMap.get(ob.bowler);
        if (b) b.maidens += 1;
      }
    }
  }

  const maxOverInBalls = Math.max(...balls.map((b) => b.over));
  const maxOverCompleted = result.completedOvers[maxOverInBalls] !== undefined;

  if (maxOverCompleted && maxOverInBalls < totalOvers && result.wickets < 10) {
    result.currentOverNumber = maxOverInBalls + 1;
    result.currentOverStarted = false;
    result.currentOverRuns = 0;
    result.thisOver = overBallsMap.get(maxOverInBalls) ?? [];
  } else {
    result.currentOverNumber = maxOverInBalls;
    result.currentOverStarted = true;
    result.currentOverRuns = overRunsMap.get(maxOverInBalls) ?? 0;
    result.thisOver = overBallsMap.get(maxOverInBalls) ?? [];
  }

  // Finalize batter & bowler derived stats
  for (const b of batterMap.values()) {
    b.strikeRate = b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0;
    b.onStrike = !b.out && b.name === lastStriker;
  }
  for (const bw of bowlerMap.values()) {
    bw.overs = formatOvers(bw.legalBalls);
    bw.economy = calcRunRate(bw.runs, bw.legalBalls);
  }

  result.batters = Array.from(batterMap.values());
  result.bowlers = Array.from(bowlerMap.values());
  result.currentStriker = lastStriker;
  result.currentNonStriker = lastNonStriker;
  result.currentBowler = lastBowler;

  return result;
}

/**
 * Compute full scoreboard strictly from sequenced balls.
 * Guarantees scoreboard accuracy to the exact ball and works identically offline on the client.
 */
export function computeScoreboard(params: {
  matchId: string;
  teamACode: string;
  teamBCode: string;
  totalOvers: number;
  status: MatchStatus;
  currentInnings: 1 | 2;
  cycle: number;
  balls: BallEvent[];
  target?: number | null;
  updatedAt?: string;
}): ScoreboardSnapshot {
  const {
    matchId,
    teamACode,
    teamBCode,
    totalOvers,
    status,
    currentInnings,
    cycle,
    balls,
    updatedAt,
  } = params;

  const sorted = [...balls].sort((a, b) => a.seq - b.seq);
  const inn1Balls = sorted.filter((b) => b.innings === 1);
  const inn2Balls = sorted.filter((b) => b.innings === 2);

  const innings1 = computeInnings(inn1Balls, 1, teamACode, teamBCode, totalOvers);
  const hasInn2 = currentInnings === 2 || inn2Balls.length > 0;
  const innings2 = hasInn2
    ? computeInnings(inn2Balls, 2, teamBCode, teamACode, totalOvers)
    : null;

  const target =
    params.target ??
    (hasInn2 ? innings1.runs + 1 : null);

  let requiredRuns: number | null = null;
  let requiredBalls: number | null = null;
  let requiredRunRate: number | null = null;
  let resultText: string | null = null;

  if (innings2 && target !== null) {
    const remainingRuns = Math.max(0, target - innings2.runs);
    const remainingBalls = Math.max(0, totalOvers * 6 - innings2.legalBalls);
    requiredRuns = remainingRuns;
    requiredBalls = remainingBalls;
    requiredRunRate =
      remainingRuns === 0
        ? 0
        : remainingBalls > 0
          ? Number(((remainingRuns * 6) / remainingBalls).toFixed(2))
          : null;

    if (innings2.runs >= target) {
      resultText = `${teamBCode} won by ${10 - innings2.wickets} wicket${10 - innings2.wickets === 1 ? '' : 's'}`;
    } else if (status === 'completed' || innings2.wickets >= 10 || innings2.legalBalls >= totalOvers * 6) {
      if (innings2.runs === target - 1) {
        resultText = 'Match tied!';
      } else {
        const margin = target - 1 - innings2.runs;
        resultText = `${teamACode} won by ${margin} run${margin === 1 ? '' : 's'}`;
      }
    }
  }

  const active = currentInnings === 2 && innings2 ? innings2 : innings1;
  const lastSeq = sorted.length > 0 ? sorted[sorted.length - 1].seq : 0;

  return {
    matchId,
    status,
    currentInnings,
    totalOvers,
    lastSeq,
    cycle,
    target,
    requiredRuns,
    requiredBalls,
    requiredRunRate,
    resultText,
    innings1,
    innings2,
    active,
    updatedAt: updatedAt ?? new Date().toISOString(),
  };
}
