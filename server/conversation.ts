import type {
  CardItem,
  CustomerRecord,
  Draft,
  DraftPayload,
  IntentName,
  Meal,
  ParsedIntent,
  ResultCard,
  Stage,
  Suggestion,
  TurnRequest,
  TurnResponse,
} from '../shared/types';
import {
  getCustomer,
  listCustomers,
  type Db,
} from './db';
import {
  commitDraft,
  computeBalance,
  customerView,
  DomainError,
  mealBoard,
  prepareDraft,
  randomDraftId,
  type PrepareOutcome,
} from './domain';
import { parseLocal } from './nlu/local';
import { getLlmMode, parseWithLlm } from './nlu/llm';
import {
  classifyYesNo,
  cleanText,
  extractNumbers,
  hasAnyPhrase,
  hasAnyWord,
  integerHits,
  matchCustomer,
  type CustomerMention,
} from './nlu/normalize';
import * as T from './time';

type WriteIntent = 'skip' | 'unskip' | 'add_extra' | 'remove_extra' | 'payment' | 'reverse_payment';
type PendingName = WriteIntent | 'customer_balance';
type MissingSlot = 'customer' | 'meal' | 'qty' | 'amount';

interface PendingIntent {
  intent: PendingName;
  customer_id: number | null;
  date_expr: string | null;
  weekday: number | null;
  meal: Meal | null;
  meal_ambiguous: boolean;
  qty: number | null;
  amount: number | null;
  remove_all: boolean;
  missing: MissingSlot[];
}

interface SessionState {
  stage: Stage;
  pending?: PendingIntent;
  draft?: Draft;
}

interface TurnBody {
  reply_hi: string;
  reply_en: string;
  result?: ResultCard;
  suggestions: Suggestion[];
  engine: 'local' | 'llm' | 'flow';
  committed?: boolean;
  draft_id?: string;
}

interface TurnCore {
  state: SessionState;
  body: TurnBody;
}

const WRITE_INTENTS: IntentName[] = ['skip', 'unskip', 'add_extra', 'remove_extra', 'payment', 'reverse_payment'];
const SERVICE_INTENTS = new Set<IntentName>(['skip', 'unskip', 'add_extra', 'remove_extra']);

const EXAMPLE_SUGGESTIONS: Suggestion[] = [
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
];

const CONFIRM_SUGGESTIONS: Suggestion[] = [
  { label_hi: 'हाँ, सही है', label_en: 'Yes, confirm', text_hi: 'हाँ', text_en: 'yes' },
  { label_hi: 'नहीं, रद्द करो', label_en: 'No, cancel', text_hi: 'नहीं', text_en: 'no' },
];

const FULL_BALANCE_PHRASES = [
  'poora hisaab',
  'pura hisaab',
  'poora hisab',
  'pura hisab',
  'sara hisaab',
  'saara hisaab',
  'sara hisab',
  'saara hisab',
  'poora payment',
  'pura payment',
  'full payment',
  'full balance',
  'poore paise',
  'saare paise',
  'sare paise',
  'poora paisa',
  'pura paisa',
  'पूरा हिसाब',
  'पूरा हिसाब',
  'सारा हिसाब',
  'पूरा पेमेंट',
  'पूरे पैसे',
  'सारे पैसे',
  'पूरा पैसा',
  'poora hisaab de',
  'pura hisaab de',
  'poora hisaab de diya',
  'poora hisaab de diye',
  'poora hisaab kar do',
  'full and final',
];

function customerSuggestion(c: CustomerRecord): Suggestion {
  return {
    label_hi: c.name_hi || c.name,
    label_en: c.name,
    text_hi: c.name_hi || c.name,
    text_en: c.name,
  };
}

function examples(): Suggestion[] {
  return EXAMPLE_SUGGESTIONS.map((s) => ({ ...s }));
}

function isWriteIntent(intent: IntentName): intent is WriteIntent {
  return (WRITE_INTENTS as string[]).includes(intent);
}

function isFullBalancePhrase(raw: string): boolean {
  const c = cleanText(raw);
  if (!c) return false;
  if (hasAnyPhrase(c, FULL_BALANCE_PHRASES)) return true;
  const hasFullWord = hasAnyWord(c, ['poora', 'pura', 'poori', 'puri', 'sara', 'saara', 'saare', 'sare', 'full', 'all', 'पूरा', 'पूरी', 'सारा', 'सारे', 'सभी']);
  const hasAccountWord = hasAnyWord(c, ['hisaab', 'hisab', 'payment', 'paise', 'paisa', 'balance', 'account', 'हिसाब', 'पेमेंट', 'पैसे', 'पैसा', 'बैलेंस', 'खाता']);
  return hasFullWord && hasAccountWord;
}

function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function resolveDateFromFields(dateExpr: string | null | undefined, weekday: number | null | undefined, today: string): string | null {
  if (dateExpr === 'today') return today;
  if (dateExpr === 'tomorrow') return T.addDays(today, 1);
  if (dateExpr === 'day_after') return T.addDays(today, 2);
  if (weekday !== null && weekday !== undefined && Number.isInteger(weekday) && weekday >= 0 && weekday <= 6) {
    if (dateExpr === 'weekday' || dateExpr === null || dateExpr === undefined) {
      const delta = (weekday - T.weekdayOf(today) + 7) % 7;
      return T.addDays(today, delta);
    }
  }
  if (typeof dateExpr === 'string' && isValidIsoDate(dateExpr)) return dateExpr;
  return null;
}

/** Default date + meal when the operator didn't specify one (or only specified one). */
function resolveService(p: Pick<PendingIntent, 'date_expr' | 'weekday' | 'meal'>, now: Date, today: string): { date: string; meal: Meal } {
  const parts = T.istParts(now);
  const explicit = resolveDateFromFields(p.date_expr, p.weekday, today);
  if (explicit) {
    if (p.meal === 'lunch' || p.meal === 'dinner') return { date: explicit, meal: p.meal };
    if (explicit === today) {
      return { date: explicit, meal: parts.minutes < T.EVENING_SWITCH_MIN ? 'lunch' : 'dinner' };
    }
    return { date: explicit, meal: 'lunch' };
  }
  if (p.meal === 'lunch') {
    return { date: parts.minutes < T.LUNCH_CUTOFF_MIN ? today : T.addDays(today, 1), meal: 'lunch' };
  }
  if (p.meal === 'dinner') {
    return { date: parts.minutes < T.DINNER_CUTOFF_MIN ? today : T.addDays(today, 1), meal: 'dinner' };
  }
  if (parts.minutes < T.LUNCH_CUTOFF_MIN) return { date: today, meal: 'lunch' };
  if (parts.minutes < T.DINNER_CUTOFF_MIN) return { date: today, meal: 'dinner' };
  return { date: T.addDays(today, 1), meal: 'lunch' };
}

