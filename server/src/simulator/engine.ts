import crypto from 'node:crypto';
import type {
  BallEvent,
  ExtraType,
  MatchSummary,
  ScoreboardSnapshot,
  WicketType,
} from '@krikbuzz/shared';
import { computeScoreboard, scorePrediction } from '@krikbuzz/shared';
import { generateBallCommentary } from '../ai/commentary.js';
import type { LlmClient } from '../ai/llm.js';
import { generateInningsSummary } from '../ai/summary.js';
import type { Store } from '../db/store.js';
import type { WicketPushService } from '../services/push.js';
import type { MatchWsHub } from '../ws/hub.js';
import { getRosterForCode } from './rosters.js';

export type SimulateOutcome = '0' | '1' | '2' | '3' | '4' | '6' | 'W' | 'WD' | 'NB' | 'B' | 'LB';

interface InningsCursor {
  innings: 1 | 2;
  strikerIdx: number;
  nonStrikerIdx: number;
  nextBatterIdx: number;
  bowlerIdx: number;
  lastBowlerIdx: number;
  overNumber: number; // 1-indexed
  legalInOver: number;
  freeHit: boolean;
}

interface DeliverySpec {
  runsBat: number;
  extras: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
}

const WICKET_TYPES: Exclude<WicketType, null>[] = [
  'caught',
  'caught',
  'bowled',
  'lbw',
  'caught',
  'stumped',
  'run_out',
];

