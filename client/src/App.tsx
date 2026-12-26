import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  MessageSquare,
  Sparkles,
  Target,
  WifiOff,
} from 'lucide-react';
import type {
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchSummary,
  PredictionRecord,
  PublicUser,
  ScoreboardSnapshot,
  ServerWsMessage,
} from '@krikbuzz/shared';
import { AdminBar } from './components/AdminBar';
import { AskMatch } from './components/AskMatch';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { FanChat } from './components/FanChat';
import { Header } from './components/Header';
import { Predictions } from './components/Predictions';
import { Scoreboard } from './components/Scoreboard';
import { ScorecardTab } from './components/ScorecardTab';
import { SummaryModal } from './components/SummaryModal';
import { api, clearAuthSession, getStoredToken, getStoredUser } from './lib/api';
import { enableWicketNotifications, showLocalWicketNotification } from './lib/notifications';
import { loadOfflineSnapshot, saveOfflineSnapshot } from './lib/offline';
import { MatchWsClient, type WsConnectionState } from './lib/ws';

type MobileTab = 'feed' | 'scorecard' | 'predict' | 'chat' | 'ask';
type SideTab = 'chat' | 'predict' | 'ask';

const MATCH_ID = 'demo';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function App() {
  const [user, setUser] = useState<PublicUser | null>(() => getStoredUser());
  const [showAuth, setShowAuth] = useState(false);

  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [scoreboard, setScoreboard] = useState<ScoreboardSnapshot | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [activeSummary, setActiveSummary] = useState<InningsSummary | null>(null);
  const [latestSummary, setLatestSummary] = useState<InningsSummary | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offlineTime, setOfflineTime] = useState<string | null>(null);

  const [wsState, setWsState] = useState<WsConnectionState>('connecting');
  const [wsDetail, setWsDetail] = useState<string | undefined>(undefined);
  const [replayNotice, setReplayNotice] = useState<string | null>(null);
  const [flashBanner, setFlashBanner] = useState<{ label: string; tone: 'wicket' | 'six' | 'four' } | null>(null);

  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');
  const [sideTab, setSideTab] = useState<SideTab>('predict');
  const [centerTab, setCenterTab] = useState<'feed' | 'scorecard'>('feed');

  const [notificationsEnabled, setNotificationsEnabled] = useState(
    () => typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
  );
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const wsRef = useRef<MatchWsClient | null>(null);
  const ballsRef = useRef<BallEvent[]>([]);
  const notifRef = useRef(notificationsEnabled);
  notifRef.current = notificationsEnabled;

  // Keep offline cache updated whenever live match state advances
  useEffect(() => {
    ballsRef.current = balls;
    if (scoreboard && match) {
      saveOfflineSnapshot(MATCH_ID, {
        match,
        scoreboard,
        balls,
        lastSeq: scoreboard.lastSeq,
        savedAt: new Date().toISOString(),
      });
    }
  }, [balls, scoreboard, match]);

  // Listen for PWA install prompt
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Validate stored token on mount
  useEffect(() => {
    if (!getStoredToken()) return;
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => {
        clearAuthSession();
        setUser(null);
      });
  }, []);

  // Load user's predictions when auth state changes
  useEffect(() => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    api
      .getMyPredictions(MATCH_ID)
      .then((res) => setMyPredictions(res.predictions))
      .catch(() => {});
  }, [user]);

  const triggerFlash = useCallback((ball: BallEvent) => {
    if (ball.isWicket) {
      setFlashBanner({
        label: `WICKET! ${ball.playerOut ?? ball.batter} OUT`,
        tone: 'wicket',
      });
      if (notifRef.current) {
        void showLocalWicketNotification(
          `WICKET! ${ball.battingTeam} lose ${ball.playerOut ?? ball.batter}`,
          `${ball.bowler} strikes (${ball.wicketType ?? 'out'}) at ${ball.over - 1}.${ball.ballInOver}`,
          `wicket-${ball.seq}`
        );
      }
      window.setTimeout(() => setFlashBanner(null), 4000);
    } else if (ball.runsBat === 6) {
      setFlashBanner({ label: `MASSIVE SIX! ${ball.batter}`, tone: 'six' });
      window.setTimeout(() => setFlashBanner(null), 3000);
    } else if (ball.runsBat === 4) {
      setFlashBanner({ label: `FOUR! ${ball.batter}`, tone: 'four' });
      window.setTimeout(() => setFlashBanner(null), 2200);
    }
  }, []);

  const handleWsMessage = useCallback(
    (msg: ServerWsMessage) => {
      switch (msg.type) {
        case 'snapshot': {
          setScoreboard(msg.scoreboard);
          setOfflineTime(null);
          setMatch((prev) =>
            prev
              ? {
                  ...prev,
                  status: msg.status,
                  lastSeq: msg.lastSeq,
                  cycle: msg.scoreboard.cycle,
                  currentInnings: msg.scoreboard.currentInnings,
                  target: msg.scoreboard.target,
                }
              : prev
          );
          break;
        }
        case 'ball': {
          setScoreboard(msg.scoreboard);
          setOfflineTime(null);
          setMatch((prev) =>
            prev
              ? {
                  ...prev,
                  status: msg.scoreboard.status,
                  lastSeq: msg.seq,
                  cycle: msg.scoreboard.cycle,
                  currentInnings: msg.scoreboard.currentInnings,
                  target: msg.scoreboard.target,
                }
              : prev
          );

          setBalls((prev) => {
            // If a new match cycle started, replace previous cycle balls cleanly
            const sameCycle =
              prev.length > 0 && prev[0].cycle !== msg.ball.cycle ? [] : prev;
            if (sameCycle.some((b) => b.seq === msg.ball.seq)) return sameCycle;
            return [...sameCycle, msg.ball].sort((a, b) => a.seq - b.seq);
          });

          if (!msg.replayed) {
            triggerFlash(msg.ball);
          }
          break;
        }
        case 'replay_complete': {
          if (msg.replayedCount > 0) {
            setReplayNotice(`Caught up ${msg.replayedCount} missed ball${msg.replayedCount === 1 ? '' : 's'}!`);
            window.setTimeout(() => setReplayNotice(null), 3500);
          }
          break;
        }
        case 'commentary': {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq
                ? { ...b, commentary: msg.commentary, commentarySource: msg.source }
                : b
            )
          );
          break;
        }
        case 'chat': {
          setChat((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            return [...prev.slice(-99), msg.message];
          });
          break;
        }
        case 'leaderboard': {
          setLeaderboard(msg.entries);
          // Refresh personal prediction statuses after an over is scored
          if (getStoredToken()) {
            api
              .getMyPredictions(MATCH_ID)
              .then((res) => setMyPredictions(res.predictions))
              .catch(() => {});
          }
          break;
        }
        case 'innings_summary': {
          setLatestSummary(msg.summary);
          setActiveSummary(msg.summary);
          break;
        }
        case 'match_status': {
          setMatch((prev) =>
            prev
              ? {
                  ...prev,
                  status: msg.status,
                  cycle: msg.cycle,
                  autoSimulate: msg.autoSimulate,
                }
              : prev
          );
          if (msg.cycle && ballsRef.current.length > 0 && ballsRef.current[0].cycle !== msg.cycle) {
            setBalls([]);
          }
          break;
        }
        default:
          break;
      }
    },
    [triggerFlash]
  );

  // Hydrate initial state + connect WebSocket with seq cursor
  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      setLoading(true);
      setLoadError(null);

      try {
        const [matchRes, ballsRes, chatRes, lbRes, sumRes] = await Promise.all([
          api.getMatch(MATCH_ID),
          api.getBallsSince(MATCH_ID, 0),
          api.getChat(MATCH_ID),
          api.getLeaderboard(MATCH_ID),
          api.getSummaries(MATCH_ID),
        ]);

        if (cancelled) return;

        const cycleBalls = ballsRes.balls.filter((b) => b.cycle === matchRes.match.cycle);
        setMatch(matchRes.match);
        setScoreboard(matchRes.match.scoreboard ?? null);
        setBalls(cycleBalls);
        setChat(chatRes.messages);
        setLeaderboard(lbRes.leaderboard);
        if (sumRes.summaries.length > 0) {
          setLatestSummary(sumRes.summaries[sumRes.summaries.length - 1]);
        }
        setOfflineTime(null);
        setLoading(false);

        const client = new MatchWsClient(
          MATCH_ID,
          ballsRes.lastSeq,
          handleWsMessage,
          (state, detail) => {
            setWsState(state);
            setWsDetail(detail);
          }
        );
        wsRef.current = client;
        client.connect();
      } catch {
        if (cancelled) return;
        // Offline PWA fallback: hydrate last cached scoreboard snapshot
        const cached = loadOfflineSnapshot(MATCH_ID);
        if (cached && cached.scoreboard) {
          setMatch(cached.match);
          setScoreboard(cached.scoreboard);
          setBalls(cached.balls);
          setOfflineTime(cached.savedAt);
          setWsState('offline');
          setLoading(false);
        } else {
          setLoadError('Could not connect to Krikbuzz Live server. Please try again.');
          setLoading(false);
        }
      }
    };

    void bootstrap();

    const onOnline = () => {
      wsRef.current?.handleOnline();
      setOfflineTime(null);
    };
    const onOffline = () => {
      wsRef.current?.handleOffline();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      wsRef.current?.disconnect();
      wsRef.current = null;
    };
  }, [handleWsMessage]);

  const latestBall = useMemo(
    () => (balls.length > 0 ? balls[balls.length - 1] : null),
    [balls]
  );

  const handleToggleNotifications = async () => {
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      return;
    }
    const res = await enableWicketNotifications(MATCH_ID);
    setNotificationsEnabled(res.ok);
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') setInstallPrompt(null);
  };

  const handleLogout = () => {
    clearAuthSession();
    setUser(null);
  };

  return (
    <div className="min-h-dvh pb-20 lg:pb-8">
      <Header
        wsState={wsState}
        wsDetail={wsDetail}
        user={user}
        notificationsEnabled={notificationsEnabled}
        onToggleNotifications={() => void handleToggleNotifications()}
        onOpenAuth={() => setShowAuth(true)}
        onLogout={handleLogout}
        canInstallPwa={Boolean(installPrompt)}
        onInstallPwa={() => void handleInstallPwa()}
      />

      <main className="mx-auto max-w-7xl space-y-4 px-3 pt-4 sm:px-5">
        {/* Offline Banner */}
        {(wsState === 'offline' || offlineTime) && (
          <div
            className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200"
            role="status"
          >
            <WifiOff className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              You&apos;re offline — showing cached scorecard
              {offlineTime ? ` from ${new Date(offlineTime).toLocaleTimeString()}` : ''}. Live
              updates will catch up automatically when you reconnect.
            </span>
          </div>
        )}

        {/* Replay Caught-up Toast */}
        {replayNotice && (
          <div
            className="animate-slide-in rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-center text-xs font-semibold text-emerald-200"
            role="status"
          >
            {replayNotice}
          </div>
        )}

        {/* Load Error State */}
        {loadError && (
          <div
            className="stadium-card flex flex-col items-center gap-3 rounded-2xl p-8 text-center"
            role="alert"
          >
            <p className="text-sm font-semibold text-rose-300">{loadError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
            >
              Retry Connection
            </button>
          </div>
        )}

        {/* Hero Live Scoreboard */}
        {!loadError && (
          <Scoreboard
            match={match}
            scoreboard={scoreboard}
            latestBall={latestBall}
            flashBanner={flashBanner}
            offlineSnapshotTime={offlineTime}
          />
        )}

        {/* Admin Simulator Bar (visible ONLY to admins) */}
        {user?.role === 'admin' && match && (
          <AdminBar matchId={MATCH_ID} autoSimulate={match.autoSimulate} />
        )}

        {/* Latest AI Innings Summary chip (G2) */}
        {latestSummary && (
          <button
            type="button"
            onClick={() => setActiveSummary(latestSummary)}
            className="flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-left text-xs text-emerald-100 transition hover:bg-emerald-500/15"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span className="truncate">
                <strong>Innings {latestSummary.innings} Wrap:</strong> {latestSummary.summary}
              </span>
            </span>
            <span className="shrink-0 font-semibold text-emerald-300">View 3 highlights →</span>
          </button>
        )}

        {/* DESKTOP BROADCAST LAYOUT (lg+) */}
        {!loadError && (
          <div className="hidden gap-4 lg:grid lg:grid-cols-12">
            {/* Left/Center: Ball Feed & Full Scorecard */}
            <section className="stadium-card col-span-7 overflow-hidden rounded-2xl">
              <div className="flex items-center gap-1 border-b border-slate-800/80 p-2" role="tablist" aria-label="Match views">
                <button
                  type="button"
                  role="tab"
                  aria-selected={centerTab === 'feed'}
                  onClick={() => setCenterTab('feed')}
                  className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    centerTab === 'feed'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  Ball-by-Ball
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={centerTab === 'scorecard'}
                  onClick={() => setCenterTab('scorecard')}
                  className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    centerTab === 'scorecard'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Scorecard
                </button>
              </div>
              <div className="max-h-[580px] overflow-y-auto scrollbar-thin">
                {centerTab === 'feed' ? (
                  <BallFeed balls={balls} loading={loading} />
                ) : (
                  <ScorecardTab scoreboard={scoreboard} />
                )}
              </div>
            </section>

            {/* Right: Predictions / Fan Chat / Ask the Match */}
            <aside className="stadium-card col-span-5 overflow-hidden rounded-2xl">
              <div className="grid grid-cols-3 gap-1 border-b border-slate-800/80 p-2" role="tablist" aria-label="Interactive panels">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'predict'}
                  onClick={() => setSideTab('predict')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-bold transition ${
                    sideTab === 'predict'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Target className="h-3.5 w-3.5" aria-hidden="true" />
                  Predict
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'chat'}
                  onClick={() => setSideTab('chat')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-bold transition ${
                    sideTab === 'chat'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  Chat
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'ask'}
                  onClick={() => setSideTab('ask')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-bold transition ${
                    sideTab === 'ask'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Ask AI
                </button>
              </div>

              {sideTab === 'predict' && (
                <div className="max-h-[580px] overflow-y-auto scrollbar-thin">
                  <Predictions
                    matchId={MATCH_ID}
                    user={user}
                    scoreboard={scoreboard}
                    myPredictions={myPredictions}
                    leaderboard={leaderboard}
                    onSubmitted={(pred) => setMyPredictions((prev) => [pred, ...prev])}
                    onRequireAuth={() => setShowAuth(true)}
                  />
                </div>
              )}
              {sideTab === 'chat' && (
                <FanChat
                  matchId={MATCH_ID}
                  user={user}
                  messages={chat}
                  onSent={(msg) =>
                    setChat((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
                  }
                  onRequireAuth={() => setShowAuth(true)}
                />
              )}
              {sideTab === 'ask' && <AskMatch matchId={MATCH_ID} />}
            </aside>
          </div>
        )}

        {/* MOBILE SINGLE-PANEL CONTENT (< lg) */}
        {!loadError && (
          <section className="stadium-card overflow-hidden rounded-2xl lg:hidden">
            {mobileTab === 'feed' && <BallFeed balls={balls} loading={loading} />}
            {mobileTab === 'scorecard' && <ScorecardTab scoreboard={scoreboard} />}
            {mobileTab === 'predict' && (
              <Predictions
                matchId={MATCH_ID}
                user={user}
                scoreboard={scoreboard}
                myPredictions={myPredictions}
                leaderboard={leaderboard}
                onSubmitted={(pred) => setMyPredictions((prev) => [pred, ...prev])}
                onRequireAuth={() => setShowAuth(true)}
              />
            )}
            {mobileTab === 'chat' && (
              <FanChat
                matchId={MATCH_ID}
                user={user}
                messages={chat}
                onSent={(msg) =>
                  setChat((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
                }
                onRequireAuth={() => setShowAuth(true)}
              />
            )}
            {mobileTab === 'ask' && <AskMatch matchId={MATCH_ID} />}
          </section>
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-slate-800/90 bg-pitch-950/95 backdrop-blur-md lg:hidden"
        aria-label="Mobile navigation"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5">
          {(
            [
              { id: 'feed', label: 'Live', icon: Activity },
              { id: 'scorecard', label: 'Card', icon: BarChart3 },
              { id: 'predict', label: 'Predict', icon: Target },
              { id: 'chat', label: 'Chat', icon: MessageSquare },
              { id: 'ask', label: 'Ask AI', icon: Sparkles },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = mobileTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setMobileTab(id)}
                className={`flex flex-col items-center gap-0.5 py-2 text-[10px] font-semibold transition ${
                  active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals */}
      {showAuth && (
        <AuthModal onClose={() => setShowAuth(false)} onAuthenticated={(u) => setUser(u)} />
      )}
      {activeSummary && (
        <SummaryModal summary={activeSummary} onClose={() => setActiveSummary(null)} />
      )}
    </div>
  );
}