function cardItem(
  label_hi: string,
  label_en: string,
  value: string | { hi: string; en: string },
  tone?: CardItem['tone'],
): CardItem {
  if (typeof value === 'string') return { label_hi, label_en, value, tone };
  return { label_hi, label_en, value: value.hi, value_hi: value.hi, value_en: value.en, tone };
}

// ---------------------------------------------------------------------------
// Session persistence
// ---------------------------------------------------------------------------

function loadSession(db: Db, sessionId: string): SessionState {
  const row = db.prepare('SELECT state FROM sessions WHERE id = ?').get(sessionId) as { state: string } | undefined;
  if (!row) return { stage: 'idle' };
  try {
    const parsed = JSON.parse(row.state) as SessionState;
    if (!parsed || typeof parsed.stage !== 'string') return { stage: 'idle' };
    if (parsed.stage === 'collecting' && !parsed.pending) return { stage: 'idle' };
    if (parsed.stage === 'confirming' && !parsed.draft) return { stage: 'idle' };
    return parsed;
  } catch {
    return { stage: 'idle' };
  }
}

function saveSession(db: Db, sessionId: string, state: SessionState, nowIso: string): void {
  db.prepare(
    `INSERT INTO sessions (id, state, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
  ).run(sessionId, JSON.stringify(state), nowIso);
}

// ---------------------------------------------------------------------------
// Building/asking pending intents
// ---------------------------------------------------------------------------

function pendingFromParsed(parsed: ParsedIntent): PendingIntent {
  const intent = parsed.intent as PendingName;
  const missing: MissingSlot[] = [];
  const customerId = parsed.customer_id ?? null;
  if (!customerId) missing.push('customer');

  let meal: Meal | null = null;
  let mealAmbiguous = false;
  if (intent !== 'customer_balance') {
    if (parsed.meal === 'lunch' || parsed.meal === 'dinner') meal = parsed.meal;
    else if (parsed.meal === 'both') {
      mealAmbiguous = true;
      missing.push('meal');
    }
    if (intent === 'add_extra' && (parsed.qty === null || parsed.qty === undefined || parsed.qty <= 0)) missing.push('qty');
    if (intent === 'payment' && (parsed.amount === null || parsed.amount === undefined || parsed.amount <= 0)) missing.push('amount');
  }

  const order: MissingSlot[] = ['customer', 'meal', 'qty', 'amount'];
  const removeAll = intent === 'remove_extra' ? (parsed.remove_all ?? (parsed.qty === null || parsed.qty === undefined)) : false;

  return {
    intent,
    customer_id: customerId,
    date_expr: parsed.date_expr ?? null,
    weekday: parsed.weekday ?? null,
    meal,
    meal_ambiguous: mealAmbiguous,
    qty: parsed.qty ?? null,
    amount: parsed.amount ?? null,
    remove_all: removeAll,
    missing: order.filter((s) => missing.includes(s)),
  };
}

function askMissing(db: Db, pending: PendingIntent, customers: CustomerRecord[], today: string, engine: TurnBody['engine'], prefix = false): TurnCore {
  const slot = pending.missing[0];
  let hi = '';
  let en = '';
  let suggestions: Suggestion[] = [];

  if (slot === 'customer') {
    if (pending.intent === 'customer_balance') {
      hi = 'किसका हिसाब देखना है?';
      en = 'Whose account should I check?';
    } else if (pending.intent === 'payment') {
      hi = 'किस कस्टमर ने पैसे दिए?';
      en = 'Which customer paid?';
    } else if (pending.intent === 'reverse_payment') {
      hi = 'किस कस्टमर का पेमेंट रिवर्स करना है?';
      en = "Which customer's payment should I reverse?";
    } else {
      hi = 'किस कस्टमर की बात है?';
      en = 'Which customer is this for?';
    }
    suggestions = customers.map(customerSuggestion);
  } else if (slot === 'meal') {
    hi = 'एक बार में एक मील — लंच या डिनर?';
    en = 'One meal at a time — lunch or dinner?';
    suggestions = [
      { label_hi: 'लंच', label_en: 'Lunch', text_hi: 'lunch', text_en: 'lunch' },
      { label_hi: 'डिनर', label_en: 'Dinner', text_hi: 'dinner', text_en: 'dinner' },
    ];
  } else if (slot === 'qty') {
    hi = 'कितने एक्स्ट्रा टिफिन?';
    en = 'How many extra tiffin?';
    suggestions = [1, 2, 3].map((n) => ({ label_hi: String(n), label_en: String(n), text_hi: String(n), text_en: String(n) }));
  } else {
    hi = 'कितने रुपये मिले?';
    en = 'How much did you receive?';
    if (pending.customer_id) {
      const c = getCustomer(db, pending.customer_id);
      if (c) {
        const bal = computeBalance(db, c, today).balance;
        if (bal > 0) {
          suggestions = [
            {
              label_hi: `पूरा हिसाब · ${T.formatRupees(bal)}`,
              label_en: `Full balance · ${T.formatRupees(bal)}`,
              text_hi: 'पूरा हिसाब',
              text_en: 'poora hisaab',
            },
          ];
        }
      }
    }
  }

  if (prefix) {
    hi = `समझ नहीं आया। ${hi}`;
    en = `I didn't catch that. ${en}`;
  }

  return {
    state: { stage: 'collecting', pending },
    body: { reply_hi: hi, reply_en: en, suggestions, engine },
  };
}

function confirmSuggestions(): Suggestion[] {
  return CONFIRM_SUGGESTIONS.map((s) => ({ ...s }));
}

