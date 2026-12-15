import type { CustomerRecord, IntentName, Meal, ParsedIntent } from '../../shared/types.js';
import { cleanText, matchCustomer } from './normalize.js';

export type LlmMode = 'local' | 'openai' | 'gemini';

export function getLlmMode(): LlmMode {
  const forced = (process.env.LLM_PROVIDER ?? '').trim().toLowerCase();
  if (forced === 'local' || forced === 'none' || forced === 'off') return 'local';
  if (forced === 'openai' && process.env.OPENAI_API_KEY) return 'openai';
  if (forced === 'gemini' && process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.OPENAI_API_KEY) return 'openai';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return 'local';
}

const ALLOWED_INTENTS: IntentName[] = [
  'skip',
  'unskip',
  'add_extra',
  'remove_extra',
  'payment',
  'reverse_payment',
  'daily_summary',
  'customer_balance',
  'all_balances',
  'help',
  'greeting',
  'unknown',
];

const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0,
  sun: 0,
  ravivar: 0,
  monday: 1,
  mon: 1,
  somvar: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  mangalvar: 2,
  wednesday: 3,
  wed: 3,
  budhvar: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  guruvar: 4,
  friday: 5,
  fri: 5,
  shukravar: 5,
  saturday: 6,
  sat: 6,
  shanivar: 6,
};

export function buildSystemPrompt(ctx: { customers: CustomerRecord[]; today: string; now: Date }): string {
  const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][
    new Date(`${ctx.today}T12:00:00Z`).getUTCDay()
  ];
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(ctx.now);
  const customerLines = ctx.customers.map((c) => {
    const lunch = c.regular_lunch_qty > 0 ? `regular lunch ${c.regular_lunch_qty}` : 'no regular lunch';
    const dinner = c.regular_dinner_qty > 0 ? `regular dinner ${c.regular_dinner_qty}` : 'no regular dinner';
    return `- ${c.name} (${c.name_hi || c.name}) — ${lunch}, ${dinner}, ₹${c.rate}/tiffin. Aliases: ${c.aliases.join(', ')}`;
  });
  return `You convert ONE spoken utterance from a home tiffin-service operator in India into a single JSON object. She speaks Hinglish (Hindi + English), Hindi (Devanagari), or English. You do not answer her, do not do arithmetic, and do not commit anything. The application validates and confirms every write action with her before saving.

Today is ${weekday}, ${ctx.today} (Asia/Kolkata). Current time: ${time} IST.

Customers:
${customerLines || '(none yet)'}

Return ONLY a JSON object with exactly these keys:
{
  "intent": "skip" | "unskip" | "add_extra" | "remove_extra" | "payment" | "reverse_payment" | "daily_summary" | "customer_balance" | "all_balances" | "help" | "greeting" | "unknown",
  "customer_name": string | null,
  "date_expr": "today" | "tomorrow" | "day_after" | weekday name | "YYYY-MM-DD" | null,
  "meal": "lunch" | "dinner" | "both" | null,
  "qty": integer | null,
  "amount": integer | null,
  "remove_all": boolean | null,
  "confidence": number between 0 and 1
}

Intent rules:
- skip: stop/cancel a regular or on-demand meal for a date, e.g. "Gupta ji ka kal lunch band", "Sharma ji ka dinner cancel kar do", "Verma aunty kal nahi lenge", "band kar do".
- unskip: turn a skipped meal back on, e.g. "Gupta ji ka lunch chalu karo", "band nahi karna".
- add_extra: add one or more extra/on-demand tiffin on top of the regular order. "Gupta ji ke 2 extra tiffin", "Rajesh bhaiya ke kal ke liye 3 tiffin aur bhejo". qty = number of EXTRA tiffin being added (not the new total). If quantity is not stated, qty = null.
- remove_extra: remove/cancel extra tiffin. "Gupta ji ke 2 extra hatao" -> qty 2. "Gupta ji ke saare extra hatao" or "extra nahi chahiye" -> remove_all true, qty null. "ek extra kam karo" -> qty 1.
- payment: the operator RECEIVED money from a customer. "Sharma ji ne 500 rupaye diye" -> amount 500. "Gupta ji ka payment 1000". If no amount is stated, amount = null.
- reverse_payment: undo/correct a recorded payment, e.g. "Sharma ji ka payment wapas karo", "Gupta ji ki aakhri entry galat hai", "payment cancel kar do". Do not put the amount in "amount" for this intent.
- daily_summary: asking how many tiffin to cook / daily count. "aaj ka hisaab", "kal kitne tiffin", "aaj lunch kitna banana hai", "kitne tiffin hain". If no meal is mentioned, meal = null. If no date is mentioned, date_expr = null.
- customer_balance: asking how much one customer owes. "Sharma ji ka kitna baaki hai", "Gupta ji ka hisaab batao".
- all_balances: total dues across everyone. "sabka kitna baaki hai", "total outstanding", "sabka hisaab".
- help / greeting / unknown: self-explanatory. Use unknown whenever you are not confident; never invent a customer, quantity, amount, date, or meal.

Slot rules:
- customer_name: use the matching customer from the list above. The list is the complete customer list. If the utterance mentions two different customers, set intent unknown and confidence 0.2. If no customer is mentioned, null.
- date_expr: null if she does not say a date. "aaj" -> "today"; "kal"/"tomorrow" -> "tomorrow"; "parson" -> "day_after"; a weekday like "Sunday"/"itvaar" -> its English weekday name. Convert any explicit date ("20 December") to YYYY-MM-DD using today's date as the reference, never in the past. Do not guess a date from the meal name.
- meal: null if she does not say lunch/dinner/raat/दोपहर etc. "lunch aur dinner" -> "both". Do not default a meal.
- qty and amount must be plain positive integers in tiffin / rupees. Convert Hindi numbers: "dedh sau" -> 150, "do sau pachas" -> 250. If the utterance is only a number like "do" or "500", intent unknown (the app handles slot answers separately).
- confidence: your honest confidence, 0 to 1.

Examples:
"Gupta ji ka aaj lunch band kar do" -> {"intent":"skip","customer_name":"Gupta ji","date_expr":"today","meal":"lunch","qty":null,"amount":null,"remove_all":null,"confidence":0.97}
"Rajesh bhaiya ke kal raat ke 2 extra tiffin bhejo" -> {"intent":"add_extra","customer_name":"Rajesh bhaiya","date_expr":"tomorrow","meal":"dinner","qty":2,"amount":null,"remove_all":null,"confidence":0.95}
"Sharma ji ne paanch sau rupaye diye" -> {"intent":"payment","customer_name":"Sharma ji","date_expr":null,"meal":null,"qty":null,"amount":500,"remove_all":null,"confidence":0.97}
"Aaj lunch kitne tiffin banenge" -> {"intent":"daily_summary","customer_name":null,"date_expr":"today","meal":"lunch","qty":null,"amount":null,"remove_all":null,"confidence":0.96}
"Gupta ji ke saare extra hata do" -> {"intent":"remove_extra","customer_name":"Gupta ji","date_expr":null,"meal":null,"qty":null,"amount":null,"remove_all":true,"confidence":0.94}`;
}

