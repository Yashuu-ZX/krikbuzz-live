import { Sparkles } from 'lucide-react';
import { formatBallLabel, type BallEvent } from '@krikbuzz/shared';

interface BallFeedProps {
  balls: BallEvent[];
  loading: boolean;
}

function outcomeBadgeClass(ball: BallEvent): string {
  if (ball.isWicket) return 'bg-rose-500 text-white border-rose-400';
  if (ball.runsBat === 6) return 'bg-purple-500 text-white border-purple-400';
  if (ball.runsBat === 4) return 'bg-emerald-500 text-slate-950 border-emerald-300';
  if (ball.extraType === 'wide' || ball.extraType === 'no_ball') {
    return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  }
  if (ball.totalRuns === 0) return 'bg-slate-800 text-slate-400 border-slate-700';
  return 'bg-sky-500/20 text-sky-200 border-sky-500/30';
}

export function BallFeed({ balls, loading }: BallFeedProps) {
  if (loading && balls.length === 0) {
    return (
      <div className="space-y-2.5 p-4" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-xl bg-slate-800/60" />
        ))}
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-10 text-center text-sm text-slate-400">
        <p className="font-medium text-slate-300">Waiting for the next delivery…</p>
        <p className="mt-1 text-xs text-slate-500">
          Balls stream live over WebSocket every few seconds.
        </p>
      </div>
    );
  }

  // Show newest deliveries at the top
  const recent = [...balls].reverse().slice(0, 60);

  return (
    <div
      className="divide-y divide-slate-800/70"
      role="feed"
      aria-label="Ball-by-ball commentary feed"
    >
      {recent.map((ball, idx) => {
        const label = formatBallLabel(ball);
        const overDisp = `${ball.over - 1}.${ball.ballInOver}`;
        return (
          <article
            key={ball.seq}
            className={`px-3.5 py-3 transition hover:bg-slate-800/30 sm:px-4 ${
              idx === 0 ? 'animate-slide-in bg-slate-800/20' : ''
            }`}
          >
            <div className="flex items-start gap-3">
              {/* Over + outcome pill */}
              <div className="flex w-11 shrink-0 flex-col items-center gap-1 pt-0.5">
                <span className="font-mono text-[11px] font-semibold text-slate-400">
                  {overDisp}
                </span>
                <span
                  className={`flex h-7 min-w-[30px] items-center justify-center rounded-full border px-1.5 font-mono text-[11px] font-extrabold ${outcomeBadgeClass(ball)}`}
                >
                  {label}
                </span>
              </div>

              {/* Delivery details + AI Commentary */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                  <span className="font-semibold text-slate-200">
                    {ball.bowler} <span className="font-normal text-slate-500">to</span> {ball.batter}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    INN {ball.innings} · #{ball.seq}
                  </span>
                </div>

                <p className="mt-1 text-sm leading-snug text-slate-300">
                  {ball.commentary ? (
                    ball.commentary
                  ) : (
                    <span className="text-slate-500 italic">Generating AI commentary…</span>
                  )}
                </p>

                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                  <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 font-medium text-emerald-300">
                    <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                    {ball.commentarySource === 'llm' ? 'AI' : 'Grounded'} commentary
                  </span>
                  {ball.isWicket && (
                    <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-semibold text-rose-300 uppercase">
                      {ball.wicketType ?? 'OUT'}
                    </span>
                  )}
                  {ball.extraType && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-300 uppercase">
                      {ball.extraType.replace('_', ' ')}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