function draftFromOutcome(outcome: PrepareOutcome, engine: TurnBody['engine']): TurnCore {
  if (outcome.kind === 'info') {
    return {
      state: { stage: 'idle' },
      body: { reply_hi: outcome.reply_hi, reply_en: outcome.reply_en, result: outcome.result, suggestions: [], engine },
    };
  }
  return {
    state: { stage: 'confirming', draft: outcome.draft },
    body: {
      reply_hi: outcome.draft.readback_hi,
      reply_en: outcome.draft.readback_en,
      suggestions: confirmSuggestions(),
      engine,
      draft_id: outcome.draft.id,
    },
  };
}

function completePending(
  db: Db,
  pending: PendingIntent,
  customers: CustomerRecord[],
  today: string,
  now: Date,
  engine: TurnBody['engine'],
): TurnCore {
  if (pending.intent === 'customer_balance') {
    if (!pending.customer_id) return askMissing(db, pending, customers, today, engine);
    return answerCustomerBalance(db, pending.customer_id, today, engine);
  }
  if (pending.missing.length > 0) return askMissing(db, pending, customers, today, engine);
  const c = getCustomer(db, pending.customer_id!);
  if (!c) return askMissing(db, { ...pending, customer_id: null, missing: ['customer', ...pending.missing] }, customers, today, engine);

  const payload: DraftPayload = {
    kind: pending.intent,
    customer_id: c.id,
  };
  if (pending.intent === 'payment') {
    payload.amount = pending.amount ?? undefined;
  } else if (pending.intent === 'reverse_payment') {
    // snapshot only; domain resolves the latest unreversed payment at prepare time
  } else {
    const svc = resolveService(pending, now, today);
    payload.service_date = svc.date;
    payload.meal = svc.meal;
    if (pending.intent === 'add_extra') payload.qty = pending.qty ?? undefined;
    if (pending.intent === 'remove_extra') {
      payload.remove_all = pending.remove_all;
      if (!pending.remove_all && pending.qty !== null) payload.qty = pending.qty;
    }
  }
  const outcome = prepareDraft(db, payload, today, randomDraftId());
  return draftFromOutcome(outcome, engine);
}

// ---------------------------------------------------------------------------
// Query answers
// ---------------------------------------------------------------------------

function mealSummarySpeech(board: ReturnType<typeof mealBoard>, lang: 'hi' | 'en'): string {
  const skipQty = board.skipped.reduce((s, x) => s + x.qty, 0);
  const skipN = board.skipped.length;
  if (lang === 'hi') {
    let s = `${board.label_hi} में कुल ${board.total_tiffins} टिफिन — ${board.regular_tiffins} रेगुलर`;
    if (board.extra_tiffins > 0) s += ` और ${board.extra_tiffins} एक्स्ट्रा`;
    if (skipN > 0) {
      if (skipN === 1 && skipQty === 1) s += '; एक कस्टमर का 1 टिफिन बंद है';
      else if (skipN === 1) s += `; एक कस्टमर के ${skipQty} टिफिन बंद हैं`;
      else s += `; ${skipN} लोगों के ${skipQty} टिफिन बंद हैं`;
    }
    return `${s}।`;
  }
  let s = `${board.label_en}: ${board.total_tiffins} tiffin total — ${board.regular_tiffins} regular`;
  if (board.extra_tiffins > 0) s += ` and ${board.extra_tiffins} extra`;
  if (skipN > 0) {
    s += `; ${skipQty} tiffin off for ${skipN} customer${skipN === 1 ? '' : 's'}`;
  }
  return `${s}.`;
}

function answerDailySummary(parsed: ParsedIntent, engine: TurnBody['engine'], db: Db, today: string): TurnCore {
  const explicit = resolveDateFromFields(parsed.date_expr, parsed.weekday, today);
  const date = explicit ?? today;
  if (T.isPastDate(date, today)) {
    return {
      state: { stage: 'idle' },
      body: {
        reply_hi: 'बीती तारीख का हिसाब अभी नहीं ले सकती। आज या आगे की तारीख बताइए।',
        reply_en: "I can't pull up a past date's count. Please ask about today or a future date.",
        suggestions: [],
        engine,
      },
    };
  }
  if (T.diffDays(today, date) > 7) {
    return {
      state: { stage: 'idle' },
      body: {
        reply_hi: 'मैं सिर्फ़ सात दिन आगे तक का हिसाब देख सकती हूँ।',
        reply_en: 'I can only show counts up to seven days ahead.',
        suggestions: [],
        engine,
      },
    };
  }
  const meals: Meal[] = parsed.meal === 'lunch' || parsed.meal === 'dinner' ? [parsed.meal] : ['lunch', 'dinner'];
  const boards = meals.map((m) => mealBoard(db, date, m));
  const dateHi = T.dateLabel(date, today, 'hi');
  const dateEn = T.dateLabel(date, today, 'en');
  const total = boards.reduce((s, b) => s + b.total_tiffins, 0);

  let reply_hi = `${dateHi}: ` + boards.map((b) => mealSummarySpeech(b, 'hi')).join(' ');
  let reply_en = `${dateEn}: ` + boards.map((b) => mealSummarySpeech(b, 'en')).join(' ');
  if (boards.length > 1) {
    reply_hi += ` कुल मिलाकर ${total} टिफिन बनाने हैं।`;
    reply_en += ` Total ${total} tiffin to cook.`;
  }

  const items: CardItem[] = [];
  for (const b of boards) {
    items.push(cardItem(`${b.label_hi} · कुल टिफिन`, `${b.label_en} · total`, { hi: `${b.total_tiffins} टिफिन`, en: `${b.total_tiffins} tiffin` }, 'accent'));
    items.push(
      cardItem(
        'रेगुलर + एक्स्ट्रा',
        'Regular + extra',
        b.extra_tiffins > 0 ? `${b.regular_tiffins} + ${b.extra_tiffins}` : `${b.regular_tiffins}`,
      ),
    );
    if (b.skipped.length > 0) {
      items.push(
        cardItem(
          'बंद',
          'Off',
          {
            hi: b.skipped.map((x) => `${x.name_hi} (${x.qty})`).join(', '),
            en: b.skipped.map((x) => `${x.name} (${x.qty})`).join(', '),
          },
          'warn',
        ),
      );
    }
    if (b.extras.length > 0) {
      items.push(
        cardItem(
          'एक्स्ट्रा',
          'Extra',
          {
            hi: b.extras.map((x) => `${x.name_hi} (${x.qty})`).join(', '),
            en: b.extras.map((x) => `${x.name} (${x.qty})`).join(', '),
          },
          'good',
        ),
      );
    }
  }
  if (boards.length > 1) {
    items.push(cardItem('कुल टिफिन', 'All meals', { hi: `${total} टिफिन`, en: `${total} tiffin` }, 'good'));
  }

  const result: ResultCard = {
    kind: 'summary',
    title_hi: 'कितने टिफिन बनेंगे',
    title_en: 'Tiffin count',
    subtitle_hi: dateHi,
    subtitle_en: dateEn,
    items,
  };

  return { state: { stage: 'idle' }, body: { reply_hi, reply_en, result, suggestions: [], engine } };
}