function stripFences(text: string): string {
  let t = text.trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first !== -1 && last > first) t = t.slice(first, last + 1);
  return t;
}

function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function mapLlmJson(rawJson: unknown, ctx: { customers: CustomerRecord[] }): ParsedIntent | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const obj = rawJson as Record<string, unknown>;
  const intent = String(obj.intent ?? 'unknown') as IntentName;
  if (!ALLOWED_INTENTS.includes(intent)) return null;

  const out: ParsedIntent = {
    intent,
    customer_id: null,
    customer_name: null,
    date_expr: null,
    weekday: null,
    meal: null,
    qty: null,
    amount: null,
    remove_all: null,
    ambiguous_customer: false,
    confidence: typeof obj.confidence === 'number' ? obj.confidence : 0.7,
    engine: 'llm',
  };

  if (typeof obj.customer_name === 'string' && obj.customer_name.trim()) {
    const mention = matchCustomer(cleanText(obj.customer_name), ctx.customers);
    if (mention.customer) {
      out.customer_id = mention.customer.id;
      out.customer_name = mention.customer.name;
    } else if (mention.ambiguous && mention.ambiguous.length > 1) {
      out.ambiguous_customer = true;
    }
  }

  const dateRaw = typeof obj.date_expr === 'string' ? obj.date_expr.trim().toLowerCase() : null;
  if (dateRaw) {
    if (dateRaw === 'today' || dateRaw === 'tomorrow' || dateRaw === 'day_after') {
      out.date_expr = dateRaw;
    } else if (dateRaw in WEEKDAY_INDEX) {
      out.date_expr = 'weekday';
      out.weekday = WEEKDAY_INDEX[dateRaw];
    } else if (isValidIsoDate(dateRaw)) {
      out.date_expr = dateRaw;
    }
  }

  if (obj.meal === 'lunch' || obj.meal === 'dinner' || obj.meal === 'both') out.meal = obj.meal as Meal | 'both';

  if (typeof obj.qty === 'number' && Number.isInteger(obj.qty) && obj.qty > 0) out.qty = obj.qty;
  if (typeof obj.amount === 'number' && Number.isInteger(obj.amount) && obj.amount > 0) out.amount = obj.amount;
  if (typeof obj.remove_all === 'boolean') out.remove_all = obj.remove_all;

  return out;
}

async function fetchWithTimeout(url: string, init: RequestInit, ms = 9000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAi(system: string, userText: string): Promise<unknown | null> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  const model = process.env.OPENAI_MODEL || process.env.LLM_MODEL || 'gpt-4o-mini';
  const res = await fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userText },
      ],
    }),
  });
  if (!res.ok) {
    console.warn(`[llm] OpenAI error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return null;
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = data.choices?.[0]?.message?.content;
  if (!content) return null;
  return JSON.parse(stripFences(content));
}

async function callGemini(system: string, userText: string): Promise<unknown | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const model = process.env.GEMINI_MODEL || process.env.LLM_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) {
    console.warn(`[llm] Gemini error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return null;
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const content = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
  if (!content) return null;
  return JSON.parse(stripFences(content));
}

/**
 * Parse an utterance with the configured LLM. Returns null on any failure so
 * the caller can fall back to the local parser. This function never throws.
 */
export async function parseWithLlm(
  rawText: string,
  ctx: { customers: CustomerRecord[]; today: string; now: Date },
): Promise<ParsedIntent | null> {
  const mode = getLlmMode();
  if (mode === 'local') return null;
  try {
    const system = buildSystemPrompt(ctx);
    const json = mode === 'openai' ? await callOpenAi(system, rawText) : await callGemini(system, rawText);
    if (!json) return null;
    const parsed = mapLlmJson(json, ctx);
    if (!parsed) return null;
    if (parsed.intent === 'unknown') return parsed;
    // Low-confidence guesses must not turn into drafts. Returning "unknown"
    // lets the caller try the rule-based parser (and then ask for clarification).
    if ((parsed.confidence ?? 1) < 0.4) return { ...parsed, intent: 'unknown' };
    return parsed;
  } catch (err) {
    console.warn('[llm] parse failed, using local fallback:', err instanceof Error ? err.message : String(err));
    return null;
  }
}
