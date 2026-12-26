import { useState } from 'react';
import type { InningsScoreboard, ScoreboardSnapshot } from '@krikbuzz/shared';

interface ScorecardTabProps {
  scoreboard: ScoreboardSnapshot | null;
}

function InningsTable({ inn }: { inn: InningsScoreboard }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl bg-slate-900/70 px-3.5 py-2.5">
        <div>
          <h3 className="text-sm font-bold text-white">
            {inn.battingTeam} Innings
          </h3>
          <p className="text-[11px] text-slate-400">
            Extras: {inn.extras.total} (w {inn.extras.wides}, nb {inn.extras.noBalls}, b {inn.extras.byes}, lb {inn.extras.legByes})
          </p>
        </div>
        <div className="text-right font-mono">
          <div className="text-lg font-extrabold text-white">
            {inn.runs}/{inn.wickets}
          </div>
          <div className="text-[11px] text-slate-400">{inn.overs} ov · RR {inn.runRate}</div>
        </div>
      </div>

      {/* Batting table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800/80">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-900/90 text-[10px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-3 py-2">Batter</th>
              <th className="px-2 py-2 text-right">R</th>
              <th className="px-2 py-2 text-right">B</th>
              <th className="px-2 py-2 text-right">4s</th>
              <th className="px-2 py-2 text-right">6s</th>
              <th className="px-3 py-2 text-right">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {inn.batters.map((b) => (
              <tr key={b.name} className={b.onStrike ? 'bg-emerald-500/5' : ''}>
                <td className="px-3 py-2">
                  <div className="font-semibold text-slate-100">
                    {b.name}
                    {b.onStrike ? <span className="ml-1 text-emerald-400">*</span> : null}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {b.out ? b.dismissal : 'not out'}
                  </div>
                </td>
                <td className="px-2 py-2 text-right font-mono font-bold text-white">{b.runs}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-300">{b.balls}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-300">{b.fours}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-300">{b.sixes}</td>
                <td className="px-3 py-2 text-right font-mono text-slate-300">{b.strikeRate}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Bowling table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800/80">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-900/90 text-[10px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-3 py-2">Bowler</th>
              <th className="px-2 py-2 text-right">O</th>
              <th className="px-2 py-2 text-right">M</th>
              <th className="px-2 py-2 text-right">R</th>
              <th className="px-2 py-2 text-right">W</th>
              <th className="px-3 py-2 text-right">ECO</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {inn.bowlers.map((bw) => (
              <tr key={bw.name}>
                <td className="px-3 py-2 font-semibold text-slate-100">{bw.name}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-300">{bw.overs}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-300">{bw.maidens}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-300">{bw.runs}</td>
                <td className="px-2 py-2 text-right font-mono font-bold text-rose-300">{bw.wickets}</td>
                <td className="px-3 py-2 text-right font-mono text-slate-300">{bw.economy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Fall of wickets */}
      {inn.fallOfWickets.length > 0 && (
        <div className="rounded-xl border border-slate-800/70 bg-slate-900/40 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Fall of Wickets
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-slate-300">
            {inn.fallOfWickets.map((f) => (
              <span key={f.wicketNumber} className="rounded-md bg-slate-800 px-2 py-0.5 font-mono">
                {f.runs}/{f.wicketNumber} ({f.playerOut}, {f.overs})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ScorecardTab({ scoreboard }: ScorecardTabProps) {
  const [selected, setSelected] = useState<1 | 2>(scoreboard?.currentInnings ?? 1);

  if (!scoreboard) {
    return <div className="p-6 text-center text-sm text-slate-400">Scorecard loading…</div>;
  }

  const showInn2 = selected === 2 && scoreboard.innings2;
  const inn = showInn2 ? scoreboard.innings2! : scoreboard.innings1;

  return (
    <div className="space-y-4 p-3.5 sm:p-4">
      {scoreboard.innings2 && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSelected(1)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              !showInn2
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {scoreboard.innings1.battingTeam} (1st)
          </button>
          <button
            type="button"
            onClick={() => setSelected(2)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              showInn2
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {scoreboard.innings2.battingTeam} (2nd)
          </button>
        </div>
      )}
      <InningsTable inn={inn} />
    </div>
  );
}