function answerCustomerBalance(db: Db, customerId: number, today: string, engine: TurnBody['engine']): TurnCore {
  const c = getCustomer(db, customerId);
  if (!c) {
    return {
      state: { stage: 'idle' },
      body: {
        reply_hi: 'यह कस्टमर नहीं मिला।',
        reply_en: 'That customer was not found.',
        suggestions: [],
        engine,
      },
    };
  }
  const nh = c.name_hi || c.name;
  const ne = c.name;
  const b = computeBalance(db, c, today);
  const chargesHi = T.formatRupeesSpeech(b.charges, 'hi');
  const chargesEn = T.formatRupeesSpeech(b.charges, 'en');
  const paidHi = T.formatRupeesSpeech(b.paid, 'hi');
  const paidEn = T.formatRupeesSpeech(b.paid, 'en');
  const tiffinHi = `${b.regularTiffins} रेगुलर${b.extraTiffins > 0 ? ` और ${b.extraTiffins} एक्स्ट्रा` : ''}`;
  const tiffinEn = `${b.regularTiffins} regular${b.extraTiffins > 0 ? ` and ${b.extraTiffins} extra` : ''}`;

  const dueHi = b.balance > 0 ? `${T.formatRupeesSpeech(b.balance, 'hi')} बाकी है।` : b.balance === 0 ? 'हिसाब पूरा है, कुछ बाकी नहीं।' : `${T.formatRupeesSpeech(-b.balance, 'hi')} एडवांस है।`;
  const dueEn = b.balance > 0 ? `${T.formatRupeesSpeech(b.balance, 'en')} is still due.` : b.balance === 0 ? 'The account is clear, nothing is due.' : `${T.formatRupeesSpeech(-b.balance, 'en')} is held as advance.`;

  const reply_hi = `${nh} का हिसाब: अब तक ${b.totalTiffins} टिफिन (${tiffinHi}) के ${chargesHi} बने हैं, और ${paidHi} का पेमेंट मिला है। ${dueHi}`;
  const reply_en = `${ne}: ${b.totalTiffins} tiffin so far (${tiffinEn}) come to ${chargesEn}, and ${paidEn} has been received. ${dueEn}`;

  const afterValue =
    b.balance > 0
      ? { hi: `${T.formatRupees(b.balance)} बाकी`, en: `${T.formatRupees(b.balance)} due` }
      : b.balance < 0
        ? { hi: `${T.formatRupees(-b.balance)} एडवांस`, en: `${T.formatRupees(-b.balance)} advance` }
        : { hi: 'हिसाब पूरा', en: 'Clear' };

  const result: ResultCard = {
    kind: 'balance',
    title_hi: `${nh} का हिसाब`,
    title_en: `${ne}'s account`,
    items: [
      cardItem('अब तक के टिफिन', 'Tiffin so far', { hi: `${b.totalTiffins} (${b.regularTiffins} रेगुलर + ${b.extraTiffins} एक्स्ट्रा)`, en: `${b.totalTiffins} (${b.regularTiffins} regular + ${b.extraTiffins} extra)` }),
      cardItem('कुल बिल', 'Total charges', T.formatRupees(b.charges), 'warn'),
      cardItem('पेमेंट मिला', 'Payments received', T.formatRupees(b.paid), 'good'),
      cardItem('बाकी', 'Balance', afterValue, b.balance > 0 ? 'accent' : 'good'),
    ],
  };

  return { state: { stage: 'idle' }, body: { reply_hi, reply_en, result, suggestions: [], engine } };
}

function answerAllBalances(db: Db, engine: TurnBody['engine'], today: string): TurnCore {
  const views = listCustomers(db)
    .map((c) => customerView(db, c, today))
    .sort((a, b) => b.balance - a.balance || a.id - b.id);
  const dues = views.filter((v) => v.balance > 0);
  const advances = views.filter((v) => v.balance < 0);
  const totalDue = dues.reduce((s, v) => s + v.balance, 0);
  const totalAdvance = advances.reduce((s, v) => s + -v.balance, 0);

  let reply_hi: string;
  let reply_en: string;
  if (dues.length === 0) {
    reply_hi = 'किसी का कुछ बाकी नहीं है।';
    reply_en = 'Nothing is due from anyone.';
    if (totalAdvance > 0) {
      reply_hi += ` कुल ${T.formatRupeesSpeech(totalAdvance, 'hi')} एडवांस है।`;
      reply_en += ` A total of ${T.formatRupeesSpeech(totalAdvance, 'en')} is held as advance.`;
    }
  } else {
    const top = dues.slice(0, 3);
    const topHi = top.map((v) => `${v.name_hi || v.name} ${T.formatRupeesSpeech(v.balance, 'hi')}`).join(', ');
    const topEn = top.map((v) => `${v.name} ${T.formatRupeesSpeech(v.balance, 'en')}`).join(', ');
    reply_hi = `सबका मिलाकर ${T.formatRupeesSpeech(totalDue, 'hi')} बाकी है। सबसे ज़्यादा: ${topHi}।`;
    reply_en = `Total dues across everyone: ${T.formatRupeesSpeech(totalDue, 'en')}. Highest: ${topEn}.`;
    if (totalAdvance > 0) {
      reply_hi += ` इसके अलावा ${T.formatRupeesSpeech(totalAdvance, 'hi')} एडवांस है।`;
      reply_en += ` Separately, ${T.formatRupeesSpeech(totalAdvance, 'en')} is held as advance.`;
    }
  }

  const items: CardItem[] = [];
  for (const v of dues) {
    items.push(cardItem(v.name_hi || v.name, v.name, T.formatRupees(v.balance), 'warn'));
  }
  for (const v of advances) {
    items.push(cardItem(v.name_hi || v.name, v.name, { hi: `${T.formatRupees(-v.balance)} एडवांस`, en: `${T.formatRupees(-v.balance)} advance` }, 'good'));
  }
  if (dues.length > 0) items.push(cardItem('कुल बकाया', 'Total due', T.formatRupees(totalDue), 'accent'));

  const result: ResultCard = {
    kind: 'balance',
    title_hi: 'सबका हिसाब',
    title_en: 'All accounts',
    subtitle_hi: `${dues.length} कस्टमर से बाकी`,
    subtitle_en: `Due from ${dues.length} customer${dues.length === 1 ? '' : 's'}`,
    items,
  };
  return { state: { stage: 'idle' }, body: { reply_hi, reply_en, result, suggestions: [], engine } };
}

