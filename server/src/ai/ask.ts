import type { AskResponse, BallEvent, MatchSummary } from '@krikbuzz/shared';
import {
  buildGroundedMatchFacts,
  formatFactsForPrompt,
  verifyNoInventedNumbers,
  type GroundedMatchFacts,
} from './facts.js';
import type { LlmClient } from './llm.js';

const OUT_OF_SCOPE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\b(salary|net worth|contract|auction price|wife|girlfriend|age|birthday|height|born|career|odi|test match|world cup|ipl history|previous series)\b/i,
    reason: 'I only have data for this live match and cannot answer career, personal, or off-field questions.',
  },
  {
    re: /\b(weather|rain forecast|humidity|temperature|pitch report|tomorrow|next match|ticket price|stadium capacity|umpire name)\b/i,
    reason: 'I only have ball-by-ball match data and cannot answer weather, venue capacity, or schedule questions.',
  },
  {
    re: /\b(who will win|predict the winner|betting|odds|guarantee|will .* score a century|future score)\b/i,
    reason: 'I can report verified stats from the balls bowled so far, not predict future outcomes.',
  },
  {
    re: /\b(president|prime minister|stock price|bitcoin|recipe|python code|javascript|write a poem|capital of)\b/i,
    reason: 'I can only answer questions about the current live cricket match using recorded ball data.',
  },
];

function checkOutOfScope(question: string): string | null {
  for (const item of OUT_OF_SCOPE_PATTERNS) {
    if (item.re.test(question)) return item.reason;
  }
  return null;
}

