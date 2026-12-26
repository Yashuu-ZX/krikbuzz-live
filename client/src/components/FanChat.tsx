import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { ChatMessage, PublicUser } from '@krikbuzz/shared';
import { api, ApiError } from '../lib/api';

interface FanChatProps {
  matchId: string;
  user: PublicUser | null;
  messages: ChatMessage[];
  onSent: (msg: ChatMessage) => void;
  onRequireAuth: () => void;
}

export function FanChat({ matchId, user, messages, onSent, onRequireAuth }: FanChatProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ text: string; kind: 'moderation' | 'ratelimit' | 'general' } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setError(null);
    setSending(true);
    try {
      const { message } = await api.sendChat(matchId, trimmed);
      onSent(message);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError({ text: err.message, kind: 'moderation' });
        } else if (err.status === 429) {
          setError({ text: err.message, kind: 'ratelimit' });
        } else {
          setError({ text: err.message, kind: 'general' });
        }
      } else {
        setError({ text: 'Unable to send message right now.', kind: 'general' });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-[440px] flex-col lg:h-[520px]">
      <div className="flex items-center justify-between border-b border-slate-800/80 px-3.5 py-2 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          AI moderation active
        </span>
        <span>Limit: 5 msgs / 10s</span>
      </div>

      {/* Messages */}
      <div
        className="flex-1 space-y-2 overflow-y-auto px-3.5 py-3 scrollbar-thin"
        role="log"
        aria-live="polite"
        aria-label="Fan chat messages"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-500">
            <p className="font-medium text-slate-400">Quiet in the stands!</p>
            <p className="mt-1">Drop the first cheer for your team.</p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMe = msg.userId === user?.id;
            return (
              <div
                key={msg.id}
                className={`animate-slide-in rounded-xl px-3 py-2 text-xs ${
                  isMe
                    ? 'ml-6 border border-emerald-500/30 bg-emerald-500/10'
                    : 'mr-4 bg-slate-800/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-200">
                    {msg.userName}
                    {msg.role === 'admin' && (
                      <span className="ml-1.5 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] uppercase text-amber-300">
                        Admin
                      </span>
                    )}
                  </span>
                  <time className="text-[10px] text-slate-500">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                </div>
                <p className="mt-0.5 break-words text-sm text-slate-100">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Moderation / Rate limit alert */}
      {error && (
        <div
          className={`mx-3 mb-2 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs ${
            error.kind === 'moderation'
              ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
              : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
          }`}
          role="alert"
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {error.kind === 'moderation' && <strong>Blocked (HTTP 422): </strong>}
            {error.text}
          </span>
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex items-center gap-2 border-t border-slate-800/80 p-3"
      >
        <label htmlFor="fan-chat-input" className="sr-only">
          Send a chat message
        </label>
        <input
          id="fan-chat-input"
          type="text"
          value={text}
          maxLength={280}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Cheer your team…' : 'Log in to join fan chat'}
          className="flex-1 rounded-xl border border-slate-700 bg-slate-900/90 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending || (Boolean(user) && !text.trim())}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          aria-label="Send message"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