function helpCore(engine: TurnBody['engine']): TurnCore {
  const reply_hi =
    'मैं बोलकर टिफिन का हिसाब रखती हूँ। जैसे: "गुप्ता जी का आज लंच बंद कर दो", "शर्मा जी ने 500 रुपये दिए", "राजेश भाईया के 2 एक्स्ट्रा टिफिन", "कल कितने टिफिन बनाने हैं?" या "शर्मा जी का कितना बाकी है?"। हर एंट्री पहले पढ़कर सुनाई जाएगी, आपके "हाँ" के बाद ही दर्ज होगी।';
  const reply_en =
    'I keep your tiffin ledger by voice. For example: "Gupta ji ka aaj lunch band kar do", "Sharma ji ne 500 rupaye diye", "Rajesh bhaiya ke 2 extra tiffin", "Kal kitne tiffin banane hain?" or "Sharma ji ka kitna baaki hai?". Every entry is read back and saved only after you say yes.';
  const result: ResultCard = {
    kind: 'help',
    title_hi: 'क्या-क्या बोल सकते हैं',
    title_en: 'What you can say',
    items: [
      cardItem('बंद / चालू', 'Turn off / on', { hi: 'गुप्ता जी का कल लंच बंद कर दो', en: 'Gupta ji ka kal lunch band kar do' }),
      cardItem('एक्स्ट्रा टिफिन', 'Extra tiffin', { hi: 'राजेश भाईया के 2 एक्स्ट्रा टिफिन', en: 'Rajesh bhaiya ke 2 extra tiffin' }),
      cardItem('पेमेंट', 'Payment', { hi: 'शर्मा जी ने 500 रुपये दिए', en: 'Sharma ji ne 500 rupaye diye' }),
      cardItem('कितने टिफिन', 'Tiffin count', { hi: 'कल कितने टिफिन बनाने हैं?', en: 'Kal kitne tiffin banane hain?' }),
      cardItem('बाकी', 'Dues', { hi: 'शर्मा जी का कितना बाकी है?', en: 'Sharma ji ka kitna baaki hai?' }),
    ],
  };
  return { state: { stage: 'idle' }, body: { reply_hi, reply_en, result, suggestions: examples(), engine } };
}

function greetingCore(engine: TurnBody['engine']): TurnCore {
  return {
    state: { stage: 'idle' },
    body: {
      reply_hi: 'नमस्ते! बताइए, किसका हिसाब या आज कितने टिफिन?',
      reply_en: 'Namaste! Tell me whose account to check, or ask how many tiffin for today.',
      suggestions: examples(),
      engine,
    },
  };
}

function unknownCore(engine: TurnBody['engine'], parsed?: ParsedIntent): TurnCore {
  if (parsed?.ambiguous_customer) {
    return {
      state: { stage: 'idle' },
      body: {
        reply_hi: 'एक बार में एक ही कस्टमर का नाम बताइए। किसकी बात है?',
        reply_en: 'Please mention one customer at a time. Who do you mean?',
        suggestions: examples(),
        engine,
      },
    };
  }
  return {
    state: { stage: 'idle' },
    body: {
      reply_hi: 'माफ़ कीजिए, मैं समझ नहीं पाई। आप ऐसे बोल सकते हैं: "गुप्ता जी का आज लंच बंद कर दो", "शर्मा जी ने 500 रुपये दिए", या "कल कितने टिफिन बनाने हैं?"।',
      reply_en: 'Sorry, I did not understand that. You can say: "Gupta ji ka aaj lunch band kar do", "Sharma ji ne 500 rupaye diye", or "Kal kitne tiffin banane hain?".',
      suggestions: examples(),
      engine,
    },
  };
}

// ---------------------------------------------------------------------------
// Parsing / filling / corrections
// ---------------------------------------------------------------------------

async function interpret(rawText: string, ctx: { customers: CustomerRecord[]; today: string; now: Date }): Promise<{ parsed: ParsedIntent; engine: 'local' | 'llm' }> {
  if (getLlmMode() !== 'local') {
    const llmParsed = await parseWithLlm(rawText, ctx);
    if (llmParsed && (llmParsed.intent !== 'unknown' || llmParsed.ambiguous_customer)) {
      return { parsed: llmParsed, engine: 'llm' };
    }
    const localParsed = parseLocal(rawText, { customers: ctx.customers, now: ctx.now });
    if (localParsed.intent !== 'unknown' || localParsed.ambiguous_customer) {
      return { parsed: localParsed, engine: 'local' };
    }
    if (llmParsed) return { parsed: llmParsed, engine: 'llm' };
    return { parsed: localParsed, engine: 'local' };
  }
  return { parsed: parseLocal(rawText, { customers: ctx.customers, now: ctx.now }), engine: 'local' };
}

const BARE_NAME_FORBIDDEN = [
  'band',
  'cancel',
  'skip',
  'chalu',
  'shuru',
  'extra',
  'add',
  'pay',
  'payment',
  'diya',
  'diye',
  'hisaab',
  'hisab',
  'kitna',
  'kitne',
  'baaki',
  'udhaar',
  'outstanding',
  'hata',
  'hatao',
  'lagao',
  'bhejo',
  'badhao',
  'jodo',
  'reverse',
  'wapas',
  'galat',
  'galti',
  'बंद',
  'कैंसिल',
  'चालू',
  'शुरू',
  'एक्स्ट्रा',
  'पेमेंट',
  'दिए',
  'दिया',
  'हिसाब',
  'कितना',
  'कितने',
  'बाकी',
  'उधार',
  'हटाओ',
  'लगाओ',
  'भेजो',
  'बढ़ाओ',
  'जोड़ो',
  'वापस',
  'गलत',
  'गलती',
];