function answerDeterministically(
  question: string,
  facts: GroundedMatchFacts
): { answer: string; refused: boolean; grounded: boolean; factsUsed: string[] } {
  const q = question.toLowerCase().trim();
  const sb = facts.scoreboard;
  const active = sb.active;

  if (facts.totalBallsRecorded === 0) {
    return {
      answer: 'No deliveries have been bowled in this match cycle yet, so there are no stats to report.',
      refused: false,
      grounded: true,
      factsUsed: ['totalBallsRecorded=0'],
    };
  }

  // Specific player lookup (match full name or last name)
  const matchingBatter = facts.allBatters.find((b) => {
    const lower = b.name.toLowerCase();
    const parts = lower.split(/\s+/);
    return q.includes(lower) || (parts.length > 1 && q.includes(parts[parts.length - 1]));
  });
  const matchingBowler = facts.allBowlers.find((bw) => {
    const lower = bw.name.toLowerCase();
    const parts = lower.split(/\s+/);
    return q.includes(lower) || (parts.length > 1 && q.includes(parts[parts.length - 1]));
  });

  if ((matchingBatter || matchingBowler) && !/top scorer|highest scorer|most wickets|leading wicket/i.test(q)) {
    const parts: string[] = [];
    if (matchingBatter) {
      const status = matchingBatter.out
        ? `out (${matchingBatter.dismissal ?? 'dismissed'})`
        : 'not out';
      parts.push(
        `${matchingBatter.name} (${matchingBatter.team}): ${matchingBatter.runs} runs off ${matchingBatter.balls} balls (${matchingBatter.fours} fours, ${matchingBatter.sixes} sixes, SR ${matchingBatter.strikeRate}) — ${status}.`
      );
    }
    if (matchingBowler) {
      parts.push(
        `${matchingBowler.name} (${matchingBowler.team} bowling): ${matchingBowler.wickets}/${matchingBowler.runs} in ${matchingBowler.overs} overs (economy ${matchingBowler.economy}, ${matchingBowler.wides}W, ${matchingBowler.noBalls}NB).`
      );
    }
    return {
      answer: parts.join(' '),
      refused: false,
      grounded: true,
      factsUsed: ['playerStats'],
    };
  }

  // Top / highest scorer
  if (/(top|highest|best|leading)\s+(run\s*)?scorer|most runs|who scored (the )?most/i.test(q)) {
    const top = facts.topScorer;
    if (!top) {
      return {
        answer: 'No batter has recorded runs yet in this match.',
        refused: false,
        grounded: true,
        factsUsed: ['topScorer=null'],
      };
    }
    return {
      answer: `The top scorer so far is ${top.name} (${top.team}) with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`,
      refused: false,
      grounded: true,
      factsUsed: ['topScorer'],
    };
  }

  // Leading wicket-taker
  if (/(top|highest|best|leading)\s+wicket|most wickets|best bowler|who took (the )?most wickets/i.test(q)) {
    const top = facts.topWicketTaker;
    if (!top) {
      return {
        answer: 'No wickets have fallen yet in this match, so no bowler leads the wicket chart.',
        refused: false,
        grounded: true,
        factsUsed: ['topWicketTaker=null'],
      };
    }
    return {
      answer: `The leading wicket-taker is ${top.name} (${top.team}) with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runs} runs in ${top.overs} overs (economy ${top.economy}).`,
      refused: false,
      grounded: true,
      factsUsed: ['topWicketTaker'],
    };
  }

  // Specific over query e.g. "over 3" or "3rd over"
  const overMatch = /\bover\s+(\d+)\b|\b(\d+)(?:st|nd|rd|th)\s+over\b/i.exec(q);
  if (overMatch) {
    const overNum = Number(overMatch[1] ?? overMatch[2]);
    const matchingOvers = facts.overRuns.filter((o) => o.over === overNum);
    if (matchingOvers.length === 0) {
      return {
        answer: `Over ${overNum} has not been bowled yet in the recorded match data.`,
        refused: true,
        grounded: true,
        factsUsed: [`over=${overNum}:missing`],
      };
    }
    const text = matchingOvers
      .map((o) => `Innings ${o.innings}, Over ${o.over}: ${o.runs} run${o.runs === 1 ? '' : 's'}, ${o.wickets} wicket${o.wickets === 1 ? '' : 's'}.`)
      .join(' ');
    return {
      answer: text,
      refused: false,
      grounded: true,
      factsUsed: [`over=${overNum}`],
    };
  }

  // Sixes / fours / boundaries
  if (/six(es)?|6s/i.test(q)) {
    const leader = facts.mostSixes && facts.mostSixes.sixes > 0
      ? ` ${facts.mostSixes.name} leads with ${facts.mostSixes.sixes} six${facts.mostSixes.sixes === 1 ? '' : 'es'}.`
      : '';
    return {
      answer: `There have been ${facts.totalSixes} six${facts.totalSixes === 1 ? '' : 'es'} in this match.${leader}`,
      refused: false,
      grounded: true,
      factsUsed: ['totalSixes', 'mostSixes'],
    };
  }
  if (/four(s)?|4s|boundar/i.test(q)) {
    const leader = facts.mostFours && facts.mostFours.fours > 0
      ? ` ${facts.mostFours.name} leads with ${facts.mostFours.fours} four${facts.mostFours.fours === 1 ? '' : 's'}.`
      : '';
    return {
      answer: `There have been ${facts.totalFours} fours and ${facts.totalSixes} sixes in this match.${leader}`,
      refused: false,
      grounded: true,
      factsUsed: ['totalFours', 'totalSixes'],
    };
  }

  // Extras / wides / no-balls
  if (/extra|wide|no.?ball|bye/i.test(q)) {
    const e = active.extras;
    return {
      answer: `In innings ${active.innings} (${active.battingTeam}), extras total ${e.total}: ${e.wides} wide${e.wides === 1 ? '' : 's'}, ${e.noBalls} no-ball${e.noBalls === 1 ? '' : 's'}, ${e.byes} bye${e.byes === 1 ? '' : 's'}, and ${e.legByes} leg-bye${e.legByes === 1 ? '' : 's'}.`,
      refused: false,
      grounded: true,
      factsUsed: ['extras'],
    };
  }

  // Target / chase / required run rate
  if (/target|need to win|required|rrr|chase/i.test(q)) {
    if (sb.target === null) {
      return {
        answer: `${sb.innings1.battingTeam} is still batting first on ${sb.innings1.runs}/${sb.innings1.wickets} (${sb.innings1.overs} overs), so no chase target has been set yet.`,
        refused: false,
        grounded: true,
        factsUsed: ['target=null'],
      };
    }
    if (sb.resultText) {
      return {
        answer: `The target was ${sb.target}. Result: ${sb.resultText}.`,
        refused: false,
        grounded: true,
        factsUsed: ['target', 'resultText'],
      };
    }
    return {
      answer: `${sb.innings2?.battingTeam ?? 'The chasing side'} need ${sb.requiredRuns} runs from ${sb.requiredBalls} legal balls to reach the target of ${sb.target} (RRR ${sb.requiredRunRate ?? 0}).`,
      refused: false,
      grounded: true,
      factsUsed: ['target', 'requiredRuns', 'requiredBalls', 'requiredRunRate'],
    };
  }

  // Partnership
  if (/partnership/i.test(q)) {
    return {
      answer: `The current partnership between ${active.currentStriker ?? 'the striker'} and ${active.currentNonStriker ?? 'the non-striker'} is ${active.partnershipRuns} runs off ${active.partnershipBalls} legal balls.`,
      refused: false,
      grounded: true,
      factsUsed: ['partnership'],
    };
  }

  // Last wicket / fall of wickets
  if (/last wicket|who got out|fall of wicket|fow/i.test(q)) {
    if (!active.lastWicket) {
      return {
        answer: `No wickets have fallen yet in innings ${active.innings}.`,
        refused: false,
        grounded: true,
        factsUsed: ['lastWicket=null'],
      };
    }
    return {
      answer: `The last wicket in innings ${active.innings} was ${active.lastWicket.playerOut} (${active.lastWicket.wicketType ?? 'out'}) at ${active.lastWicket.scoreAtFall} in over ${active.lastWicket.over}.`,
      refused: false,
      grounded: true,
      factsUsed: ['lastWicket'],
    };
  }

  // Current batters / bowler
  if (/who is batting|on strike|crease|current batter|who is bowling|current bowler/i.test(q)) {
    return {
      answer: `${active.currentStriker ?? 'Unknown'} (on strike) and ${active.currentNonStriker ?? 'Unknown'} are batting for ${active.battingTeam}. ${active.currentBowler ?? 'Unknown'} is bowling.`,
      refused: false,
      grounded: true,
      factsUsed: ['activePlayers'],
    };
  }

  // General score / run rate / summary
  if (/score|run rate|crr|overs?|status|summary|what.?s happening|update/i.test(q)) {
    const chaseBit =
      sb.target !== null && sb.requiredRuns !== null && sb.requiredBalls !== null
        ? ` Target is ${sb.target}; ${sb.requiredRuns} needed from ${sb.requiredBalls} balls (RRR ${sb.requiredRunRate ?? 0}).`
        : '';
    return {
      answer: `${active.battingTeam} are ${active.runs}/${active.wickets} after ${active.overs} overs (run rate ${active.runRate}) in innings ${active.innings}.${chaseBit}`,
      refused: false,
      grounded: true,
      factsUsed: ['scoreboard'],
    };
  }

  // Unrecognized / data cannot answer
  return {
    answer: `I couldn't answer that from the recorded match data. I can answer questions about the live score, run rate, top scorer, wickets, extras, specific players, partnerships, target, or any completed over.`,
    refused: true,
    grounded: true,
    factsUsed: [],
  };
}

