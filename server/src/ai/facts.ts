import type {
  BallEvent,
  BatterStats,
  BowlerStats,
  MatchSummary,
  ScoreboardSnapshot,
} from '@krikbuzz/shared';
import { computeScoreboard } from '@krikbuzz/shared';

export interface GroundedMatchFacts {
  matchId: string;
  title: string;
  venue: string;
  status: string;
  currentInnings: 1 | 2;
  totalOvers: number;
  scoreboard: ScoreboardSnapshot;
  totalBallsRecorded: number;
  totalFours: number;
  totalSixes: number;
  allBatters: BatterStats[];
  allBowlers: BowlerStats[];
  topScorer: BatterStats | null;
  topWicketTaker: BowlerStats | null;
  mostSixes: BatterStats | null;
  mostFours: BatterStats | null;
  overRuns: Array<{ innings: 1 | 2; over: number; runs: number; wickets: number }>;
  lastBall: BallEvent | null;
  allowedNumbers: Set<string>;
}

function addNumber(set: Set<string>, value: number | string | null | undefined): void {
  if (value === null || value === undefined) return;
  const s = String(value);
  set.add(s);
  const n = Number(value);
  if (Number.isFinite(n)) {
    set.add(String(Math.round(n)));
    set.add(n.toFixed(1));
    set.add(n.toFixed(2));
    // Also strip trailing zeros (e.g., 150.0 -> 150)
    set.add(String(Number(n.toFixed(2))));
  }
}

export function buildGroundedMatchFacts(match: MatchSummary, balls: BallEvent[]): GroundedMatchFacts {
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

  const allBatters: BatterStats[] = [
    ...scoreboard.innings1.batters,
    ...(scoreboard.innings2?.batters ?? []),
  ];
  const allBowlers: BowlerStats[] = [
    ...scoreboard.innings1.bowlers,
    ...(scoreboard.innings2?.bowlers ?? []),
  ];

  const sortedByRuns = [...allBatters].sort((a, b) => {
    if (b.runs !== a.runs) return b.runs - a.runs;
    return a.balls - b.balls;
  });
  const topScorer = sortedByRuns.length > 0 && sortedByRuns[0].runs > 0 ? sortedByRuns[0] : sortedByRuns[0] ?? null;

  const sortedByWickets = [...allBowlers].sort((a, b) => {
    if (b.wickets !== a.wickets) return b.wickets - a.wickets;
    return a.runs - b.runs;
  });
  const topWicketTaker =
    sortedByWickets.length > 0 && sortedByWickets[0].wickets > 0 ? sortedByWickets[0] : null;

  const mostSixes = [...allBatters].sort((a, b) => b.sixes - a.sixes)[0] ?? null;
  const mostFours = [...allBatters].sort((a, b) => b.fours - a.fours)[0] ?? null;

  const overMap = new Map<string, { innings: 1 | 2; over: number; runs: number; wickets: number }>();
  let totalFours = 0;
  let totalSixes = 0;
  for (const ball of balls) {
    if (ball.runsBat === 4) totalFours += 1;
    if (ball.runsBat === 6) totalSixes += 1;
    const key = `${ball.innings}:${ball.over}`;
    const entry = overMap.get(key) ?? { innings: ball.innings, over: ball.over, runs: 0, wickets: 0 };
    entry.runs += ball.totalRuns;
    if (ball.isWicket) entry.wickets += 1;
    overMap.set(key, entry);
  }
  const overRuns = Array.from(overMap.values()).sort((a, b) =>
    a.innings !== b.innings ? a.innings - b.innings : a.over - b.over
  );

  // Collect every valid number present in our facts so post-generation verification rejects invented numbers
  const allowedNumbers = new Set<string>(['0', '1', '2', '3', '4', '6', '10', '20']);
  addNumber(allowedNumbers, match.totalOvers);
  addNumber(allowedNumbers, match.currentInnings);
  addNumber(allowedNumbers, scoreboard.target);
  addNumber(allowedNumbers, scoreboard.requiredRuns);
  addNumber(allowedNumbers, scoreboard.requiredBalls);
  addNumber(allowedNumbers, scoreboard.requiredRunRate);
  addNumber(allowedNumbers, balls.length);
  addNumber(allowedNumbers, totalFours);
  addNumber(allowedNumbers, totalSixes);

  const addInningsNumbers = (inn: ScoreboardSnapshot['innings1']) => {
    addNumber(allowedNumbers, inn.runs);
    addNumber(allowedNumbers, inn.wickets);
    addNumber(allowedNumbers, inn.legalBalls);
    addNumber(allowedNumbers, inn.overs);
    addNumber(allowedNumbers, inn.runRate);
    addNumber(allowedNumbers, inn.currentOverNumber);
    addNumber(allowedNumbers, inn.currentOverRuns);
    addNumber(allowedNumbers, inn.partnershipRuns);
    addNumber(allowedNumbers, inn.partnershipBalls);
    addNumber(allowedNumbers, inn.extras.total);
    addNumber(allowedNumbers, inn.extras.wides);
    addNumber(allowedNumbers, inn.extras.noBalls);
    addNumber(allowedNumbers, inn.extras.byes);
    addNumber(allowedNumbers, inn.extras.legByes);
    for (const [k, v] of Object.entries(inn.completedOvers)) {
      addNumber(allowedNumbers, k);
      addNumber(allowedNumbers, v);
    }
    for (const fow of inn.fallOfWickets) {
      addNumber(allowedNumbers, fow.wicketNumber);
      addNumber(allowedNumbers, fow.runs);
      addNumber(allowedNumbers, fow.overs);
    }
  };
  addInningsNumbers(scoreboard.innings1);
  if (scoreboard.innings2) addInningsNumbers(scoreboard.innings2);

  for (const b of allBatters) {
    addNumber(allowedNumbers, b.runs);
    addNumber(allowedNumbers, b.balls);
    addNumber(allowedNumbers, b.fours);
    addNumber(allowedNumbers, b.sixes);
    addNumber(allowedNumbers, b.strikeRate);
  }
  for (const bw of allBowlers) {
    addNumber(allowedNumbers, bw.legalBalls);
    addNumber(allowedNumbers, bw.overs);
    addNumber(allowedNumbers, bw.maidens);
    addNumber(allowedNumbers, bw.runs);
    addNumber(allowedNumbers, bw.wickets);
    addNumber(allowedNumbers, bw.economy);
    addNumber(allowedNumbers, bw.wides);
    addNumber(allowedNumbers, bw.noBalls);
  }
  for (const ov of overRuns) {
    addNumber(allowedNumbers, ov.over);
    addNumber(allowedNumbers, ov.runs);
    addNumber(allowedNumbers, ov.wickets);
    // 0-indexed over label used in cricket notation
    addNumber(allowedNumbers, ov.over - 1);
  }

  return {
    matchId: match.id,
    title: match.title,
    venue: match.venue,
    status: match.status,
    currentInnings: match.currentInnings,
    totalOvers: match.totalOvers,
    scoreboard,
    totalBallsRecorded: balls.length,
    totalFours,
    totalSixes,
    allBatters,
    allBowlers,
    topScorer,
    topWicketTaker,
    mostSixes,
    mostFours,
    overRuns,
    lastBall: balls.length > 0 ? balls[balls.length - 1] : null,
    allowedNumbers,
  };
}

