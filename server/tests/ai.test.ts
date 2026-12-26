import { describe, expect, it } from 'vitest';
import type { BallEvent, MatchSummary } from '@krikbuzz/shared';
import { askTheMatch } from '../src/ai/ask.js';
import { generateBallCommentary } from '../src/ai/commentary.js';
import { verifyNoInventedNumbers } from '../src/ai/facts.js';
import { LlmClient } from '../src/ai/llm.js';
import { moderateChatMessage } from '../src/ai/moderation.js';
import { loadConfig } from '../src/config.js';

const disabledLlm = new LlmClient(loadConfig({ aiProvider: 'none' }));

const sampleMatch: MatchSummary = {
  id: 'demo',
  title: 'IND vs AUS',
  venue: 'Wankhede Stadium',
  series: 'Cup',
  format: 'T20',
  totalOvers: 20,
  status: 'live',
  teamA: { code: 'IND', name: 'India', color: '#00f', accent: '#0ff' },
  teamB: { code: 'AUS', name: 'Australia', color: '#ff0', accent: '#0f0' },
  currentInnings: 1,
  target: null,
  lastSeq: 3,
  cycle: 1,
  autoSimulate: true,
  updatedAt: new Date().toISOString(),
};

const sampleBalls: BallEvent[] = [
  {
    id: '1', matchId: 'demo', seq: 1, cycle: 1, innings: 1, over: 1, ballInOver: 1,
    battingTeam: 'IND', bowlingTeam: 'AUS', batter: 'Rohit Sharma', nonStriker: 'Yashasvi Jaiswal',
    bowler: 'Mitchell Starc', runsBat: 6, extras: 0, extraType: null, totalRuns: 6,
    isLegal: true, isWicket: false, wicketType: null, playerOut: null,
    commentary: null, commentarySource: null, timestamp: new Date().toISOString(),
  },
  {
    id: '2', matchId: 'demo', seq: 2, cycle: 1, innings: 1, over: 1, ballInOver: 2,
    battingTeam: 'IND', bowlingTeam: 'AUS', batter: 'Rohit Sharma', nonStriker: 'Yashasvi Jaiswal',
    bowler: 'Mitchell Starc', runsBat: 4, extras: 0, extraType: null, totalRuns: 4,
    isLegal: true, isWicket: false, wicketType: null, playerOut: null,
    commentary: null, commentarySource: null, timestamp: new Date().toISOString(),
  },
  {
    id: '3', matchId: 'demo', seq: 3, cycle: 1, innings: 1, over: 1, ballInOver: 3,
    battingTeam: 'IND', bowlingTeam: 'AUS', batter: 'Rohit Sharma', nonStriker: 'Yashasvi Jaiswal',
    bowler: 'Mitchell Starc', runsBat: 0, extras: 0, extraType: null, totalRuns: 0,
    isLegal: true, isWicket: true, wicketType: 'bowled', playerOut: 'Rohit Sharma',
    commentary: null, commentarySource: null, timestamp: new Date().toISOString(),
  },
];

describe('AI guardrails & grounding', () => {
  it('rejects invented numbers in verifyNoInventedNumbers', () => {
    const allowed = new Set(['10', '3', '1', '0.3']);
    expect(verifyNoInventedNumbers('Rohit scored 10 runs off 3 balls.', allowed)).toBe(true);
    expect(verifyNoInventedNumbers('Rohit scored 85 career hundreds!', allowed)).toBe(false);
    expect(verifyNoInventedNumbers('Ball speed was 148.5 km/h', allowed)).toBe(false);
  });

  it('answers top scorer accurately from stored balls', async () => {
    const res = await askTheMatch(disabledLlm, sampleMatch, sampleBalls, 'Who is the top scorer?');
    expect(res.grounded).toBe(true);
    expect(res.refused).toBe(false);
    expect(res.answer).toContain('Rohit Sharma');
    expect(res.answer).toContain('10 runs');
    expect(res.answer).toContain('3 balls');
  });

  it('answers leading wicket-taker accurately from stored balls', async () => {
    const res = await askTheMatch(disabledLlm, sampleMatch, sampleBalls, 'Who took the most wickets?');
    expect(res.refused).toBe(false);
    expect(res.answer).toContain('Mitchell Starc');
    expect(res.answer).toContain('1 wicket');
  });

  it('refuses out-of-scope questions instead of inventing stats', async () => {
    const q1 = await askTheMatch(disabledLlm, sampleMatch, sampleBalls, "What is Rohit's salary?");
    expect(q1.refused).toBe(true);

    const q2 = await askTheMatch(disabledLlm, sampleMatch, sampleBalls, 'Who will win the match?');
    expect(q2.refused).toBe(true);

    const q3 = await askTheMatch(disabledLlm, sampleMatch, sampleBalls, 'What happened in over 12?');
    expect(q3.refused).toBe(true);
  });

  it('generates grounded one-line commentary with no fabricated stats', async () => {
    const result = await generateBallCommentary(disabledLlm, sampleBalls[0]);
    expect(result.commentary).toMatch(/SIX|\b6\b/i);
    expect(result.commentary).toContain('Rohit Sharma');
    expect(result.commentary).toContain('Mitchell Starc');
    expect(result.source).toBe('fallback');
  });

  it('blocks abusive chat messages and allows normal cheering', async () => {
    const good = await moderateChatMessage(disabledLlm, 'Come on India! What a six!');
    expect(good.allowed).toBe(true);

    const bad1 = await moderateChatMessage(disabledLlm, 'you are a fucking idiot');
    expect(bad1.allowed).toBe(false);

    const bad2 = await moderateChatMessage(disabledLlm, 'f*u*c*k this team');
    expect(bad2.allowed).toBe(false);
  });
});
