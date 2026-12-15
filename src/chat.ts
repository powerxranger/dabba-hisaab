import type { ResultCard } from '../shared/types';
import { COPY } from './copy';

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  hi: string;
  en: string;
  result?: ResultCard;
  tone?: 'normal' | 'error' | 'greeting';
}

export function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function newSessionId(): string {
  return newId();
}

export function greetingMessage(): ChatMessage {
  return {
    id: newId(),
    role: 'agent',
    hi: COPY.hi.initialGreetingHi,
    en: COPY.en.initialGreetingEn,
    tone: 'greeting',
  };
}