function bareCustomerName(cleaned: string, customers: CustomerRecord[]): CustomerMention | null {
  if (!cleaned) return null;
  const tokens = cleaned.split(' ');
  if (tokens.length > 4) return null;
  if (hasAnyWord(cleaned, BARE_NAME_FORBIDDEN)) return null;
  // Reject names joined with an obvious second clause / verb.
  if (hasAnyWord(cleaned, ['hai', 'hain', 'tha', 'the', 'thi', 'karo', 'kar', 'do', 'dena', 'lena', 'chahiye', 'है', 'हैं', 'था', 'थे', 'करो', 'कर', 'दो', 'चाहिए'])) return null;
  const mention = matchCustomer(cleaned, customers);
  if (mention.ambiguous && mention.ambiguous.length > 1) return mention;
  if (!mention.customer) return null;
  // Everything outside the matched alias must be a harmless filler ("ke liye", "ka", "ko", "ji", etc.).
  const filler = new Set(['ke', 'ka', 'ki', 'ko', 'liye', 'ji', 'jee', 'please', 'plz', 'zara', 'aunty', 'didi', 'bhai', 'bhaiya', 'bhaiyya', 'wala', 'wali', 'se', 'ne', 'के', 'का', 'की', 'को', 'लिए', 'जी', 'प्लीज़', 'वाले', 'वाली', 'से', 'ने', 'और', 'aur']);
  const aliasTokens = new Set((mention.matched ?? '').split(' '));
  return tokens.every((t) => aliasTokens.has(t) || filler.has(t)) ? mention : null;
}

const QTY_FILLER = ['tiffin', 'tiffins', 'extra', 'extras', 'टिफिन', 'टिफ़िन', 'टिफिन', 'एक्स्ट्रा', 'एक्सट्रा', 'please', 'plz', 'ji', 'जी', 'कर', 'करो', 'करदो', 'दो', 'do', 'karo', 'kar', 'kardo', 'lagao', 'lagado', 'bhejo', 'bhejdo', 'add', 'aur', 'और', 'more', 'wala', 'waale', 'wale'];
const AMOUNT_FILLER = ['rupaye', 'rupay', 'rupees', 'rupee', 'rs', 'payment', 'pay', 'paise', 'paisa', 'diye', 'diya', 'de', 'ne', 'please', 'plz', 'ji', 'जी', 'दिए', 'दिया', 'रुपये', 'रुपए', 'पैसे', 'पैसा', 'पेमेंट', 'कर', 'करो', 'करदो', 'दो', 'do', 'karo', 'kar', 'kardo', 'दे', 'दो', 'ने'];

function numericOnly(text: string, fillers: string[]): number | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;
  const rest = cleaned.split(' ').filter((t) => !fillers.includes(t));
  if (rest.length === 0) return null;
  const hits = extractNumbers(rest.join(' ')).filter((h) => Number.isInteger(h.value) && h.value > 0);
  if (hits.length !== 1) return null;
  // The single numeric phrase must cover every remaining token (no stray names/verbs).
  if (hits[0].start !== 0 || hits[0].end !== rest.length - 1) return null;
  return hits[0].value;
}

function bareMeal(cleaned: string): Meal | null {
  if (!cleaned) return null;
  const tokens = cleaned.split(' ');
  if (tokens.length > 3) return null;
  const allowed = new Set(['lunch', 'dinner', 'लंच', 'डिनर', 'karo', 'kar', 'do', 'kardo', 'करो', 'कर', 'दो', 'please', 'plz', 'ji', 'जी', 'raat', 'रात']);
  if (!tokens.every((t) => allowed.has(t))) return null;
  if (tokens.includes('lunch') || tokens.includes('लंच')) return 'lunch';
  if (tokens.includes('dinner') || tokens.includes('डिनर') || tokens.includes('raat') || tokens.includes('रात')) return 'dinner';
  return null;
}

const NUMERIC_CORRECTION_ALLOWED = new Set([
  'nahi',
  'nahin',
  'na',
  'nhi',
  'karo',
  'kar',
  'kardo',
  'do',
  'please',
  'plz',
  'ji',
  'rupaye',
  'rupay',
  'rupees',
  'rs',
  'tiffin',
  'tiffins',
  'extra',
  'hisaab',
  'hisab',
  'full',
  'poora',
  'pura',
  'theek',
  'sahi',
  'bas',
  'only',
  'matlab',
  'matlb',
  'yaani',
  'yani',
  'nahi',
  'नहीं',
  'नही',
  'ना',
  'करो',
  'कर',
  'करदो',
  'दो',
  'रुपये',
  'रुपए',
  'टिफिन',
  'एक्स्ट्रा',
  'हिसाब',
  'पूरा',
  'ठीक',
  'सही',
  'बस',
  'जी',
]);

