import { Bell, BellOff, Download, LogOut, Radio, Shield, User, Wifi, WifiOff } from 'lucide-react';
import type { PublicUser } from '@krikbuzz/shared';
import type { WsConnectionState } from '../lib/ws';

interface HeaderProps {
  wsState: WsConnectionState;
  wsDetail?: string;
  user: PublicUser | null;
  notificationsEnabled: boolean;
  onToggleNotifications: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
}

export function Header({
  wsState,
  wsDetail,
  user,
  notificationsEnabled,
  onToggleNotifications,
  onOpenAuth,
  onLogout,
  canInstallPwa,
  onInstallPwa,
}: HeaderProps) {
  const badgeConfig: Record<WsConnectionState, { label: string; dot: string; text: string; bg: string; icon: typeof Wifi }> = {
    live: {
      label: 'LIVE',
      dot: 'bg-emerald-400 animate-pulse-glow',
      text: 'text-emerald-300',
      bg: 'bg-emerald-500/10 border-emerald-500/30',
      icon: Wifi,
    },
    connecting: {
      label: 'SYNCING',
      dot: 'bg-amber-400 animate-pulse',
      text: 'text-amber-300',
      bg: 'bg-amber-500/10 border-amber-500/30',
      icon: Wifi,
    },
    reconnecting: {
      label: 'RECONNECTING',
      dot: 'bg-amber-400 animate-pulse',
      text: 'text-amber-300',
      bg: 'bg-amber-500/10 border-amber-500/30',
      icon: Wifi,
    },
    offline: {
      label: 'OFFLINE',
      dot: 'bg-rose-400',
      text: 'text-rose-300',
      bg: 'bg-rose-500/10 border-rose-500/30',
      icon: WifiOff,
    },
  };

  const status = badgeConfig[wsState];

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-pitch-950/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
        {/* Brand */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-600 shadow-lg shadow-emerald-950/50">
            <Radio className="h-5 w-5 text-white" aria-hidden="true" />
          </div>
          <div className="min-w-0 leading-tight">
            <h1 className="truncate text-base font-extrabold tracking-tight text-white sm:text-lg">
              Krikbuzz <span className="text-emerald-400">Live</span>
            </h1>
            <p className="hidden truncate text-[11px] text-slate-400 sm:block">
              Real-time cricket match centre · AI commentary
            </p>
          </div>
        </div>

        {/* Status + Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <div
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${status.bg} ${status.text}`}
            role="status"
            aria-live="polite"
            title={wsDetail || status.label}
          >
            <span className={`h-2 w-2 rounded-full ${status.dot}`} aria-hidden="true" />
            <span>{status.label}</span>
          </div>

          {canInstallPwa && (
            <button
              type="button"
              onClick={onInstallPwa}
              className="hidden items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/20 sm:flex"
              aria-label="Install Krikbuzz Live app"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Install</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleNotifications}
            className={`flex h-8 w-8 items-center justify-center rounded-lg border transition ${
              notificationsEnabled
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-900/70 text-slate-400 hover:text-slate-200'
            }`}
            aria-label={notificationsEnabled ? 'Disable wicket notifications' : 'Enable wicket push notifications'}
            title={notificationsEnabled ? 'Wicket alerts ON' : 'Enable wicket push alerts'}
          >
            {notificationsEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
          </button>

          {user ? (
            <div className="flex items-center gap-1.5">
              <div className="hidden items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 py-1 text-xs sm:flex">
                {user.role === 'admin' ? (
                  <Shield className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                ) : (
                  <User className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                )}
                <span className="max-w-[110px] truncate font-medium text-slate-200">{user.name}</span>
                {user.role === 'admin' && (
                  <span className="rounded bg-amber-500/20 px-1 text-[10px] font-bold uppercase text-amber-300">
                    Admin
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="flex h-8 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-2 text-xs text-slate-300 transition hover:border-rose-500/40 hover:text-rose-300"
                aria-label="Log out"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Exit</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
            >
              Log in
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
