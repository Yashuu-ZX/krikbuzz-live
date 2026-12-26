import { describe, expect, it } from 'vitest';
import {
  calcRunRate,
  computeScoreboard,
  formatOvers,
  getRunsBucket,
  scorePrediction,
  type BallEvent,
} from '@krikbuzz/shared';

function makeBall(partial: Partial<BallEvent> & { seq: number }): BallEvent {
  return {
    id: `b-${partial.seq}`,
    matchId: 'demo',
    seq: partial.seq,
    cycle: 1,
    innings: partial.innings ?? 1,
    over: partial.over ?? 1,
    ballInOver: partial.ballInOver ?? 1,
    battingTeam: partial.battingTeam ?? 'IND',
    bowlingTeam: partial.bowlingTeam ?? 'AUS',
    batter: partial.batter ?? 'Rohit Sharma',
    nonStriker: partial.nonStriker ?? 'Yashasvi Jaiswal',
    bowler: partial.bowler ?? 'Mitchell Starc',
    runsBat: partial.runsBat ?? 0,
    extras: partial.extras ?? 0,
    extraType: partial.extraType ?? null,
    totalRuns: partial.totalRuns ?? (partial.runsBat ?? 0) + (partial.extras ?? 0),
    isLegal: partial.isLegal ?? true,
    isWicket: partial.isWicket ?? false,
    wicketType: partial.wicketType ?? null,
    playerOut: partial.playerOut ?? null,
    commentary: null,
    commentarySource: null,
    timestamp: new Date().toISOString(),
  };
}

describe('cricket scoring helpers', () => {
  it('formats overs using legal balls only', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(14)).toBe('2.2');
  });

  it('computes run rate accurately', () => {
    expect(calcRunRate(0, 0)).toBe(0);
    expect(calcRunRate(12, 6)).toBe(12);
    expect(calcRunRate(15, 9)).toBe(10);
  });

  it('excludes wides and no-balls from legal ball count & overs', () => {
    const balls: BallEvent[] = [
      makeBall({ seq: 1, over: 1, ballInOver: 1, runsBat: 4 }),
      makeBall({ seq: 2, over: 1, ballInOver: 1, extras: 1, extraType: 'wide', isLegal: false }),
      makeBall({ seq: 3, over: 1, ballInOver: 1, runsBat: 6, extras: 1, extraType: 'no_ball', isLegal: false }),
      makeBall({ seq: 4, over: 1, ballInOver: 2, isWicket: true, wicketType: 'bowled', playerOut: 'Rohit Sharma' }),
    ];

    const sb = computeScoreboard({
      matchId: 'demo',
      teamACode: 'IND',
      teamBCode: 'AUS',
      totalOvers: 20,
      status: 'live',
      currentInnings: 1,
      cycle: 1,
      balls,
    });

    expect(sb.active.runs).toBe(12); // 4 + 1(WD) + 7(NB+6) + 0(W)
    expect(sb.active.wickets).toBe(1);
    expect(sb.active.legalBalls).toBe(2); // only seq 1 and seq 4 are legal!
    expect(sb.active.overs).toBe('0.2');
    expect(sb.active.runRate).toBe(36); // 12 runs in 2 legal balls = 36.00 RPO
    expect(sb.active.extras.wides).toBe(1);
    expect(sb.active.extras.noBalls).toBe(1);
    expect(sb.active.thisOver).toEqual(['4', 'WD', '6+NB', 'W']);
  });

  it('marks over complete only after 6 legal balls', () => {
    const balls: BallEvent[] = [
      makeBall({ seq: 1, over: 1, ballInOver: 1, runsBat: 1 }),
      makeBall({ seq: 2, over: 1, ballInOver: 1, extras: 1, extraType: 'wide', isLegal: false }),
      makeBall({ seq: 3, over: 1, ballInOver: 2, runsBat: 2 }),
      makeBall({ seq: 4, over: 1, ballInOver: 3, runsBat: 0 }),
      makeBall({ seq: 5, over: 1, ballInOver: 4, runsBat: 4 }),
      makeBall({ seq: 6, over: 1, ballInOver: 5, runsBat: 1 }),
      makeBall({ seq: 7, over: 1, ballInOver: 6, runsBat: 2 }),
    ];

    const sb = computeScoreboard({
      matchId: 'demo',
      teamACode: 'IND',
      teamBCode: 'AUS',
      totalOvers: 20,
      status: 'live',
      currentInnings: 1,
      cycle: 1,
      balls,
    });

    expect(sb.active.legalBalls).toBe(6);
    expect(sb.active.overs).toBe('1.0');
    expect(sb.active.completedOvers[1]).toBe(11);
    expect(sb.active.currentOverNumber).toBe(2);
    expect(sb.active.currentOverStarted).toBe(false);
  });

  it('tracks chase target, required runs, and winner text', () => {
    const balls: BallEvent[] = [
      makeBall({ seq: 1, innings: 1, over: 1, ballInOver: 1, runsBat: 6 }),
      makeBall({ seq: 2, innings: 2, over: 1, ballInOver: 1, battingTeam: 'AUS', bowlingTeam: 'IND', runsBat: 4 }),
    ];

    const sb = computeScoreboard({
      matchId: 'demo',
      teamACode: 'IND',
      teamBCode: 'AUS',
      totalOvers: 2,
      status: 'live',
      currentInnings: 2,
      cycle: 1,
      balls,
      target: 7,
    });

    expect(sb.target).toBe(7);
    expect(sb.requiredRuns).toBe(3);
    expect(sb.requiredBalls).toBe(11);
  });
});

describe('prediction buckets & scoring', () => {
  it('maps runs into the exact required buckets', () => {
    expect(getRunsBucket(0)).toBe('0-5');
    expect(getRunsBucket(5)).toBe('0-5');
    expect(getRunsBucket(6)).toBe('6-10');
    expect(getRunsBucket(10)).toBe('6-10');
    expect(getRunsBucket(11)).toBe('11+');
    expect(getRunsBucket(24)).toBe('11+');
  });

  it('awards 10 for exact, 3 for adjacent, 0 for opposite', () => {
    expect(scorePrediction('0-5', 4)).toEqual({ actualBucket: '0-5', points: 10 });
    expect(scorePrediction('0-5', 8)).toEqual({ actualBucket: '6-10', points: 3 });
    expect(scorePrediction('0-5', 14)).toEqual({ actualBucket: '11+', points: 0 });
    expect(scorePrediction('6-10', 2)).toEqual({ actualBucket: '0-5', points: 3 });
    expect(scorePrediction('6-10', 9)).toEqual({ actualBucket: '6-10', points: 10 });
    expect(scorePrediction('6-10', 12)).toEqual({ actualBucket: '11+', points: 3 });
    expect(scorePrediction('11+', 15)).toEqual({ actualBucket: '11+', points: 10 });
    expect(scorePrediction('11+', 7)).toEqual({ actualBucket: '6-10', points: 3 });
    expect(scorePrediction('11+', 3)).toEqual({ actualBucket: '0-5', points: 0 });
  });
});