function correctionFromDraft(draft: Draft, parsed: ParsedIntent, rawText: string): ParsedIntent | null {
  const old = draft.payload;
  const cleaned = cleanText(rawText);
  if (!cleaned) return null;
  const tokens = cleaned.split(' ');
  const ints = integerHits(cleaned);
  const hasConflict = hasAnyWord(cleaned, [
    'band',
    'cancel',
    'skip',
    'chalu',
    'shuru',
    'payment',
    'pay',
    'diye',
    'diya',
    'hisaab',
    'baaki',
    'udhaar',
    'उधार',
    'बाकी',
    'पेमेंट',
    'दिए',
    'दिया',
    'बंद',
    'कैंसिल',
    'चालू',
    'शुरू',
    'बंद',
  ]);

  const base = (): ParsedIntent => ({
    intent: old.kind,
    customer_id: old.customer_id,
    customer_name: null,
    date_expr: null,
    weekday: null,
    meal: null,
    qty: null,
    amount: null,
    remove_all: null,
    ambiguous_customer: false,
    engine: 'local',
  });

  // Everything that isn't an allowed word or a digit must be a numeric word
  // ("do", "paanch", "pachas", "sau"...), and together they must form one number.
  const onlyNumericLeftovers = (): boolean => {
    const leftovers = tokens.filter((t) => !NUMERIC_CORRECTION_ALLOWED.has(t) && !/^\d+$/.test(t));
    if (leftovers.length === 0) return true;
    const hits = extractNumbers(leftovers.join(' '));
    return hits.length === 1 && hits[0].start === 0 && hits[0].end === leftovers.length - 1;
  };

  const extraKind = old.kind === 'add_extra' || old.kind === 'remove_extra';
  if (extraKind && old.service_date && old.meal) {
    const hasDateChange = parsed.date_expr !== null && parsed.date_expr !== undefined;
    const hasMealChange = parsed.meal === 'lunch' || parsed.meal === 'dinner';

    // "3", "nahi 3", "3 extra karo" -> replace the extra quantity, keep customer/day/meal.
    if (ints.length === 1 && !hasDateChange && !hasMealChange) {
      if (onlyNumericLeftovers() && !hasConflict) {
        const out = base();
        out.intent = old.kind;
        out.date_expr = old.service_date;
        out.meal = old.meal;
        out.qty = ints[0].value;
        out.remove_all = false;
        return out;
      }
    }

    // "kal karo", "dinner", "nahi, kal dinner" -> change only the day/meal.
    if ((hasDateChange || hasMealChange) && ints.length === 0 && !hasConflict) {
      const out = base();
      out.intent = old.kind;
      out.date_expr = hasDateChange ? (parsed.date_expr ?? null) : old.service_date;
      out.weekday = hasDateChange ? (parsed.weekday ?? null) : null;
      out.meal = hasMealChange ? (parsed.meal as Meal) : old.meal;
      if (old.kind === 'add_extra') out.qty = old.qty ?? null;
      if (old.kind === 'remove_extra') {
        out.qty = old.qty ?? null;
        out.remove_all = old.remove_all ?? false;
      }
      return out;
    }
  }

  if (old.kind === 'payment' && ints.length === 1 && !hasConflict) {
    if (onlyNumericLeftovers()) {
      const out = base();
      out.intent = 'payment';
      out.amount = ints[0].value;
      return out;
    }
  }

  return null;
}

function mergeWriteWithDraft(parsed: ParsedIntent, draft: Draft): ParsedIntent {
  const out: ParsedIntent = { ...parsed };
  const old = draft.payload;
  if (out.customer_id === null || out.customer_id === undefined) {
    if (!out.ambiguous_customer) {
      out.customer_id = old.customer_id;
      if (old.customer_id) {
        // name resolved later from id; no need to set customer_name
      }
    }
  }
  if (isWriteIntent(out.intent) && SERVICE_INTENTS.has(out.intent) && old.service_date && old.meal) {
    if (!out.date_expr && (out.weekday === null || out.weekday === undefined)) {
      out.date_expr = old.service_date;
      out.weekday = null;
    }
    if (!out.meal) out.meal = old.meal;
  }
  return out;
}

function fillPendingSlot(db: Db, pending: PendingIntent, slot: MissingSlot, rawText: string, customers: CustomerRecord[], today: string): { pending?: PendingIntent; info?: TurnCore } {
  const next: PendingIntent = { ...pending, missing: pending.missing.filter((s) => s !== slot) };
  const cleaned = cleanText(rawText);

  if (slot === 'customer') {
    const mention = bareCustomerName(cleaned, customers);
    if (!mention || !mention.customer) return {};
    next.customer_id = mention.customer.id;
    return { pending: next };
  }
  if (slot === 'meal') {
    const meal = bareMeal(cleaned);
    if (!meal) return {};
    next.meal = meal;
    next.meal_ambiguous = false;
    return { pending: next };
  }
  if (slot === 'qty') {
    const qty = numericOnly(rawText, QTY_FILLER);
    if (qty === null) return {};
    next.qty = qty;
    next.remove_all = false;
    return { pending: next };
  }
  // amount
  if (isFullBalancePhrase(rawText)) {
    if (!pending.customer_id) return {};
    const c = getCustomer(db, pending.customer_id);
    if (!c) return {};
    const bal = computeBalance(db, c, today).balance;
    if (bal <= 0) {
      const nh = c.name_hi || c.name;
      return {
        info: {
          state: { stage: 'idle' },
          body: {
            reply_hi: `${nh} का हिसाब पहले से पूरा है, कुछ बाकी नहीं।`,
            reply_en: `${c.name}'s account is already clear; nothing is due.`,
            suggestions: [],
            engine: 'flow',
          },
        },
      };
    }
    next.amount = bal;
    return { pending: next };
  }
  const amount = numericOnly(rawText, AMOUNT_FILLER);
  if (amount === null) return {};
  next.amount = amount;
  return { pending: next };
}

// ---------------------------------------------------------------------------
// Processing a parsed intent
// ---------------------------------------------------------------------------

