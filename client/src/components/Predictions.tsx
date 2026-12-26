import { useState } from 'react';
import { Award, CheckCircle2, Lock, Target, Trophy } from 'lucide-react';
import {
  PREDICTION_BUCKETS,
  type LeaderboardEntry,
  type PredictionBucket,
  type PredictionRecord,
  type PublicUser,
  type ScoreboardSnapshot,
} from '@krikbuzz/shared';
import { api, ApiError } from '../lib/api';

interface PredictionsProps {
  matchId: string;
  user: PublicUser | null;
  scoreboard: ScoreboardSnapshot | null;
  myPredictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  onSubmitted: (pred: PredictionRecord) => void;
  onRequireAuth: () => void;
}

const BUCKET_META: Record<PredictionBucket, { label: string; sub: string }> = {
  '0-5': { label: '0–5 runs', sub: 'Tight over' },
  '6-10': { label: '6–10 runs', sub: 'Steady over' },
  '11+': { label: '11+ runs', sub: 'Big over' },
};

export function Predictions({
  matchId,
  user,
  scoreboard,
  myPredictions,
  leaderboard,
  onSubmitted,
  onRequireAuth,
}: PredictionsProps) {
  const [submitting, setSubmitting] = useState<PredictionBucket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const active = scoreboard?.active;
  const currentInnings: 1 | 2 = scoreboard?.currentInnings ?? 1;
  const nextOpenOver = active
    ? active.currentOverStarted
      ? active.currentOverNumber + 1
      : active.currentOverNumber
    : 1;
  const canPredictOver = scoreboard ? nextOpenOver <= scoreboard.totalOvers && scoreboard.status !== 'completed' : false;

  const existingForNext = myPredictions.find(
    (p) =>
      p.cycle === (scoreboard?.cycle ?? 1) &&
      p.innings === currentInnings &&
      p.over === nextOpenOver
  );

  const handlePredict = async (bucket: PredictionBucket) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setError(null);
    setSuccess(null);
    setSubmitting(bucket);
    try {
      const { prediction } = await api.submitPrediction(matchId, {
        innings: currentInnings,
        over: nextOpenOver,
        bucket,
      });
      onSubmitted(prediction);
      setSuccess(`Locked ${bucket} for Over ${nextOpenOver}!`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to submit prediction.');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="space-y-4 p-3.5 sm:p-4">
      {/* Next over prediction card */}
      <div className="rounded-xl border border-slate-700/80 bg-slate-900/70 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h3 className="text-sm font-bold text-white">
              Predict Over {canPredictOver ? nextOpenOver : '—'}
            </h3>
          </div>
          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
            INN {currentInnings}
          </span>
        </div>

        <p className="mt-1 text-xs text-slate-400">
          Exact bucket: <strong className="text-emerald-300">+10 pts</strong> · Adjacent:{' '}
          <strong className="text-cyan-300">+3 pts</strong>. Locks on the first ball of the over.
        </p>

        {!canPredictOver ? (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-slate-800/80 px-3 py-2 text-xs text-slate-400">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Innings wrapping up — next over opens momentarily.</span>
          </div>
        ) : existingForNext ? (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>
              Your prediction for Over {nextOpenOver}: <strong>{existingForNext.bucket}</strong> runs
              (locked in!).
            </span>
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-3 gap-2">
            {PREDICTION_BUCKETS.map((bucket) => (
              <button
                key={bucket}
                type="button"
                disabled={submitting !== null}
                onClick={() => void handlePredict(bucket)}
                className="flex flex-col items-center rounded-xl border border-slate-700 bg-slate-800/70 px-2 py-2.5 text-center transition hover:border-emerald-400/60 hover:bg-emerald-500/15 disabled:opacity-50"
              >
                <span className="font-mono text-sm font-extrabold text-white">
                  {submitting === bucket ? '…' : BUCKET_META[bucket].label}
                </span>
                <span className="mt-0.5 text-[10px] text-slate-400">{BUCKET_META[bucket].sub}</span>
              </button>
            ))}
          </div>
        )}

        {error && (
          <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300" role="alert">
            {error}
          </p>
        )}
        {success && (
          <p className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-300" role="status">
            {success}
          </p>
        )}

        {!user && (
          <p className="mt-2 text-[11px] text-slate-500">
            Log in as a fan to lock your prediction and climb the leaderboard.
          </p>
        )}
      </div>

      {/* Live Leaderboard */}
      <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h3 className="text-sm font-bold text-white">Live Leaderboard</h3>
          </div>
          <span className="text-[10px] text-slate-500">Updated after every over</span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="mt-3 text-center text-xs text-slate-500 py-4">
            No scored predictions yet. Be the first on the board!
          </p>
        ) : (
          <ol className="mt-3 space-y-1.5">
            {leaderboard.slice(0, 10).map((entry) => (
              <li
                key={entry.userId}
                className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-xs ${
                  entry.userId === user?.id
                    ? 'border border-emerald-500/40 bg-emerald-500/10'
                    : 'bg-slate-800/50'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                      entry.rank === 1
                        ? 'bg-amber-400 text-slate-950'
                        : entry.rank === 2
                          ? 'bg-slate-300 text-slate-950'
                          : entry.rank === 3
                            ? 'bg-orange-400 text-slate-950'
                            : 'bg-slate-700 text-slate-200'
                    }`}
                  >
                    {entry.rank}
                  </span>
                  <span className="truncate font-semibold text-slate-100">{entry.userName}</span>
                </div>
                <div className="flex items-center gap-2.5 font-mono">
                  <span className="text-[10px] text-slate-400">
                    {entry.exactHits}✓ {entry.adjacentHits}~
                  </span>
                  <span className="font-extrabold text-emerald-300">{entry.totalPoints} pts</span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* My recent predictions */}
      {user && myPredictions.length > 0 && (
        <div className="rounded-xl border border-slate-800/70 bg-slate-900/40 p-3.5">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              My Predictions
            </h3>
          </div>
          <ul className="mt-2 space-y-1.5 text-xs">
            {myPredictions.slice(0, 6).map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between rounded-lg bg-slate-800/40 px-2.5 py-1.5"
              >
                <span className="text-slate-300">
                  Inn {p.innings} · Over {p.over}{' '}
                  <strong className="font-mono text-white">({p.bucket})</strong>
                </span>
                {p.scored ? (
                  <span
                    className={`font-mono font-bold ${
                      p.points === 10
                        ? 'text-emerald-400'
                        : p.points === 3
                          ? 'text-cyan-300'
                          : 'text-slate-500'
                    }`}
                  >
                    {p.actualRuns}r · +{p.points}
                  </span>
                ) : (
                  <span className="text-[10px] text-amber-300">Pending</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
