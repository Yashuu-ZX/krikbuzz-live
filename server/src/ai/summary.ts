import crypto from 'node:crypto';
import type { BallEvent, InningsSummary, MatchSummary } from '@krikbuzz/shared';
import {
  buildGroundedMatchFacts,
  verifyNoInventedNumbers,
} from './facts.js';
import type { LlmClient } from './llm.js';

/**
 * G2: Generate an AI innings summary with exactly 3 grounded highlights when an innings concludes.
 */
export async function generateInningsSummary(
  llm: LlmClient,
  match: MatchSummary,
  cycleBalls: BallEvent[],
  innings: 1 | 2
): Promise<InningsSummary> {
  const facts = buildGroundedMatchFacts(match, cycleBalls);
  const inn = innings === 1 ? facts.scoreboard.innings1 : facts.scoreboard.innings2;
  if (!inn) {
    throw new Error(`Cannot generate summary for empty innings ${innings}`);
  }

  const scoreLine = `${inn.battingTeam} ${inn.runs}/${inn.wickets} (${inn.overs} ov, RR ${inn.runRate})`;

  const topBatter = [...inn.batters].sort((a, b) => b.runs - a.runs)[0];
  const topBowler = [...inn.bowlers].sort((a, b) =>
    b.wickets !== a.wickets ? b.wickets - a.wickets : a.runs - b.runs
  )[0];
  const biggestOverEntry = facts.overRuns
    .filter((o) => o.innings === innings)
    .sort((a, b) => b.runs - a.runs)[0];

  const fallbackHighlights: [string, string, string] = [
    topBatter
      ? `${topBatter.name} top-scored with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6).`
      : `${inn.battingTeam} finished on ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`,
    topBowler && topBowler.wickets > 0
      ? `${topBowler.name} led the bowling with ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs.`
      : `${inn.bowlingTeam} conceded ${inn.extras.total} extras across the innings.`,
    biggestOverEntry
      ? `Most productive over: Over ${biggestOverEntry.over} produced ${biggestOverEntry.runs} runs (${biggestOverEntry.wickets} wicket${biggestOverEntry.wickets === 1 ? '' : 's'}).`
      : `Team run rate settled at ${inn.runRate} runs per over.`,
  ];

  const fallbackSummary =
    innings === 1
      ? `${inn.battingTeam} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs, setting ${inn.bowlingTeam} a target of ${inn.runs + 1}.`
      : facts.scoreboard.resultText
        ? `${facts.scoreboard.resultText} after ${inn.battingTeam} finished on ${inn.runs}/${inn.wickets} (${inn.overs} ov).`
        : `${inn.battingTeam} ended innings ${innings} at ${inn.runs}/${inn.wickets} (${inn.overs} ov).`;

  if (llm.isEnabled) {
    const res = await llm.generate({
      system: [
        'You are a cricket analyst writing an innings wrap.',
        'Return ONLY valid JSON: {"summary":"1 concise sentence","highlights":["h1","h2","h3"]}.',
        'Use ONLY numbers and player names present in the input facts JSON. Never invent stats.',
      ].join(' '),
      prompt: JSON.stringify({
        innings,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        score: `${inn.runs}/${inn.wickets}`,
        overs: inn.overs,
        runRate: inn.runRate,
        target: innings === 1 ? inn.runs + 1 : facts.scoreboard.target,
        result: facts.scoreboard.resultText,
        topBatter: topBatter
          ? { name: topBatter.name, runs: topBatter.runs, balls: topBatter.balls, fours: topBatter.fours, sixes: topBatter.sixes }
          : null,
        topBowler: topBowler
          ? { name: topBowler.name, wickets: topBowler.wickets, runs: topBowler.runs, overs: topBowler.overs }
          : null,
        biggestOver: biggestOverEntry ?? null,
        extras: inn.extras.total,
      }),
      maxTokens: 200,
      temperature: 0.2,
    });

    if (res) {
      try {
        const jsonMatch = /\{[\s\S]*\}/.exec(res.text);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]) as { summary?: string; highlights?: string[] };
          const okHighlights =
            Array.isArray(parsed.highlights) &&
            parsed.highlights.length === 3 &&
            parsed.highlights.every((h) => typeof h === 'string' && h.trim().length > 0);
          const combined = `${parsed.summary ?? ''} ${(parsed.highlights ?? []).join(' ')}`;
          if (
            parsed.summary &&
            okHighlights &&
            verifyNoInventedNumbers(combined, facts.allowedNumbers)
          ) {
            return {
              id: crypto.randomUUID(),
              matchId: match.id,
              cycle: match.cycle,
              innings,
              battingTeam: inn.battingTeam,
              scoreLine,
              summary: parsed.summary.trim(),
              highlights: parsed.highlights!.map((h) => h.trim()),
              source: 'llm',
              createdAt: new Date().toISOString(),
            };
          }
        }
      } catch {
        // Fallback below
      }
    }
  }

  return {
    id: crypto.randomUUID(),
    matchId: match.id,
    cycle: match.cycle,
    innings,
    battingTeam: inn.battingTeam,
    scoreLine,
    summary: fallbackSummary,
    highlights: fallbackHighlights,
    source: 'fallback',
    createdAt: new Date().toISOString(),
  };
}
