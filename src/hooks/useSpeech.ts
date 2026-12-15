import { useCallback, useEffect, useRef, useState } from 'react';
import type { Lang } from '../../shared/types';

interface SpeechAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechAlternativeLike;
}

interface SpeechResultListLike {
  length: number;
  [index: number]: SpeechResultLike;
}

interface SpeechEventLike {
  resultIndex: number;
  results: SpeechResultListLike;
}

interface SpeechErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function pickVoice(voices: SpeechSynthesisVoice[], lang: Lang): { voice: SpeechSynthesisVoice | null; speakLang: Lang } {
  const lc = (v: SpeechSynthesisVoice) => (v.lang || '').toLowerCase().replace('_', '-');
  const hi = voices.filter((v) => lc(v).startsWith('hi'));
  const enIn = voices.filter((v) => lc(v).startsWith('en-in'));
  const enAny = voices.filter((v) => lc(v).startsWith('en'));
  const preferred = (list: SpeechSynthesisVoice[], names: string[]) => {
    for (const name of names) {
      const hit = list.find((v) => v.name.toLowerCase().includes(name));
      if (hit) return hit;
    }
    const google = list.find((v) => v.name.toLowerCase().includes('google'));
    return google ?? list[0] ?? null;
  };
  if (lang === 'hi') {
    if (hi.length > 0) return { voice: preferred(hi, ['natural', 'swara', 'heera', 'kalpana', 'madhur', 'google']), speakLang: 'hi' };
    if (enIn.length > 0) return { voice: preferred(enIn, ['natural', 'neerja', 'prabhat', 'google']), speakLang: 'en' };
    if (enAny.length > 0) return { voice: preferred(enAny, ['natural', 'aria', 'samantha', 'google']), speakLang: 'en' };
    return { voice: voices[0] ?? null, speakLang: 'en' };
  }
  if (enIn.length > 0) return { voice: preferred(enIn, ['natural', 'neerja', 'prabhat', 'google']), speakLang: 'en' };
  if (enAny.length > 0) return { voice: preferred(enAny, ['natural', 'aria', 'samantha', 'google']), speakLang: 'en' };
  if (hi.length > 0) return { voice: preferred(hi, ['natural', 'swara', 'heera', 'google']), speakLang: 'hi' };
  return { voice: voices[0] ?? null, speakLang: lang };
}

const MESSAGES = {
  unsupported: {
    hi: 'इस ब्राउज़र में आवाज़ पहचान उपलब्ध नहीं है। Chrome या Edge खोलिए, या नीचे लिखकर भेजिए।',
    en: "Voice input isn't available in this browser. Open Chrome or Edge, or type below.",
  },
  noSpeech: {
    hi: 'कुछ सुनाई नहीं दिया। फिर से दबाकर बोलिए।',
    en: "I didn't hear anything. Tap the mic and speak again.",
  },
  noMicPermission: {
    hi: 'माइक की अनुमति नहीं मिली। ब्राउज़र में माइक चालू कीजिए, या नीचे लिखकर भेजिए।',
    en: "Microphone permission wasn't granted. Allow the mic in your browser, or type below.",
  },
  noMic: {
    hi: 'माइक नहीं मिला। कोई माइक जोड़िए या नीचे लिखकर भेजिए।',
    en: 'No microphone was found. Connect one or type below.',
  },
  network: {
    hi: 'आवाज़ पहचानने की सेवा से संपर्क नहीं हुआ। इंटरनेट देखिए या नीचे लिखकर भेजिए।',
    en: "Couldn't reach the speech recognition service. Check the internet or type below.",
  },
  generic: {
    hi: 'आवाज़ नहीं पकड़ पाई। फिर से कोशिश कीजिए या नीचे लिखकर भेजिए।',
    en: "I couldn't capture that. Try again or type below.",
  },
};

export interface UseSpeechOptions {
  lang: Lang;
  onTranscript: (text: string) => void;
}