/**
 * Grounded "Ask the match" engine (M6b):
 * 1. Rejects out-of-scope questions immediately.
 * 2. Computes exact verified facts from stored deliveries.
 * 3. Uses LLM ONLY to phrase an answer strictly from the facts JSON.
 * 4. Runs a post-generation numeric verifier (`verifyNoInventedNumbers`) so NO invented stat can ever escape.
 */
export async function askTheMatch(
  llm: LlmClient,
  match: MatchSummary,
  balls: BallEvent[],
  question: string
): Promise<AskResponse> {
  const trimmed = question.trim();
  if (!trimmed) {
    return {
      answer: 'Please ask a question about the current match (for example: "Who is the top scorer?").',
      grounded: true,
      refused: true,
      source: 'deterministic',
    };
  }

  const outOfScope = checkOutOfScope(trimmed);
  if (outOfScope) {
    return {
      answer: outOfScope,
      grounded: true,
      refused: true,
      source: 'deterministic',
    };
  }

  const facts = buildGroundedMatchFacts(match, balls);
  const deterministic = answerDeterministically(trimmed, facts);

  // If the deterministic guardrail already determined we cannot answer this from stored data,
  // refuse immediately without risking LLM hallucination.
  if (deterministic.refused || facts.totalBallsRecorded === 0 || !llm.isEnabled) {
    return {
      answer: deterministic.answer,
      grounded: deterministic.grounded,
      refused: deterministic.refused,
      source: 'deterministic',
      factsUsed: deterministic.factsUsed,
    };
  }

  const factsJson = formatFactsForPrompt(facts);
  const llmRes = await llm.generate({
    system: [
      'You are Krikbuzz Match Analyst.',
      'Answer the user ONLY using the MATCH_FACTS JSON provided.',
      'If MATCH_FACTS does not contain the answer, respond with: "REFUSE: The recorded match data cannot answer that."',
      'NEVER invent, estimate, or calculate numbers not directly supported by MATCH_FACTS.',
      'Keep your reply concise (1-2 sentences, max 45 words).',
    ].join(' '),
    prompt: `MATCH_FACTS: ${factsJson}\nQUESTION: ${trimmed}`,
    maxTokens: 120,
    temperature: 0.0,
  });

  if (!llmRes) {
    return {
      answer: deterministic.answer,
      grounded: true,
      refused: false,
      source: 'deterministic',
      factsUsed: deterministic.factsUsed,
    };
  }

  const text = llmRes.text.replace(/\s+/g, ' ').trim();
  if (/^REFUSE:/i.test(text)) {
    return {
      answer: text.replace(/^REFUSE:\s*/i, '').trim() || 'The recorded match data cannot answer that question.',
      grounded: true,
      refused: true,
      source: 'llm',
    };
  }

  // Post-generation anti-hallucination check: reject if ANY number isn't in our verified facts set
  if (!verifyNoInventedNumbers(text, facts.allowedNumbers)) {
    return {
      answer: deterministic.answer,
      grounded: true,
      refused: false,
      source: 'deterministic',
      factsUsed: [...deterministic.factsUsed, 'hallucination_guard_fallback'],
    };
  }

  return {
    answer: text,
    grounded: true,
    refused: false,
    source: 'llm',
    factsUsed: deterministic.factsUsed,
  };
}
