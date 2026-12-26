import { Sparkles, X } from 'lucide-react';
import type { InningsSummary } from '@krikbuzz/shared';

interface SummaryModalProps {
  summary: InningsSummary;
  onClose: () => void;
}

export function SummaryModal({ summary, onClose }: SummaryModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="innings-summary-title"
    >
      <div className="stadium-card w-full max-w-md rounded-2xl p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id="innings-summary-title" className="text-base font-extrabold text-white">
                Innings {summary.innings} AI Wrap
              </h2>
              <p className="font-mono text-xs text-emerald-300">{summary.scoreLine}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close summary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-slate-200">{summary.summary}</p>

        <div className="mt-4 space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            3 Key Highlights
          </div>
          <ul className="space-y-1.5">
            {summary.highlights.map((h, i) => (
              <li
                key={i}
                className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs text-slate-200"
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 font-mono text-[10px] font-bold text-emerald-300">
                  {i + 1}
                </span>
                <span>{h}</span>
              </li>
            ))}
          </ul>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-xl bg-emerald-500 py-2 text-sm font-bold text-slate-950 transition hover:bg-emerald-400"
        >
          Back to live match
        </button>
      </div>
    </div>
  );
}
