import { Flame, Sparkles, Trophy, Zap } from 'lucide-react';
import type { BallEvent, MatchSummary, ScoreboardSnapshot } from '@krikbuzz/shared';

interface ScoreboardProps {
  match: MatchSummary | null;
  scoreboard: ScoreboardSnapshot | null;
  latestBall: BallEvent | null;
  flashBanner: { label: string; tone: 'wicket' | 'six' | 'four' } | null;
  offlineSnapshotTime?: string | null;
}

function getPillStyle(label: string): string {
  if (label.startsWith('W')) return 'bg-rose-500 text-white border-rose-400';
  if (label === '6') return 'bg-purple-500 text-white border-purple-400';
  if (label === '4') return 'bg-emerald-500 text-slate-950 border-emerald-300';
  if (label.includes('WD') || label.includes('NB')) return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  if (label === '0') return 'bg-slate-800 text-slate-400 border-slate-700';
  return 'bg-sky-500/20 text-sky-200 border-sky-500/30';
}

export function Scoreboard({
  match,
  scoreboard,
  latestBall,
  flashBanner,
  offlineSnapshotTime,
}: ScoreboardProps) {
  if (!scoreboard || !match) {
    return (
      <section className="stadium-card animate-pulse rounded-2xl p-5" aria-busy="true" aria-label="Loading live scoreboard">
        <div className="h-4 w-48 rounded bg-slate-800" />
        <div className="mt-4 h-12 w-56 rounded bg-slate-800" />
        <div className="mt-4 grid grid-cols-3 gap-3">
          <div className="h-12 rounded bg-slate-800" />
          <div className="h-12 rounded bg-slate-800" />
          <div className="h-12 rounded bg-slate-800" />
        </div>
      </section>
    );
  }

  const active = scoreboard.active;
  const inn1 = scoreboard.innings1;
  const inn2 = scoreboard.innings2;
  const battingTeam = active.battingTeam === match.teamA.code ? match.teamA : match.teamB;
  const bowlingTeam = active.bowlingTeam === match.teamA.code ? match.teamA : match.teamB;

  const striker = active.batters.find((b) => b.name === active.currentStriker);
  const nonStriker = active.batters.find((b) => b.name === active.currentNonStriker);
  const bowler = active.bowlers.find((b) => b.name === active.currentBowler);

  return (
    <section
      className="stadium-card relative overflow-hidden rounded-2xl p-4 shadow-2xl shadow-black/40 sm:p-5"
      aria-label="Live cricket scoreboard"
    >
      {/* Flash banner for Wickets / Sixes / Fours */}
      {flashBanner && (
        <div
          className={`animate-wicket-pop pointer-events-none mb-3 flex items-center justify-center gap-2 rounded-xl px-3 py-1.5 text-sm font-black tracking-wide uppercase ${
            flashBanner.tone === 'wicket'
              ? 'bg-rose-500 text-white shadow-lg shadow-rose-900/50'
              : flashBanner.tone === 'six'
                ? 'bg-gradient-to-r from-purple-600 to-fuchsia-500 text-white shadow-lg shadow-purple-900/50'
                : 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-900/50'
          }`}
          role="alert"
        >
          {flashBanner.tone === 'wicket' ? (
            <Flame className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Zap className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{flashBanner.label}</span>
        </div>
      )}

      {/* Match Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-slate-800 px-2 py-0.5 font-semibold text-slate-200">
            {match.format}
          </span>
          <span className="truncate">{match.venue}</span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <span className="rounded-md border border-slate-700 bg-slate-900/80 px-1.5 py-0.5 text-slate-300">
            SEQ #{scoreboard.lastSeq}
          </span>
          {offlineSnapshotTime && (
            <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-amber-300">
              Cached
            </span>
          )}
        </div>
      </div>

      {/* Main Score Row */}
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span
              className="h-3 w-3 rounded-full ring-2 ring-white/20"
              style={{ backgroundColor: battingTeam.color }}
              aria-hidden="true"
            />
            <span className="text-sm font-bold uppercase tracking-wider text-slate-200">
              {battingTeam.name}
            </span>
            <span className="text-xs text-slate-500">vs {bowlingTeam.code}</span>
            <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
              INN {active.innings}
            </span>
          </div>

          <div
            className="mt-1 flex items-baseline gap-2.5 font-mono"
            aria-live="polite"
            aria-atomic="true"
          >
            <span className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
              {active.runs}/{active.wickets}
            </span>
            <span className="text-lg font-semibold text-slate-300 sm:text-xl">
              ({active.overs} ov)
            </span>
          </div>

          {/* 1st innings summary chip during chase */}
          {inn2 && (
            <p className="mt-1 text-xs text-slate-400">
              {inn1.battingTeam} {inn1.runs}/{inn1.wickets} ({inn1.overs} ov)
              {scoreboard.target ? ` · Target ${scoreboard.target}` : ''}
            </p>
          )}
        </div>

        {/* Rate & Chase Telemetry */}
        <div className="flex flex-wrap gap-2 sm:justify-end">
          <div className="rounded-xl border border-slate-700/70 bg-slate-900/70 px-3 py-1.5">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">CRR</div>
            <div className="font-mono text-base font-bold text-emerald-400">{active.runRate.toFixed(2)}</div>
          </div>

          {scoreboard.target !== null && scoreboard.requiredRuns !== null && !scoreboard.resultText && (
            <>
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5">
                <div className="text-[10px] font-medium uppercase tracking-wider text-cyan-300">Need</div>
                <div className="font-mono text-base font-bold text-white">
                  {scoreboard.requiredRuns}
                  <span className="text-xs font-normal text-slate-300">/{scoreboard.requiredBalls}b</span>
                </div>
              </div>
              <div className="rounded-xl border border-slate-700/70 bg-slate-900/70 px-3 py-1.5">
                <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">RRR</div>
                <div className="font-mono text-base font-bold text-amber-300">
                  {(scoreboard.requiredRunRate ?? 0).toFixed(2)}
                </div>
              </div>
            </>
          )}

          {scoreboard.resultText && (
            <div className="flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-sm font-bold text-emerald-200">
              <Trophy className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <span>{scoreboard.resultText}</span>
            </div>
          )}
        </div>
      </div>

      {/* Live Players Strip */}
      <div className="mt-4 grid gap-2 border-t border-slate-800/80 pt-3 sm:grid-cols-3">
        <div className="flex items-center justify-between rounded-xl bg-slate-900/60 px-3 py-2 text-xs">
          <div className="min-w-0">
            <div className="flex items-center gap-1 font-semibold text-white">
              <span className="truncate">{striker?.name ?? '—'}</span>
              <span className="text-emerald-400" aria-label="on strike">*</span>
            </div>
            <div className="text-[10px] text-slate-400">Striker</div>
          </div>
          <div className="text-right font-mono">
            <div className="font-bold text-white">
              {striker?.runs ?? 0}
              <span className="font-normal text-slate-400">({striker?.balls ?? 0})</span>
            </div>
            <div className="text-[10px] text-slate-400">SR {striker?.strikeRate ?? 0}</div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-slate-900/40 px-3 py-2 text-xs">
          <div className="min-w-0">
            <div className="truncate font-medium text-slate-200">{nonStriker?.name ?? '—'}</div>
            <div className="text-[10px] text-slate-400">
              P&apos;ship {active.partnershipRuns}({active.partnershipBalls})
            </div>
          </div>
          <div className="text-right font-mono">
            <div className="font-semibold text-slate-200">
              {nonStriker?.runs ?? 0}
              <span className="font-normal text-slate-400">({nonStriker?.balls ?? 0})</span>
            </div>
            <div className="text-[10px] text-slate-400">SR {nonStriker?.strikeRate ?? 0}</div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-slate-900/60 px-3 py-2 text-xs">
          <div className="min-w-0">
            <div className="truncate font-semibold text-sky-200">{bowler?.name ?? '—'}</div>
            <div className="text-[10px] text-slate-400">Bowler</div>
          </div>
          <div className="text-right font-mono">
            <div className="font-bold text-white">
              {bowler?.wickets ?? 0}/{bowler?.runs ?? 0}
            </div>
            <div className="text-[10px] text-slate-400">{bowler?.overs ?? '0.0'} ov</div>
          </div>
        </div>
      </div>

      {/* This Over Ball Pills + Latest AI Commentary Line */}
      <div className="mt-3 flex flex-col gap-2 border-t border-slate-800/80 pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-thin">
          <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
            {active.currentOverStarted ? `Over ${active.currentOverNumber}` : 'Last Over'}
          </span>
          {active.thisOver.length === 0 ? (
            <span className="text-xs text-slate-500">Waiting for first ball…</span>
          ) : (
            active.thisOver.map((pill, i) => (
              <span
                key={`${active.currentOverNumber}-${i}-${pill}`}
                className={`flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-full border px-1.5 font-mono text-[11px] font-bold ${getPillStyle(pill)}`}
              >
                {pill}
              </span>
            ))
          )}
        </div>

        {latestBall?.commentary && (
          <div className="flex items-center gap-1.5 text-xs text-slate-300 sm:max-w-[52%] sm:text-right">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
            <span className="truncate">{latestBall.commentary}</span>
          </div>
        )}
      </div>
    </section>
  );
}
