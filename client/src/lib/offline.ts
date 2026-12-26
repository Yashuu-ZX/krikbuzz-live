import type { BallEvent, MatchSummary, ScoreboardSnapshot } from '@krikbuzz/shared';

export interface OfflineMatchSnapshot {
  match: MatchSummary | null;
  scoreboard: ScoreboardSnapshot | null;
  balls: BallEvent[];
  lastSeq: number;
  savedAt: string;
}

const KEY_PREFIX = 'krikbuzz_snapshot_';

/** Persist latest scoreboard + recent deliveries so the PWA works seamlessly offline. */
export function saveOfflineSnapshot(matchId: string, snap: OfflineMatchSnapshot): void {
  try {
    const compact: OfflineMatchSnapshot = {
      ...snap,
      // Keep latest 120 balls so localStorage stays lightweight & fast
      balls: snap.balls.slice(-120),
    };
    localStorage.setItem(`${KEY_PREFIX}${matchId}`, JSON.stringify(compact));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadOfflineSnapshot(matchId: string): OfflineMatchSnapshot | null {
  try {
    const raw = localStorage.getItem(`${KEY_PREFIX}${matchId}`);
    if (!raw) return null;
    return JSON.parse(raw) as OfflineMatchSnapshot;
  } catch {
    return null;
  }
}
