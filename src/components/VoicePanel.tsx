import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Stage, Suggestion } from '../../shared/types';
import type { ChatMessage } from '../chat';
import type { Copy, Lang } from '../copy';
import { ResultCardView } from './ResultCardView';
import { CheckIcon, CloseIcon, MicIcon, SendIcon, SparkIcon, StopIcon, VolumeIcon, VolumeOffIcon } from './Icons';

const STATIC_EXAMPLES: Record<Lang, Suggestion[]> = {
  hi: [
    {
      label_hi: 'आज लंच बंद',
      label_en: 'Lunch off today',
      text_hi: 'गुप्ता जी का आज लंच बंद कर दो',
      text_en: 'Gupta ji ka aaj lunch band kar do',
    },
    {
      label_hi: '500 का पेमेंट',
      label_en: '₹500 payment',
      text_hi: 'शर्मा जी ने 500 रुपये दिए',
      text_en: 'Sharma ji ne 500 rupaye diye',
    },
    {
      label_hi: 'कल का काउंट',
      label_en: 'Tomorrow’s count',
      text_hi: 'कल कितने टिफिन बनाने हैं?',
      text_en: 'Kal kitne tiffin banane hain?',
    },
    {
      label_hi: '2 एक्स्ट्रा टिफिन',
      label_en: '2 extra tiffin',
      text_hi: 'राजेश भाईया के कल के लिए 2 एक्स्ट्रा टिफिन',
      text_en: 'Rajesh bhaiya ke kal ke liye 2 extra tiffin',
    },
  ],
  en: [
    {
      label_hi: 'आज लंच बंद',
      label_en: 'Lunch off today',
      text_hi: 'गुप्ता जी का आज लंच बंद कर दो',
      text_en: 'Gupta ji ka aaj lunch band kar do',
    },
    {
      label_hi: '500 का पेमेंट',
      label_en: '₹500 payment',
      text_hi: 'शर्मा जी ने 500 रुपये दिए',
      text_en: 'Sharma ji ne 500 rupaye diye',
    },
    {
      label_hi: 'कल का काउंट',
      label_en: 'Tomorrow’s count',
      text_hi: 'कल कितने टिफिन बनाने हैं?',
      text_en: 'Kal kitne tiffin banane hain?',
    },
    {
      label_hi: '2 एक्स्ट्रा टिफिन',
      label_en: '2 extra tiffin',
      text_hi: 'राजेश भाईया के कल के लिए 2 एक्स्ट्रा टिफिन',
      text_en: 'Rajesh bhaiya ke kal ke liye 2 extra tiffin',
    },
  ],
};

interface Props {
  lang: Lang;
  copy: Copy;
  messages: ChatMessage[];
  stage: Stage;
  suggestions: Suggestion[];
  busy: boolean;
  listening: boolean;
  liveText: string;
  speaking: boolean;
  micError: string | null;
  supported: boolean;
  ttsMuted: boolean;
  onToggleMute: () => void;
  onMicClick: () => void;
  onSendText: (text: string) => void;
  onSuggestion: (suggestion: Suggestion) => void;
}