function rollRandomDelivery(freeHit: boolean): DeliverySpec {
  const r = Math.random();
  if (r < 0.04) {
    return { runsBat: 0, extras: 1, extraType: 'wide', isLegal: false, isWicket: false, wicketType: null };
  }
  if (r < 0.065) {
    const batOnNb = Math.random() < 0.35 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return { runsBat: batOnNb, extras: 1, extraType: 'no_ball', isLegal: false, isWicket: false, wicketType: null };
  }
  if (r < 0.08) {
    return { runsBat: 0, extras: 1, extraType: 'leg_bye', isLegal: true, isWicket: false, wicketType: null };
  }
  if (!freeHit && r < 0.145) {
    const wt = WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
    return { runsBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: true, wicketType: wt };
  }
  if (r < 0.42) return { runsBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.72) return { runsBat: 1, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.84) return { runsBat: 2, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.86) return { runsBat: 3, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.945) return { runsBat: 4, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  return { runsBat: 6, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
}

function specFromOutcome(outcome: SimulateOutcome): DeliverySpec {
  switch (outcome) {
    case '0':
      return { runsBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
    case '1':
      return { runsBat: 1, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
    case '2':
      return { runsBat: 2, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
    case '3':
      return { runsBat: 3, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
    case '4':
      return { runsBat: 4, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
    case '6':
      return { runsBat: 6, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
    case 'W':
      return {
        runsBat: 0,
        extras: 0,
        extraType: null,
        isLegal: true,
        isWicket: true,
        wicketType: WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)],
      };
    case 'WD':
      return { runsBat: 0, extras: 1, extraType: 'wide', isLegal: false, isWicket: false, wicketType: null };
    case 'NB':
      return { runsBat: 0, extras: 1, extraType: 'no_ball', isLegal: false, isWicket: false, wicketType: null };
    case 'B':
      return { runsBat: 0, extras: 1, extraType: 'bye', isLegal: true, isWicket: false, wicketType: null };
    case 'LB':
      return { runsBat: 0, extras: 1, extraType: 'leg_bye', isLegal: true, isWicket: false, wicketType: null };
  }
}

export class BallSimulatorEngine {
  private timers = new Map<string, NodeJS.Timeout>();
  private cursors = new Map<string, InningsCursor>();
  private inFlight = new Set<string>();
  private stopped = false;

  constructor(
    private store: Store,
    private hub: MatchWsHub,
    private llm: LlmClient,
    private pushService: WicketPushService,
    private intervalMs: number
  ) {}

  private defaultCursor(innings: 1 | 2): InningsCursor {
    return {
      innings,
      strikerIdx: 0,
      nonStrikerIdx: 1,
      nextBatterIdx: 2,
      bowlerIdx: 0,
      lastBowlerIdx: -1,
      overNumber: 1,
      legalInOver: 0,
      freeHit: false,
    };
  }

  /** Reconstruct cursor from persisted balls after server restart so continuity is seamless. */
  private async getOrRestoreCursor(match: MatchSummary): Promise<InningsCursor> {
    const existing = this.cursors.get(match.id);
    if (existing && existing.innings === match.currentInnings) {
      return existing;
    }

    const cycleBalls = await this.store.getCycleBalls(match.id, match.cycle);
    const innBalls = cycleBalls.filter((b) => b.innings === match.currentInnings);
    if (innBalls.length === 0) {
      const fresh = this.defaultCursor(match.currentInnings);
      this.cursors.set(match.id, fresh);
      return fresh;
    }

    const battingCode = match.currentInnings === 1 ? match.teamA.code : match.teamB.code;
    const bowlingCode = match.currentInnings === 1 ? match.teamB.code : match.teamA.code;
    const battingRoster = getRosterForCode(battingCode).batters;
    const bowlingRoster = getRosterForCode(bowlingCode).bowlers;

    const sb = computeScoreboard({
      matchId: match.id,
      teamACode: match.teamA.code,
      teamBCode: match.teamB.code,
      totalOvers: match.totalOvers,
      status: match.status,
      currentInnings: match.currentInnings,
      cycle: match.cycle,
      balls: cycleBalls,
      target: match.target,
    });
    const inn = sb.active;
    const last = innBalls[innBalls.length - 1];
    const lastStriker = Math.max(0, battingRoster.indexOf(last.batter));
    const lastNonStriker = Math.max(0, battingRoster.indexOf(last.nonStriker));
    const usedBatters = new Set(inn.batters.map((b) => b.name));
    let nextBatterIdx = 2;
    for (let i = 0; i < battingRoster.length; i++) {
      if (!usedBatters.has(battingRoster[i])) {
        nextBatterIdx = i;
        break;
      }
    }
    const lastBowlerIdx = Math.max(0, bowlingRoster.indexOf(last.bowler));
    const legalInOver = inn.legalBalls % 6;
    const overCompleted = inn.legalBalls > 0 && legalInOver === 0 && last.isLegal;

    const cursor: InningsCursor = {
      innings: match.currentInnings,
      strikerIdx: overCompleted ? lastNonStriker : lastStriker,
      nonStrikerIdx: overCompleted ? lastStriker : lastNonStriker,
      nextBatterIdx,
      bowlerIdx: overCompleted ? (lastBowlerIdx + 1) % bowlingRoster.length : lastBowlerIdx,
      lastBowlerIdx,
      overNumber: inn.currentOverNumber,
      legalInOver: overCompleted ? 0 : legalInOver,
      freeHit: last.extraType === 'no_ball',
    };

    if (last.isWicket && nextBatterIdx < battingRoster.length) {
      cursor.strikerIdx = nextBatterIdx;
      cursor.nextBatterIdx += 1;
    }

    this.cursors.set(match.id, cursor);
    return cursor;
  }

  /** Seed a lively initial opening stretch if demo match has zero balls yet. */
  async warmUpMatch(matchId: string, initialBalls = 14): Promise<void> {
    const match = await this.store.getMatch(matchId);
    if (!match || match.lastSeq > 0) return;
    for (let i = 0; i < initialBalls; i++) {
      await this.bowlNext(matchId, { skipCommentary: i < initialBalls - 3, skipPush: true });
    }
  }

  startAuto(matchId: string): void {
    if (this.timers.has(matchId) || this.stopped) return;
    const timer = setInterval(() => {
      if (this.stopped) return;
      void this.tick(matchId);
    }, this.intervalMs);
    timer.unref?.();
    this.timers.set(matchId, timer);
  }

  stopAll(): void {
    this.stopped = true;
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
  }

  private async tick(matchId: string): Promise<void> {
    const match = await this.store.getMatch(matchId);
    if (!match || !match.autoSimulate) return;
    try {
      await this.bowlNext(matchId);
    } catch (err) {
      console.error(`[simulator:${matchId}] tick error:`, err);
    }
  }

  async setAutoSimulate(matchId: string, enabled: boolean): Promise<MatchSummary | null> {
    const updated = await this.store.updateMatchState(matchId, { autoSimulate: enabled });
    if (updated) {
      await this.hub.publish(matchId, {
        type: 'match_status',
        matchId,
        status: updated.status,
        cycle: updated.cycle,
        autoSimulate: updated.autoSimulate,
        message: enabled ? 'Auto-simulator resumed.' : 'Auto-simulator paused by admin.',
      });
    }
    return updated;
  }

  async resetCycle(matchId: string): Promise<MatchSummary | null> {
    const match = await this.store.getMatch(matchId);
    if (!match) return null;
    const nextCycle = match.cycle + 1;
    const updated = await this.store.updateMatchState(matchId, {
      status: 'live',
      currentInnings: 1,
      target: null,
      cycle: nextCycle,
    });
    this.cursors.set(matchId, this.defaultCursor(1));
    if (updated) {
      await this.hub.publish(matchId, {
        type: 'match_status',
        matchId,
        status: 'live',
        cycle: nextCycle,
        autoSimulate: updated.autoSimulate,
        message: `New match started (Cycle #${nextCycle}).`,
      });
    }
    return updated;
  }

  async bowlNext(
    matchId: string,
    opts?: { outcome?: SimulateOutcome; skipCommentary?: boolean; skipPush?: boolean }
  ): Promise<{ ball: BallEvent | null; scoreboard: ScoreboardSnapshot; transition?: string }> {
    if (this.inFlight.has(matchId)) {
      const m = await this.store.getMatch(matchId);
      const balls = m ? await this.store.getCycleBalls(matchId, m.cycle) : [];
      if (!m) throw new Error(`Match not found: ${matchId}`);
      return {
        ball: null,
        scoreboard: computeScoreboard({
          matchId: m.id,
          teamACode: m.teamA.code,
          teamBCode: m.teamB.code,
          totalOvers: m.totalOvers,
          status: m.status,
          currentInnings: m.currentInnings,
          cycle: m.cycle,
          balls,
          target: m.target,
        }),
        transition: 'busy',
      };
    }

    this.inFlight.add(matchId);
    try {
      let match = await this.store.getMatch(matchId);
      if (!match) throw new Error(`Match not found: ${matchId}`);

      // If match was in innings break or completed, advance/loop automatically so demo stays always-live!
      if (match.status === 'innings_break') {
        match = (await this.store.updateMatchState(matchId, {
          status: 'live',
          currentInnings: 2,
        }))!;
        this.cursors.set(matchId, this.defaultCursor(2));
        await this.hub.publish(matchId, {
          type: 'match_status',
          matchId,
          status: 'live',
          cycle: match.cycle,
          autoSimulate: match.autoSimulate,
          message: `Innings 2 underway! ${match.teamB.code} chasing ${match.target}.`,
        });
      } else if (match.status === 'completed') {
        const nextCycle = match.cycle + 1;
        match = (await this.store.updateMatchState(matchId, {
          status: 'live',
          currentInnings: 1,
          target: null,
          cycle: nextCycle,
        }))!;
        this.cursors.set(matchId, this.defaultCursor(1));
        await this.hub.publish(matchId, {
          type: 'match_status',
          matchId,
          status: 'live',
          cycle: nextCycle,
          autoSimulate: match.autoSimulate,
          message: `Starting fresh live match (Cycle #${nextCycle})!`,
        });
      }

      const cursor = await this.getOrRestoreCursor(match);
      const battingCode = match.currentInnings === 1 ? match.teamA.code : match.teamB.code;
      const bowlingCode = match.currentInnings === 1 ? match.teamB.code : match.teamA.code;
      const battingRoster = getRosterForCode(battingCode).batters;
      const bowlingRoster = getRosterForCode(bowlingCode).bowlers;

      const strikerName = battingRoster[cursor.strikerIdx] ?? battingRoster[0];
      const nonStrikerName = battingRoster[cursor.nonStrikerIdx] ?? battingRoster[1];
      const bowlerName = bowlingRoster[cursor.bowlerIdx % bowlingRoster.length];

      const spec = opts?.outcome ? specFromOutcome(opts.outcome) : rollRandomDelivery(cursor.freeHit);
      const ballInOver = spec.isLegal ? cursor.legalInOver + 1 : cursor.legalInOver;
      const totalRuns = spec.runsBat + spec.extras;

      // 1. Persist ball immediately with strictly increasing seq
      const ball = await this.store.appendBall({
        id: crypto.randomUUID(),
        matchId: match.id,
        cycle: match.cycle,
        innings: match.currentInnings,
        over: cursor.overNumber,
        ballInOver,
        battingTeam: battingCode,
        bowlingTeam: bowlingCode,
        batter: strikerName,
        nonStriker: nonStrikerName,
        bowler: bowlerName,
        runsBat: spec.runsBat,
        extras: spec.extras,
        extraType: spec.extraType,
        totalRuns,
        isLegal: spec.isLegal,
        isWicket: spec.isWicket,
        wicketType: spec.wicketType,
        playerOut: spec.isWicket ? strikerName : null,
        timestamp: new Date().toISOString(),
      });

      // 2. Advance in-memory cursor for next delivery
      cursor.freeHit = spec.extraType === 'no_ball';
      if (spec.isWicket && cursor.nextBatterIdx < battingRoster.length) {
        cursor.strikerIdx = cursor.nextBatterIdx;
        cursor.nextBatterIdx += 1;
      } else if (spec.runsBat % 2 === 1 || ((spec.extraType === 'bye' || spec.extraType === 'leg_bye') && spec.extras % 2 === 1)) {
        const tmp = cursor.strikerIdx;
        cursor.strikerIdx = cursor.nonStrikerIdx;
        cursor.nonStrikerIdx = tmp;
      }

      let overJustCompleted = false;
      const completedOverNumber = cursor.overNumber;
      if (spec.isLegal) {
        cursor.legalInOver += 1;
        if (cursor.legalInOver >= 6) {
          overJustCompleted = true;
          cursor.legalInOver = 0;
          cursor.overNumber += 1;
          cursor.lastBowlerIdx = cursor.bowlerIdx;
          cursor.bowlerIdx = (cursor.bowlerIdx + 1) % bowlingRoster.length;
          // Swap strike at end of over
          const tmp = cursor.strikerIdx;
          cursor.strikerIdx = cursor.nonStrikerIdx;
          cursor.nonStrikerIdx = tmp;
        }
      }

      // 3. Recompute scoreboard strictly from cycle balls
      const cycleBalls = await this.store.getCycleBalls(match.id, match.cycle);
      let newStatus = match.status;
      let newTarget = match.target;
      let transition: string | undefined;

      const preSb = computeScoreboard({
        matchId: match.id,
        teamACode: match.teamA.code,
        teamBCode: match.teamB.code,
        totalOvers: match.totalOvers,
        status: match.status,
        currentInnings: match.currentInnings,
        cycle: match.cycle,
        balls: cycleBalls,
        target: match.target,
        updatedAt: ball.timestamp,
      });

      const activeInn = preSb.active;
      const innFinished =
        activeInn.wickets >= 10 ||
        activeInn.legalBalls >= match.totalOvers * 6 ||
        (match.currentInnings === 2 && newTarget !== null && activeInn.runs >= newTarget);

      if (innFinished) {
        if (match.currentInnings === 1) {
          newStatus = 'innings_break';
          newTarget = activeInn.runs + 1;
          transition = 'innings_break';
          await this.store.updateMatchState(match.id, { status: newStatus, target: newTarget });
        } else {
          newStatus = 'completed';
          transition = 'match_completed';
          await this.store.updateMatchState(match.id, { status: newStatus });
        }
      }

      const scoreboard = computeScoreboard({
        matchId: match.id,
        teamACode: match.teamA.code,
        teamBCode: match.teamB.code,
        totalOvers: match.totalOvers,
        status: newStatus,
        currentInnings: match.currentInnings,
        cycle: match.cycle,
        balls: cycleBalls,
        target: newTarget,
        updatedAt: ball.timestamp,
      });

      // 4. Broadcast ball IMMEDIATELY over WebSocket (never blocked by LLM commentary!)
      await this.hub.publish(match.id, {
        type: 'ball',
        matchId: match.id,
        seq: ball.seq,
        ball,
        scoreboard,
      });

      // 5. Score predictions when an over finishes (or innings ends mid-over)
      if (overJustCompleted || innFinished) {
        const overRuns = cycleBalls
          .filter((b) => b.innings === ball.innings && b.over === completedOverNumber)
          .reduce((sum, b) => sum + b.totalRuns, 0);
        const { actualBucket } = scorePrediction('0-5', overRuns);
        const scoredCount = await this.store.scoreOverPredictions({
          matchId: match.id,
          cycle: match.cycle,
          innings: ball.innings,
          over: completedOverNumber,
          actualRuns: overRuns,
          actualBucket,
          scoreFn: (predicted, runs) => scorePrediction(predicted, runs).points,
        });
        if (scoredCount > 0) {
          const entries = await this.store.getLeaderboard(match.id);
          await this.hub.publish(match.id, {
            type: 'leaderboard',
            matchId: match.id,
            entries,
            scoredOver: {
              innings: ball.innings,
              over: completedOverNumber,
              actualRuns: overRuns,
              actualBucket,
            },
          });
        }
      }

      // 6. Async fire-and-forget AI commentary (NEVER blocks the live feed!)
      if (!opts?.skipCommentary) {
        void (async () => {
          try {
            const { commentary, source } = await generateBallCommentary(this.llm, ball);
            await this.store.updateBallCommentary(match.id, ball.seq, commentary, source);
            await this.hub.publish(match.id, {
              type: 'commentary',
              matchId: match.id,
              seq: ball.seq,
              commentary,
              source,
            });
          } catch (err) {
            console.error('[commentary] async error:', err);
          }
        })();
      }

      // 7. Async wicket push notification (Bonus)
      if (ball.isWicket && !opts?.skipPush) {
        void this.pushService.notifyWicket(ball);
      }

      // 8. Async G2 AI innings summary with 3 highlights when innings concludes
      if (innFinished) {
        const updatedMatch = (await this.store.getMatch(match.id)) ?? match;
        const finishedInnings = ball.innings;
        void (async () => {
          try {
            const summary = await generateInningsSummary(
              this.llm,
              updatedMatch,
              cycleBalls,
              finishedInnings
            );
            await this.store.saveInningsSummary(summary);
            await this.hub.publish(match.id, {
              type: 'innings_summary',
              matchId: match.id,
              summary,
            });
          } catch (err) {
            console.error('[innings_summary] async error:', err);
          }
        })();

        await this.hub.publish(match.id, {
          type: 'match_status',
          matchId: match.id,
          status: newStatus,
          cycle: match.cycle,
          autoSimulate: match.autoSimulate,
          message:
            newStatus === 'innings_break'
              ? `Innings break! ${match.teamB.code} need ${newTarget} to win.`
              : scoreboard.resultText ?? 'Match completed! Next live match starting shortly.',
        });
      }

      return { ball, scoreboard, transition };
    } finally {
      this.inFlight.delete(matchId);
    }
  }
}