function processParsed(
  parsed: ParsedIntent,
  engine: TurnBody['engine'],
  rawText: string,
  db: Db,
  customers: CustomerRecord[],
  today: string,
  now: Date,
): TurnCore {
  if (isWriteIntent(parsed.intent)) {
    let p: ParsedIntent = { ...parsed };
    if (p.intent === 'payment' && (!p.amount || p.amount <= 0) && p.customer_id && isFullBalancePhrase(rawText)) {
      const c = getCustomer(db, p.customer_id);
      if (c) {
        const bal = computeBalance(db, c, today).balance;
        if (bal <= 0) {
          const nh = c.name_hi || c.name;
          return {
            state: { stage: 'idle' },
            body: {
              reply_hi: `${nh} का हिसाब पहले से पूरा है, कुछ बाकी नहीं।`,
              reply_en: `${c.name}'s account is already clear; nothing is due.`,
              suggestions: [],
              engine,
            },
          };
        }
        p = { ...p, amount: bal };
      }
    }
    const pending = pendingFromParsed(p);
    if (pending.missing.length > 0) return askMissing(db, pending, customers, today, engine);
    return completePending(db, pending, customers, today, now, engine);
  }

  switch (parsed.intent) {
    case 'customer_balance': {
      const pending = pendingFromParsed(parsed);
      if (pending.missing.length > 0) return askMissing(db, pending, customers, today, engine);
      return completePending(db, pending, customers, today, now, engine);
    }
    case 'daily_summary':
      return answerDailySummary(parsed, engine, db, today);
    case 'all_balances':
      return answerAllBalances(db, engine, today);
    case 'help':
      return helpCore(engine);
    case 'greeting':
      return greetingCore(engine);
    default:
      return unknownCore(engine, parsed);
  }
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export async function handleTurn(db: Db, req: TurnRequest, opts: { now?: Date } = {}): Promise<TurnResponse> {
  const now = opts.now ?? new Date();
  const today = T.istToday(now);
  const nowIso = now.toISOString();
  const customers = listCustomers(db);
  const sessionId = (req.sessionId || '').slice(0, 120);
  const rawText = (req.text ?? '').trim();
  const state = loadSession(db, sessionId);

  const finish = (core: TurnCore): TurnResponse => {
    saveSession(db, sessionId, core.state, nowIso);
    const response: TurnResponse = {
      sessionId,
      stage: core.state.stage,
      reply_hi: core.body.reply_hi,
      reply_en: core.body.reply_en,
      suggestions: core.body.suggestions,
      engine: core.body.engine,
    };
    if (core.body.result) response.result = core.body.result;
    if (core.body.committed) response.committed = true;
    if (core.body.draft_id) response.draft_id = core.body.draft_id;
    return response;
  };

  if (!rawText) {
    return finish(unknownCore('flow'));
  }

  const parseCtx = { customers, today, now };

  // ---- Confirming ---------------------------------------------------------
  if (state.stage === 'confirming' && state.draft) {
    const draft = state.draft;
    const yn = classifyYesNo(rawText);
    if (yn === 'yes') {
      try {
        const committed = commitDraft(db, draft, now);
        return finish({
          state: { stage: 'idle' },
          body: {
            reply_hi: committed.reply_hi,
            reply_en: committed.reply_en,
            result: committed.result,
            suggestions: [],
            engine: 'flow',
            committed: true,
          },
        });
      } catch (err) {
        if (err instanceof DomainError) {
          console.warn(`[commit] draft ${draft.id} (${draft.payload.kind}) failed: ${err.message}`);
          const result: ResultCard = {
            kind: 'error',
            title_hi: 'एंट्री सेव नहीं हुई',
            title_en: 'Entry not saved',
            subtitle_hi: 'कोई बदलाव नहीं हुआ। कृपया दोबारा बताइए।',
            subtitle_en: 'Nothing was changed. Please say it again.',
            items: [],
          };
          return finish({
            state: { stage: 'idle' },
            body: {
              reply_hi: 'माफ़ कीजिए, यह एंट्री सेव नहीं हो पाई, इसलिए कोई बदलाव नहीं हुआ। कृपया दोबारा बताइए।',
              reply_en: "Sorry, I couldn't save that entry, so nothing was changed. Please tell me again.",
              result,
              suggestions: [],
              engine: 'flow',
            },
          });
        }
        throw err;
      }
    }
    if (yn === 'no') {
      return finish({
        state: { stage: 'idle' },
        body: {
          reply_hi: 'ठीक है, रद्द कर दिया। कुछ और बताइए।',
          reply_en: 'Okay, cancelled. What else?',
          suggestions: [],
          engine: 'flow',
        },
      });
    }

    // Not a clear yes/no: treat it as a correction or a brand-new request.
    const { parsed, engine } = await interpret(rawText, parseCtx);
    if (isWriteIntent(parsed.intent)) {
      const merged = mergeWriteWithDraft(parsed, draft);
      return finish(processParsed(merged, engine, rawText, db, customers, today, now));
    }
    if (parsed.intent !== 'unknown') {
      // A query / greeting / help: drop the old draft and answer it.
      return finish(processParsed(parsed, engine, rawText, db, customers, today, now));
    }
    const correction = correctionFromDraft(draft, parsed, rawText);
    if (correction) {
      return finish(processParsed(correction, 'flow', rawText, db, customers, today, now));
    }
    return finish({
      state: { stage: 'confirming', draft },
      body: {
        reply_hi: "समझ नहीं आई। पक्का करने के लिए 'हाँ' या रद्द करने के लिए 'नहीं' कहिए।",
        reply_en: "I didn't catch that. Say 'yes' to confirm or 'no' to cancel.",
        suggestions: confirmSuggestions(),
        engine: 'flow',
        draft_id: draft.id,
      },
    });
  }

  // ---- Collecting a missing slot ----------------------------------------
  if (state.stage === 'collecting' && state.pending) {
    const pending = state.pending;
    const slot = pending.missing[0];
    if (slot) {
      const filled = fillPendingSlot(db, pending, slot, rawText, customers, today);
      if (filled.info) return finish(filled.info);
      if (filled.pending) {
        const next = filled.pending;
        if (next.missing.length === 0) {
          return finish(completePending(db, next, customers, today, now, 'flow'));
        }
        return finish(askMissing(db, next, customers, today, 'flow'));
      }
    }

    const { parsed, engine } = await interpret(rawText, parseCtx);
    if (parsed.intent !== 'unknown') {
      return finish(processParsed(parsed, engine, rawText, db, customers, today, now));
    }

    // Local fallback for a bare answer that didn't fit the strict fillers.
    if (slot) {
      if (slot === 'customer') {
        const mention = parsed.customer_id ? { customer: customers.find((c) => c.id === parsed.customer_id) } : matchCustomer(cleanText(rawText), customers);
        if (mention?.customer) {
          const next: PendingIntent = {
            ...pending,
            customer_id: mention.customer.id,
            missing: pending.missing.filter((s) => s !== 'customer'),
          };
          if (next.missing.length === 0) return finish(completePending(db, next, customers, today, now, 'flow'));
          return finish(askMissing(db, next, customers, today, 'flow'));
        }
      } else if (slot === 'qty' || slot === 'amount') {
        const ints = integerHits(cleanText(rawText));
        if (ints.length === 1) {
          const next: PendingIntent = { ...pending, missing: pending.missing.filter((s) => s !== slot) };
          if (slot === 'qty') {
            next.qty = ints[0].value;
            next.remove_all = false;
          } else {
            next.amount = ints[0].value;
          }
          if (next.missing.length === 0) return finish(completePending(db, next, customers, today, now, 'flow'));
          return finish(askMissing(db, next, customers, today, 'flow'));
        }
      }
    }
    return finish(askMissing(db, pending, customers, today, 'flow', true));
  }

  // ---- Idle ---------------------------------------------------------------
  const { parsed, engine } = await interpret(rawText, parseCtx);
  return finish(processParsed(parsed, engine, rawText, db, customers, today, now));
}