export function VoicePanel({
  lang,
  copy,
  messages,
  stage,
  suggestions,
  busy,
  listening,
  liveText,
  speaking,
  micError,
  supported,
  ttsMuted,
  onToggleMute,
  onMicClick,
  onSendText,
  onSuggestion,
}: Props) {
  const [input, setInput] = useState('');
  const chatRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = chatRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy, liveText, stage, suggestions]);

  let statusText = copy.statusIdle;
  let statusClass = 'is-idle';
  if (listening) {
    statusText = copy.statusListening;
    statusClass = 'is-listening';
  } else if (busy) {
    statusText = copy.statusThinking;
    statusClass = 'is-busy';
  } else if (speaking) {
    statusText = copy.statusSpeaking;
    statusClass = 'is-speaking';
  }

  const serverSuggestions = suggestions.length > 0;
  const shownSuggestions = serverSuggestions ? suggestions : stage === 'idle' ? STATIC_EXAMPLES[lang] : [];
  const chipsDisabled = busy || listening;
  const micLabel = busy ? copy.micBusy : listening ? copy.micStop : copy.micStart;

  function submitText(event: FormEvent) {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy || listening) return;
    setInput('');
    onSendText(text);
  }

  return (
    <section className="voice-card" aria-label={copy.voiceKicker}>
      <header className="voice-head">
        <div>
          <p className="kicker kicker-on-dark">{copy.voiceKicker}</p>
          <div className="voice-title-row">
            <h2 className="voice-title">{copy.voiceTitle}</h2>
            <span className={`status-pill ${statusClass}`} role="status" aria-live="polite">
              <span className="status-dot" aria-hidden="true" />
              {statusText}
            </span>
          </div>
        </div>
        <button
          type="button"
          className="ghost-icon-btn"
          onClick={onToggleMute}
          aria-label={ttsMuted ? copy.ttsUnmute : copy.ttsMute}
          title={ttsMuted ? copy.ttsUnmute : copy.ttsMute}
        >
          {ttsMuted ? <VolumeOffIcon size={19} /> : <VolumeIcon size={19} />}
        </button>
      </header>
      <p className="voice-sub">{copy.voiceSub}</p>

      <div className="chat" ref={chatRef} role="log" aria-live="polite" aria-relevant="additions text">
        {messages.map((m) => (
          <div key={m.id} className={`msg msg-${m.role}${m.tone === 'error' ? ' msg-error' : ''}`}>
            {m.role === 'agent' ? (
              <div className="msg-avatar" aria-hidden="true">
                <SparkIcon size={13} />
              </div>
            ) : null}
            <div className="msg-body">
              <span className="msg-role">{m.role === 'agent' ? copy.roleAgent : copy.roleYou}</span>
              <div className="bubble">{m.role === 'agent' ? (lang === 'hi' ? m.hi : m.en) : m.hi}</div>
              {m.result ? <ResultCardView card={m.result} lang={lang} referenceLabel={copy.referenceShort} /> : null}
            </div>
          </div>
        ))}
        {busy ? (
          <div className="msg msg-agent msg-pending" aria-hidden="true">
            <div className="msg-avatar">
              <SparkIcon size={13} />
            </div>
            <div className="msg-body">
              <div className="typing-bubble">
                <span />
                <span />
                <span />
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {shownSuggestions.length > 0 ? (
        <div className={`suggest-wrap${stage === 'confirming' ? ' is-confirm' : ''}`}>
          {stage === 'idle' ? <span className="suggest-label">{copy.trySay}</span> : null}
          <div className="chips">
            {shownSuggestions.map((s, i) => {
              const isConfirm = stage === 'confirming' && serverSuggestions;
              const cls = isConfirm
                ? i === 0
                  ? 'chip chip-confirm'
                  : 'chip chip-cancel'
                : serverSuggestions
                  ? 'chip chip-answer'
                  : 'chip chip-example';
              return (
                <button
                  key={`${s.text_en}-${i}`}
                  type="button"
                  className={cls}
                  disabled={chipsDisabled}
                  onClick={() => onSuggestion(s)}
                >
                  {isConfirm ? i === 0 ? <CheckIcon size={17} /> : <CloseIcon size={17} /> : null}
                  <span>{lang === 'hi' ? s.label_hi : s.label_en}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {listening ? (
        <div className="live-bar" role="status">
          <span className="eq" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="live-label">{copy.livePrefix}</span>
          <span className={`live-text${liveText ? '' : ' is-placeholder'}`}>{liveText || copy.statusListening}</span>
        </div>
      ) : null}

      <div className="voice-controls">
        <div className="mic-wrap">
          <button
            type="button"
            className={`mic-button${listening ? ' is-listening' : ''}${busy ? ' is-busy' : ''}`}
            onClick={onMicClick}
            disabled={busy || !supported}
            aria-label={listening ? copy.micStop : copy.micStart}
            aria-pressed={listening}
          >
            <span className="mic-ring" aria-hidden="true" />
            <span className="mic-ring mic-ring-2" aria-hidden="true" />
            {listening ? <StopIcon size={30} /> : <MicIcon size={32} />}
          </button>
          <span className="mic-label" aria-hidden="true">
            {micLabel}
          </span>
        </div>

        <form className="type-form" onSubmit={submitText}>
          <input
            type="text"
            className="type-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={copy.inputPlaceholder}
            aria-label={copy.inputAria}
            autoComplete="off"
            enterKeyHint="send"
            maxLength={500}
            disabled={busy || listening}
          />
          <button
            type="submit"
            className="send-btn"
            disabled={busy || listening || input.trim().length === 0}
            aria-label={copy.sendAria}
            title={copy.sendAria}
          >
            <SendIcon size={19} />
          </button>
        </form>
      </div>

      {!supported ? (
        <p className="voice-warning">{copy.voiceUnsupported}</p>
      ) : (
        <p className="voice-hint">{copy.voiceHint}</p>
      )}
      {micError ? (
        <p className="voice-error" role="alert">
          {micError}
        </p>
      ) : null}
    </section>
  );
}
