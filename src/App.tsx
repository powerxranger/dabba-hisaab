import { useCallback, useEffect, useRef, useState } from 'react';
import type { DashboardData, Stage, Suggestion } from '../shared/types';
import { apiDashboard, ApiError, apiReset, apiTurn } from './api';
import { greetingMessage, newId, newSessionId, type ChatMessage } from './chat';
import { AddCustomerModal } from './components/AddCustomerModal';
import { CustomersSection } from './components/CustomersSection';
import { Dashboard } from './components/Dashboard';
import { CalendarIcon, RefreshIcon, TiffinMark } from './components/Icons';
import { VoicePanel } from './components/VoicePanel';
import { COPY, copyFor, type Lang } from './copy';
import { useSpeech } from './hooks/useSpeech';

function initialLang(): Lang {
  try {
    return localStorage.getItem('dh-lang') === 'en' ? 'en' : 'hi';
  } catch {
    return 'hi';
  }
}

function errorReply(err: unknown): { hi: string; en: string } {
  if (err instanceof ApiError) {
    if (err.status === 429 || err.code === 'rate_limited') return { hi: COPY.hi.errorRate, en: COPY.en.errorRate };
    if (err.status === 0 || err.code === 'network') return { hi: COPY.hi.errorNetwork, en: COPY.en.errorNetwork };
  }
  return { hi: COPY.hi.errorGeneric, en: COPY.en.errorGeneric };
}

