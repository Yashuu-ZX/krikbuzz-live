import { useState } from 'react';
import { Pause, Play, RotateCcw, Shield, Zap } from 'lucide-react';
import { api, ApiError } from '../lib/api';

interface AdminBarProps {
  matchId: string;
  autoSimulate: boolean;
}

const OUTCOMES = ['0', '1', '2', '4', '6', 'W', 'WD', 'NB'] as const;

export function AdminBar({ matchId, autoSimulate }: AdminBarProps) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const run = async (payload: { action?: 'next' | 'pause' | 'resume' | 'reset'; outcome?: string }) => {
    setBusy(true);
    setNote(null);
    try {
      await api.simulate(matchId, payload);
    } catch (err) {
      setNote(err instanceof ApiError ? err.message : 'Admin action failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs">
      <div className="flex items-center gap-1.5 font-bold text-amber-300">
        <Shield className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Admin Simulator Controls</span>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {OUTCOMES.map((o) => (
          <button
            key={o}
            type="button"
            disabled={busy}
            onClick={() => void run({ outcome: o })}
            className={`rounded-md px-2 py-1 font-mono text-[11px] font-bold transition disabled:opacity-50 ${
              o === 'W'
                ? 'bg-rose-500 text-white hover:bg-rose-400'
                : o === '6'
                  ? 'bg-purple-500 text-white hover:bg-purple-400'
                  : o === '4'
                    ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                    : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            {o}
          </button>
        ))}

        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'next' })}
          className="ml-1 inline-flex items-center gap-1 rounded-md bg-cyan-500/20 px-2 py-1 font-semibold text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-50"
          title="Bowl random ball"
        >
          <Zap className="h-3 w-3" />
          Ball
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: autoSimulate ? 'pause' : 'resume' })}
          className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          {autoSimulate ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          {autoSimulate ? 'Pause' : 'Resume'}
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'reset' })}
          className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 font-semibold text-slate-300 hover:bg-rose-500/30 hover:text-rose-200 disabled:opacity-50"
          title="Start fresh match cycle"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
      </div>

      {note && <span className="text-[11px] text-rose-300">{note}</span>}
    </div>
  );
}
