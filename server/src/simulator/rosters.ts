import type { MatchSummary } from '@krikbuzz/shared';

export interface TeamRoster {
  code: string;
  name: string;
  color: string;
  accent: string;
  batters: string[];
  bowlers: string[];
}

export const TEAM_IND: TeamRoster = {
  code: 'IND',
  name: 'India',
  color: '#1d4ed8',
  accent: '#38bdf8',
  batters: [
    'Rohit Sharma',
    'Yashasvi Jaiswal',
    'Virat Kohli',
    'Suryakumar Yadav',
    'Rishabh Pant',
    'Hardik Pandya',
    'Ravindra Jadeja',
    'Axar Patel',
    'Kuldeep Yadav',
    'Jasprit Bumrah',
    'Arshdeep Singh',
  ],
  bowlers: [
    'Jasprit Bumrah',
    'Arshdeep Singh',
    'Hardik Pandya',
    'Kuldeep Yadav',
    'Axar Patel',
    'Ravindra Jadeja',
  ],
};

export const TEAM_AUS: TeamRoster = {
  code: 'AUS',
  name: 'Australia',
  color: '#eab308',
  accent: '#15803d',
  batters: [
    'Travis Head',
    'Mitchell Marsh',
    'Glenn Maxwell',
    'Marcus Stoinis',
    'Tim David',
    'Josh Inglis',
    'Matthew Wade',
    'Pat Cummins',
    'Mitchell Starc',
    'Adam Zampa',
    'Josh Hazlewood',
  ],
  bowlers: [
    'Mitchell Starc',
    'Josh Hazlewood',
    'Pat Cummins',
    'Adam Zampa',
    'Glenn Maxwell',
    'Marcus Stoinis',
  ],
};

export function createDemoMatchSeed(totalOvers = 20): MatchSummary {
  return {
    id: 'demo',
    title: 'IND vs AUS · Live T20',
    venue: 'Wankhede Stadium, Mumbai',
    series: 'India AI Open Champions Cup',
    format: 'T20',
    totalOvers,
    status: 'live',
    teamA: {
      code: TEAM_IND.code,
      name: TEAM_IND.name,
      color: TEAM_IND.color,
      accent: TEAM_IND.accent,
    },
    teamB: {
      code: TEAM_AUS.code,
      name: TEAM_AUS.name,
      color: TEAM_AUS.color,
      accent: TEAM_AUS.accent,
    },
    currentInnings: 1,
    target: null,
    lastSeq: 0,
    cycle: 1,
    autoSimulate: true,
    updatedAt: new Date().toISOString(),
  };
}

export function getRosterForCode(code: string): TeamRoster {
  return code === TEAM_AUS.code ? TEAM_AUS : TEAM_IND;
}