export default function App() {
  const [lang, setLang] = useState<Lang>(initialLang);
  const copy = copyFor(lang);

  const [sessionId, setSessionId] = useState<string>(() => newSessionId());
  const [messages, setMessages] = useState<ChatMessage[]>(() => [greetingMessage()]);
  const [stage, setStage] = useState<Stage>('idle');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [dashLoading, setDashLoading] = useState(true);
  const [dashError, setDashError] = useState(false);
  const dashLoadingRef = useRef(false);

  const [ttsMuted, setTtsMuted] = useState(false);
  const ttsMutedRef = useRef(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [resetArmed, setResetArmed] = useState(false);
  const resetTimerRef = useRef<number | null>(null);
  const [toast, setToast] = useState<{ id: string; text: string } | null>(null);

  const refreshDashboard = useCallback(async (quiet = true) => {
    if (dashLoadingRef.current) return;
    dashLoadingRef.current = true;
    if (!quiet) {
      setDashLoading(true);
      setDashError(false);
    }
    try {
      const data = await apiDashboard();
      setDashboard(data);
      setDashError(false);
    } catch {
      if (!quiet) setDashError(true);
    } finally {
      dashLoadingRef.current = false;
      if (!quiet) setDashLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshDashboard(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshDashboard(true);
    }, 12000);
    return () => window.clearInterval(timer);
  }, [refreshDashboard]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  const speakRef = useRef<(replies: { hi: string; en: string }) => void>(() => {});
  const sendTextRef = useRef<(text: string) => void>(() => {});
  const voiceRef = useRef<{ stopSpeaking: () => void } | null>(null);

  const voice = useSpeech({
    lang,
    onTranscript: (text) => sendTextRef.current(text),
  });
  speakRef.current = voice.speak;
  voiceRef.current = voice;

  const sendText = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      voiceRef.current?.stopSpeaking();
      setMessages((prev) => [...prev, { id: newId(), role: 'user', hi: text, en: text }]);
      try {
        const res = await apiTurn(sessionId, text, lang);
        const agentMessage: ChatMessage = {
          id: newId(),
          role: 'agent',
          hi: res.reply_hi,
          en: res.reply_en,
          result: res.result,
          tone: res.result?.kind === 'error' ? 'error' : 'normal',
        };
        setMessages((prev) => [...prev, agentMessage]);
        setStage(res.stage);
        setSuggestions(res.suggestions);
        if (!ttsMutedRef.current) speakRef.current({ hi: res.reply_hi, en: res.reply_en });
        void refreshDashboard(true);
      } catch (err) {
        const reply = errorReply(err);
        setMessages((prev) => [...prev, { id: newId(), role: 'agent', hi: reply.hi, en: reply.en, tone: 'error' }]);
        if (!ttsMutedRef.current) speakRef.current(reply);
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [lang, sessionId, refreshDashboard],
  );
  sendTextRef.current = (text: string) => {
    void sendText(text);
  };

  function handleSuggestion(s: Suggestion) {
    if (busyRef.current) return;
    void sendText(lang === 'hi' ? s.text_hi : s.text_en);
  }

  function handleMicClick() {
    if (busyRef.current) return;
    if (voice.listening) {
      voice.stopListening();
    } else {
      voice.startListening();
    }
  }

  function handleToggleMute() {
    setTtsMuted((prev) => {
      const next = !prev;
      ttsMutedRef.current = next;
      if (next) voiceRef.current?.stopSpeaking();
      return next;
    });
  }

  function handleLangChange(next: Lang) {
    if (next === lang) return;
    setLang(next);
    try {
      localStorage.setItem('dh-lang', next);
    } catch {
      // ignore
    }
  }

  function armReset() {
    if (resetArmed) return;
    setResetArmed(true);
    if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = window.setTimeout(() => setResetArmed(false), 3200);
  }

  async function handleReset() {
    if (busyRef.current || voice.listening) return;
    if (!resetArmed) {
      armReset();
      return;
    }
    if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = null;
    setResetArmed(false);
    try {
      const { dashboard: fresh } = await apiReset();
      voiceRef.current?.stopSpeaking();
      setDashboard(fresh);
      setDashError(false);
      setDashLoading(false);
      setSessionId(newSessionId());
      setMessages([greetingMessage()]);
      setStage('idle');
      setSuggestions([]);
      setToast({ id: newId(), text: copy.resetDone });
    } catch {
      setToast({ id: newId(), text: copy.resetFailed });
    }
  }

  function handleAdded(newDashboard: DashboardData, names: { name: string; nameHi: string }) {
    setDashboard(newDashboard);
    setDashError(false);
    setDashLoading(false);
    setModalOpen(false);
    const hiLabel = names.nameHi || names.name;
    const enLabel = names.name || names.nameHi;
    const msg: ChatMessage = {
      id: newId(),
      role: 'agent',
      hi: `${hiLabel} अब लिस्ट में हैं। अब नाम बोलकर बंद, एक्स्ट्रा या पेमेंट बताइए।`,
      en: `${enLabel} is now on the list. Say their name to record time off, extras or a payment.`,
    };
    setMessages((prev) => [...prev, msg]);
    setToast({ id: newId(), text: copy.addSuccess });
  }

  const dateText = dashboard ? (lang === 'hi' ? dashboard.today_label_hi : dashboard.today_label_en) : copy.dateFallback;
  const resetDisabled = busy || voice.listening;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <TiffinMark size={46} />
          </span>
          <div className="brand-text">
            <h1 className="brand-name">{copy.brand}</h1>
            <p className="brand-tag">{copy.tagline}</p>
          </div>
        </div>

        <div className="topbar-actions">
          <span className="date-pill" title={dateText}>
            <CalendarIcon size={17} />
            <span>{dateText}</span>
          </span>
          <div className="lang-toggle" role="group" aria-label="Language">
            <button
              type="button"
              className={lang === 'hi' ? 'is-active' : ''}
              onClick={() => handleLangChange('hi')}
              aria-pressed={lang === 'hi'}
            >
              {COPY.hi.toggleHi}
            </button>
            <button
              type="button"
              className={lang === 'en' ? 'is-active' : ''}
              onClick={() => handleLangChange('en')}
              aria-pressed={lang === 'en'}
            >
              {COPY.en.toggleEn}
            </button>
          </div>
          <button
            type="button"
            className={`reset-btn${resetArmed ? ' is-armed' : ''}`}
            onClick={() => void handleReset()}
            disabled={resetDisabled}
            title={copy.reset}
          >
            <RefreshIcon size={16} />
            <span>{resetArmed ? copy.resetArmed : copy.reset}</span>
          </button>
        </div>
      </header>

      <main className="layout">
        <div className="voice-col">
          <VoicePanel
            lang={lang}
            copy={copy}
            messages={messages}
            stage={stage}
            suggestions={suggestions}
            busy={busy}
            listening={voice.listening}
            liveText={voice.liveText}
            speaking={voice.speaking}
            micError={voice.micError}
            supported={voice.supported}
            ttsMuted={ttsMuted}
            onToggleMute={handleToggleMute}
            onMicClick={handleMicClick}
            onSendText={(text) => void sendText(text)}
            onSuggestion={handleSuggestion}
          />
        </div>

        <div className="board-col">
          <Dashboard
            data={dashboard}
            loading={dashLoading}
            loadError={dashError}
            lang={lang}
            copy={copy}
            onRetry={() => void refreshDashboard(false)}
          />
        </div>

        {dashboard ? (
          <div className="customers-row">
            <CustomersSection data={dashboard} lang={lang} copy={copy} onAdd={() => setModalOpen(true)} />
          </div>
        ) : null}
      </main>

      <footer className="footer">
        <span className="footer-mark" aria-hidden="true">
          <TiffinMark size={22} />
        </span>
        <span>{copy.footer}</span>
      </footer>

      <AddCustomerModal
        open={modalOpen}
        lang={lang}
        copy={copy}
        today={dashboard?.today ?? new Date().toISOString().slice(0, 10)}
        onClose={() => setModalOpen(false)}
        onAdded={handleAdded}
      />

      {toast ? (
        <div key={toast.id} className="toast" role="status">
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}