/**
 * Post-generation numeric guardrail:
 * Extracts every standalone number from LLM text and rejects the text if ANY number
 * does not appear in the verified `allowedNumbers` set derived from stored match data.
 */
export function verifyNoInventedNumbers(text: string, allowedNumbers: Set<string>): boolean {
  const matches = text.match(/\b\d+(?:\.\d+)?\b/g);
  if (!matches) return true;
  for (const token of matches) {
    if (allowedNumbers.has(token)) continue;
    const normalized = String(Number(token));
    if (allowedNumbers.has(normalized)) continue;
    return false;
  }
  return true;
}

export function formatFactsForPrompt(facts: GroundedMatchFacts): string {
  const inn1 = facts.scoreboard.innings1;
  const inn2 = facts.scoreboard.innings2;
  const compact = {
    match: facts.title,
    venue: facts.venue,
    status: facts.status,
    totalOvers: facts.totalOvers,
    target: facts.scoreboard.target,
    requiredRuns: facts.scoreboard.requiredRuns,
    requiredBalls: facts.scoreboard.requiredBalls,
    requiredRunRate: facts.scoreboard.requiredRunRate,
    result: facts.scoreboard.resultText,
    innings1: {
      team: inn1.battingTeam,
      score: `${inn1.runs}/${inn1.wickets}`,
      overs: inn1.overs,
      runRate: inn1.runRate,
      extras: inn1.extras,
      batters: inn1.batters.map((b) => ({
        name: b.name,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        sr: b.strikeRate,
        out: b.out,
        dismissal: b.dismissal,
      })),
      bowlers: inn1.bowlers.map((bw) => ({
        name: bw.name,
        overs: bw.overs,
        runs: bw.runs,
        wickets: bw.wickets,
        econ: bw.economy,
      })),
      fallOfWickets: inn1.fallOfWickets,
    },
    innings2: inn2
      ? {
          team: inn2.battingTeam,
          score: `${inn2.runs}/${inn2.wickets}`,
          overs: inn2.overs,
          runRate: inn2.runRate,
          extras: inn2.extras,
          batters: inn2.batters.map((b) => ({
            name: b.name,
            runs: b.runs,
            balls: b.balls,
            fours: b.fours,
            sixes: b.sixes,
            sr: b.strikeRate,
            out: b.out,
            dismissal: b.dismissal,
          })),
          bowlers: inn2.bowlers.map((bw) => ({
            name: bw.name,
            overs: bw.overs,
            runs: bw.runs,
            wickets: bw.wickets,
            econ: bw.economy,
          })),
          fallOfWickets: inn2.fallOfWickets,
        }
      : null,
    currentPartnership: {
      runs: facts.scoreboard.active.partnershipRuns,
      balls: facts.scoreboard.active.partnershipBalls,
    },
    currentStriker: facts.scoreboard.active.currentStriker,
    currentNonStriker: facts.scoreboard.active.currentNonStriker,
    currentBowler: facts.scoreboard.active.currentBowler,
    topScorer: facts.topScorer
      ? { name: facts.topScorer.name, team: facts.topScorer.team, runs: facts.topScorer.runs, balls: facts.topScorer.balls }
      : null,
    topWicketTaker: facts.topWicketTaker
      ? {
          name: facts.topWicketTaker.name,
          team: facts.topWicketTaker.team,
          wickets: facts.topWicketTaker.wickets,
          runs: facts.topWicketTaker.runs,
        }
      : null,
    totalFours: facts.totalFours,
    totalSixes: facts.totalSixes,
    overSummary: facts.overRuns,
  };
  return JSON.stringify(compact);
}