export function useSpeech({ lang, onTranscript }: UseSpeechOptions) {
  const [supported, setSupported] = useState<boolean>(() => getSpeechRecognition() !== null);
  const [listening, setListening] = useState(false);
  const [liveText, setLiveText] = useState('');
  const [micError, setMicError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const langRef = useRef(lang);
  langRef.current = lang;

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalRef = useRef('');
  const interimRef = useRef('');
  const hadErrorRef = useRef(false);

  const setError = useCallback((key: keyof typeof MESSAGES) => {
    setMicError(MESSAGES[key][langRef.current]);
  }, []);

  const clearError = useCallback(() => setMicError(null), []);

  // Load voices (they arrive asynchronously in Chrome).
  useEffect(() => {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    setSupported(getSpeechRecognition() !== null);
    if (!synth) return;
    const load = () => {
      try {
        setVoices(synth.getVoices());
      } catch {
        // ignore
      }
    };
    load();
    const onVoices = () => load();
    try {
      synth.addEventListener('voiceschanged', onVoices);
    } catch {
      // older browsers
    }
    const timer = window.setTimeout(load, 800);
    return () => {
      window.clearTimeout(timer);
      try {
        synth.removeEventListener('voiceschanged', onVoices);
      } catch {
        // ignore
      }
    };
  }, []);

  // Stop listening / speaking when the UI language changes.
  useEffect(() => {
    const rec = recognitionRef.current;
    if (rec) {
      hadErrorRef.current = true;
      try {
        rec.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
      setListening(false);
      setLiveText('');
    }
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }
    setSpeaking(false);
  }, [lang]);

  useEffect(() => {
    return () => {
      hadErrorRef.current = true;
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }
    setSpeaking(false);
  }, []);

  const speak = useCallback((replies: { hi: string; en: string }) => {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;
    try {
      synth.cancel();
      const available = synth.getVoices();
      if (available.length > 0) setVoices(available);
      const chosen = pickVoice(available, langRef.current);
      const text = chosen.speakLang === 'hi' ? replies.hi : replies.en;
      if (!text) return;
      const utter = new SpeechSynthesisUtterance(text);
      if (chosen.voice) {
        utter.voice = chosen.voice;
        utter.lang = chosen.voice.lang;
      } else {
        utter.lang = chosen.speakLang === 'hi' ? 'hi-IN' : 'en-IN';
      }
      utter.rate = chosen.speakLang === 'hi' ? 0.95 : 1.0;
      utter.pitch = 1.02;
      utter.volume = 1;
      utter.onstart = () => setSpeaking(true);
      utter.onend = () => setSpeaking(false);
      utter.onerror = () => setSpeaking(false);
      synth.speak(utter);
    } catch {
      setSpeaking(false);
    }
  }, []);

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    try {
      rec.stop();
    } catch {
      // ignore
    }
  }, []);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognition();
    if (!Ctor) {
      setError('unsupported');
      return;
    }
    stopSpeaking();
    if (recognitionRef.current) {
      hadErrorRef.current = true;
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    finalRef.current = '';
    interimRef.current = '';
    hadErrorRef.current = false;
    setLiveText('');
    setMicError(null);

    let rec: SpeechRecognitionLike;
    try {
      rec = new Ctor();
    } catch {
      setError('generic');
      return;
    }
    rec.lang = langRef.current === 'en' ? 'en-IN' : 'hi-IN';
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      let finalText = '';
      let interimText = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const t = res?.[0]?.transcript ?? '';
        if (res.isFinal) finalText += `${t} `;
        else interimText += `${t} `;
      }
      finalRef.current = finalText.replace(/\s+/g, ' ').trim();
      interimRef.current = interimText.replace(/\s+/g, ' ').trim();
      setLiveText([finalRef.current, interimRef.current].filter(Boolean).join(' '));
    };

    rec.onerror = (event) => {
      if (event.error === 'aborted') return;
      hadErrorRef.current = true;
      if (event.error === 'no-speech') setError('noSpeech');
      else if (event.error === 'not-allowed' || event.error === 'service-not-allowed') setError('noMicPermission');
      else if (event.error === 'audio-capture') setError('noMic');
      else if (event.error === 'network') setError('network');
      else setError('generic');
    };

    rec.onend = () => {
      if (recognitionRef.current === rec) recognitionRef.current = null;
      setListening(false);
      setLiveText('');
      if (hadErrorRef.current) return;
      const text = [finalRef.current, interimRef.current].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      finalRef.current = '';
      interimRef.current = '';
      if (text) {
        onTranscriptRef.current(text);
      } else {
        setError('noSpeech');
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setError('generic');
    }
  }, [setError, stopSpeaking]);

  return {
    supported,
    listening,
    liveText,
    micError,
    speaking,
    voices,
    clearError,
    startListening,
    stopListening,
    speak,
    stopSpeaking,
  };
}
