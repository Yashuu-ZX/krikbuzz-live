import { useRef, useState, type FormEvent } from 'react';
import { Mic, MicOff, Send, ShieldCheck, Sparkles, Volume2, VolumeX } from 'lucide-react';
import type { AskResponse } from '@krikbuzz/shared';
import { api, ApiError } from '../lib/api';

interface AskMatchProps {
  matchId: string;
}

interface QaItem {
  id: string;
  question: string;
  response: AskResponse;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who took the most wickets?',
  'What is the current run rate?',
  'How many extras so far?',
  "What is Kohli's salary?", // Demonstrates refusal guardrail!
];

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function AskMatch({ matchId }: AskMatchProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const voiceSupported = Boolean(getSpeechRecognitionCtor());

  const speak = (text: string) => {
    if (!speakReplies || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore synthesis errors
    }
  };

  const ask = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setError(null);
    setLoading(true);
    try {
      const response = await api.askMatch(matchId, trimmed);
      setHistory((prev) => [
        { id: `${Date.now()}-${prev.length}`, question: trimmed, response },
        ...prev,
      ]);
      setQuestion('');
      speak(response.answer);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not ask the match right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  // Bonus: Voice "Ask the match" using browser Web Speech API
  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setQuestion(transcript);
          void ask(transcript);
        }
      };
      rec.onerror = () => {
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
      };
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setError('Unable to start microphone. Check browser permissions.');
    }
  };

  return (
    <div className="space-y-3 p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Grounded strictly in stored ball data</span>
        </div>
        <button
          type="button"
          onClick={() => setSpeakReplies((v) => !v)}
          className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
            speakReplies
              ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
              : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
          }`}
          aria-pressed={speakReplies}
          title="Read answers aloud"
        >
          {speakReplies ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
          <span>Read</span>
        </button>
      </div>

      {/* Suggested questions */}
      <div className="flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={loading}
            onClick={() => void ask(s)}
            className="rounded-full border border-slate-700/90 bg-slate-900/70 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-emerald-400/50 hover:text-emerald-200 disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      {/* Ask Form + Voice Mic Button (Bonus) */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-match-input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder='Ask: "Who is the top scorer?"'
          className="flex-1 rounded-xl border border-slate-700 bg-slate-900/90 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
        />
        {voiceSupported && (
          <button
            type="button"
            onClick={toggleVoice}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition ${
              listening
                ? 'animate-pulse border-rose-400 bg-rose-500 text-white'
                : 'border-slate-700 bg-slate-800 text-cyan-300 hover:border-cyan-400'
            }`}
            aria-label={listening ? 'Stop voice input' : 'Ask using voice'}
            title={listening ? 'Listening… click to stop' : 'Voice Ask the match'}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
        )}
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          aria-label="Submit question"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>

      {error && (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300" role="alert">
          {error}
        </p>
      )}

      {loading && (
        <div className="flex items-center gap-2 rounded-xl bg-slate-900/60 px-3 py-2.5 text-xs text-slate-400">
          <Sparkles className="h-3.5 w-3.5 animate-spin text-emerald-400" aria-hidden="true" />
          <span>Verifying stats from recorded deliveries…</span>
        </div>
      )}

      {/* Answers */}
      <div className="space-y-2.5 max-h-[340px] overflow-y-auto scrollbar-thin pr-0.5">
        {history.length === 0 && !loading ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-500">
            Ask anything about the live score, top batters, bowlers, extras, partnerships, or any
            over. Out-of-scope questions are honestly refused — zero invented numbers!
          </div>
        ) : (
          history.map((item) => (
            <article
              key={item.id}
              className="animate-slide-in rounded-xl border border-slate-800/90 bg-slate-900/70 p-3 text-xs"
            >
              <p className="font-semibold text-slate-300">Q: {item.question}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-white">{item.response.answer}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                {item.response.refused ? (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-300">
                    Refused (out of data scope)
                  </span>
                ) : (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-300">
                    Verified · Zero hallucination
                  </span>
                )}
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-400">
                  {item.response.source === 'llm' ? 'LLM + Numeric Guard' : 'Deterministic Engine'}
                </span>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
