import type { BallEvent } from '@krikbuzz/shared';
import { formatOvers } from '@krikbuzz/shared';
import { verifyNoInventedNumbers } from './facts.js';
import type { LlmClient } from './llm.js';

function pickDeterministicLine(ball: BallEvent): string {
  const overLabel = `${ball.over - 1}.${ball.ballInOver}`;
  const bowler = ball.bowler;
  const batter = ball.batter;

  if (ball.isWicket) {
    const out = ball.playerOut ?? batter;
    switch (ball.wicketType) {
      case 'bowled':
        return `${overLabel} WICKET! ${bowler} crashes through ${out}'s defence and rattles the stumps!`;
      case 'caught':
        return `${overLabel} OUT! ${out} mistimes ${bowler} and finds the fielder — huge breakthrough!`;
      case 'lbw':
        return `${overLabel} GONE! ${bowler} traps ${out} plumb in front, finger goes straight up!`;
      case 'stumped':
        return `${overLabel} STUMPED! ${out} leaves the crease against ${bowler} and the keeper whips the bails off!`;
      case 'run_out':
        return `${overLabel} RUN OUT! Sharp fielding ends ${out}'s stay after confusion in the middle!`;
      default:
        return `${overLabel} WICKET! ${out} departs off ${bowler}'s delivery!`;
    }
  }

  if (ball.extraType === 'wide') {
    return `${overLabel} Wide from ${bowler}, drifting outside the guideline — ${ball.extras} extra run${ball.extras > 1 ? 's' : ''} added.`;
  }
  if (ball.extraType === 'no_ball') {
    return ball.runsBat > 0
      ? `${overLabel} No-ball by ${bowler} and ${batter} puts it away for ${ball.runsBat} — free hit incoming!`
      : `${overLabel} No-ball! ${bowler} oversteps, giving ${ball.battingTeam} an extra run and a free hit.`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'leg_bye') {
    const kind = ball.extraType === 'bye' ? 'bye' : 'leg bye';
    return `${overLabel} ${bowler} beats the bat, they scramble ${ball.extras} ${kind}${ball.extras > 1 ? 's' : ''}.`;
  }

  const variants: Record<number, string[]> = {
    0: [
      `${overLabel} Dot ball! Tight line from ${bowler}, ${batter} defends solidly.`,
      `${overLabel} No run. ${bowler} keeps ${batter} quiet with disciplined length.`,
      `${overLabel} Played straight back to ${bowler}, zero run on that delivery.`,
    ],
    1: [
      `${overLabel} ${batter} tucks ${bowler} into the gap for a quick single.`,
      `${overLabel} Soft hands from ${batter}, rotating the strike with 1 run off ${bowler}.`,
    ],
    2: [
      `${overLabel} Good running! ${batter} places ${bowler} deep and pushes hard for 2.`,
      `${overLabel} Driven into open space off ${bowler} — comfortable brace of runs for ${batter}.`,
    ],
    3: [
      `${overLabel} Great placement by ${batter} off ${bowler}, they sprint back for 3 runs!`,
    ],
    4: [
      `${overLabel} FOUR! Crisp timing from ${batter}, racing away off ${bowler} to the rope!`,
      `${overLabel} Cracking boundary! ${batter} punishes ${bowler} for 4.`,
    ],
    6: [
      `${overLabel} SIX! ${batter} launches ${bowler} cleanly over the boundary rope!`,
      `${overLabel} Massive hit! ${batter} sends ${bowler} sailing into the stands for 6!`,
    ],
  };

  const pool = variants[ball.runsBat] ?? [
    `${overLabel} ${bowler} to ${batter}, ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} added.`,
  ];
  return pool[ball.seq % pool.length];
}

function allowedNumbersForBall(ball: BallEvent): Set<string> {
  const overLabel = `${ball.over - 1}.${ball.ballInOver}`;
  return new Set([
    '0',
    '1',
    '2',
    '3',
    '4',
    '6',
    String(ball.over),
    String(ball.over - 1),
    String(ball.ballInOver),
    String(ball.runsBat),
    String(ball.extras),
    String(ball.totalRuns),
    String(ball.innings),
    overLabel,
    formatOvers((ball.over - 1) * 6 + ball.ballInOver),
  ]);
}

/**
 * Generates ONE punchy line of commentary grounded STRICTLY in the single ball payload.
 * Runs asynchronously after the ball is already persisted & broadcast so the live feed is never blocked.
 */
export async function generateBallCommentary(
  llm: LlmClient,
  ball: BallEvent
): Promise<{ commentary: string; source: 'llm' | 'fallback' }> {
  if (!llm.isEnabled) {
    return { commentary: pickDeterministicLine(ball), source: 'fallback' };
  }

  const ballData = {
    over: `${ball.over - 1}.${ball.ballInOver}`,
    battingTeam: ball.battingTeam,
    bowlingTeam: ball.bowlingTeam,
    batter: ball.batter,
    bowler: ball.bowler,
    runsBat: ball.runsBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    playerOut: ball.playerOut,
  };

  const res = await llm.generate({
    system:
      'You are a crisp cricket commentator. Write EXACTLY ONE energetic sentence (max 22 words) describing ONLY the given ball JSON. Never mention any match total, career stat, speed, distance, or player not in the JSON.',
    prompt: `Ball data: ${JSON.stringify(ballData)}`,
    maxTokens: 60,
    temperature: 0.4,
  });

  if (!res) {
    return { commentary: pickDeterministicLine(ball), source: 'fallback' };
  }

  const cleaned = res.text.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  const oneLine = cleaned.split(/(?<=[.!?])\s+/)[0] ?? cleaned;
  const allowed = allowedNumbersForBall(ball);

  // Guardrail: reject empty, overly long, or hallucinated-number commentary
  if (
    !oneLine ||
    oneLine.length > 180 ||
    !verifyNoInventedNumbers(oneLine, allowed)
  ) {
    return { commentary: pickDeterministicLine(ball), source: 'fallback' };
  }

  return { commentary: oneLine, source: 'llm' };
}
