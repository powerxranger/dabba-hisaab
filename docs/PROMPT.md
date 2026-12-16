# Prompts and language understanding

Dabba Hisaab works with **no AI key at all**: the default is a deterministic, rule-based Hinglish parser (`server/nlu/local.ts`). If `GEMINI_API_KEY` or `OPENAI_API_KEY` is configured, an LLM is used as an optional first-pass interpreter for more varied phrasing.

The LLM **only turns one utterance into JSON intent slots**. It never does arithmetic, never sees or changes balances, never gets database access and never commits anything. Dates, customers, totals, policy and confirmation are all resolved by server code.

## Optional LLM system prompt

Source of truth: `buildSystemPrompt()` in `server/nlu/llm.ts`. The prompt is rebuilt on each call with today's IST date/time and the live customer list, so the model can map spoken names/aliases to real customers.

```text
You convert ONE spoken utterance from a home tiffin-service operator in India into a single JSON object. She speaks Hinglish (Hindi + English), Hindi (Devanagari), or English. You do not answer her, do not do arithmetic, and do not commit anything. The application validates and confirms every write action with her before saving.

Today is <weekday>, <YYYY-MM-DD> (Asia/Kolkata). Current time: <HH:MM> IST.

Customers:
- <name> (<name_hi>) - regular lunch <n>, regular dinner <n>, ₹<rate>/tiffin. Aliases: ...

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
```

The rest of the prompt defines each intent with Hinglish examples, slot rules (`date_expr` is `null` when no date is spoken; `meal` is `null` when no meal is spoken; never invent a customer, quantity, amount, date or meal; convert Hindi numbers like `dedh sau` → 150, `do sau pachas` → 250) and a handful of worked examples. Read the exact current text in code.

### What the server does with the LLM JSON

1. `mapLlmJson()` validates the intent against an allow-list, drops fractional/negative numbers, recognises `today` / `tomorrow` / `day_after` / weekdays / valid ISO dates, and resolves `customer_name` against the real customer list using the same alias matcher as the local parser. Unknown names become `null` (the agent asks who).
2. Confidence below `0.4` is treated as `unknown`; the local parser is tried next. Any network error, timeout (9 s), bad JSON or unexpected response falls back to the local parser.
3. Server state machine (`server/conversation.ts`) applies date/meal defaults, resolves missing slots over multiple turns, prepares a draft via `prepareDraft()` and only then asks for a spoken yes/no.
4. `commitDraft()` re-validates inside a SQLite transaction. LLM output can never write directly.

### Provider configuration

- OpenAI: `LLM_PROVIDER=openai`, `OPENAI_API_KEY=...`, optional `OPENAI_MODEL` (default `gpt-4o-mini`).
- Gemini: `LLM_PROVIDER=gemini`, `GEMINI_API_KEY=...`, optional `GEMINI_MODEL` (default `gemini-2.5-flash`).
- Force deterministic mode: `LLM_PROVIDER=local`.

Calls are plain REST `fetch` (no vendor SDK). Temperature is 0 and JSON output is requested where supported.

## Deterministic local parser

Covered without any key, in Roman Hinglish and Devanagari:

- **Skip / cancel a meal**: _Gupta ji ka kal lunch band kar do_, _गुप्ता जी का आज लंच बंद कर दो_, _Verma aunty kal nahi lenge_
- **Turn a skipped meal back on**: _Gupta ji ka lunch chalu karo_, _लंच चालू करो_
- **Extra / on-demand tiffin**: _Rajesh bhaiya ke kal raat ke 2 extra tiffin bhejo_, _Gupta ji ke do tiffin aur bhejo_, _गुप्ता जी के दो एक्स्ट्रा कम करो_ (remove)
- **Payments**: _Sharma ji ne 500 rupaye diye_, _शर्मा जी ने पाँच सौ रुपये दिए_, _poora hisaab de diya_ (full outstanding)
- **Reverse last payment**: _Sharma ji ka payment wapas karo_, _गुप्ता जी की आखिरी एंट्री गलत है_
- **Counts**: _aaj ka hisaab_, _kal kitne tiffin banane hain_, _aaj lunch kitna banana hai_, _कल कितने टिफिन बनेंगे_
- **Balances**: _Sharma ji ka kitna baaki hai_, _sabka hisaab_, _kitna baaki hai_ (then choose a name)
- **Help / greeting / unknown**: falls back with example utterances; never guesses a write.

Date expressions: today/tomorrow/day-after, weekdays, plus `aaj`, `kal`, `parson`, `somvar`… in either script. Numbers: digits, Devanagari digits, English words, and Hindi number words including compounds (`do sau pachas` → 250, `dedh sau` → 150).

### Default date and meal inference

The operator rarely says the full date and meal. The server resolves what was left out and always **reads the resolved choice back before writing**:

| Spoken | At 1:00 pm, 15 Dec | Resolved |
|---|---|---|
| lunch, no date | before 11:00 am → lunch today; otherwise | tomorrow lunch |
| dinner, no date | before 6:00 pm → dinner today; otherwise | tomorrow dinner |
| no meal, no date | before 11 am → lunch today; before 6 pm → dinner today; otherwise | tomorrow lunch |
| `aaj`, no meal | before 4 pm → lunch today; otherwise | dinner today |
| `kal`, no meal | first meal of that day | lunch |
| weekday | next occurrence, including today | that day (lunch if no meal) |

Lunch cutoff = 11:00 IST, dinner cutoff = 18:00 IST. `EVENING_SWITCH_MIN` = 16:00 IST. These live in `server/time.ts`.

## Spoken reply text

Replies are generated in code (`server/domain.ts`, `server/conversation.ts`) in two parallel versions:

- `reply_hi`: Devanagari/Hindi with common English words in Devanagari, used on screen in Hinglish mode and spoken by a `hi-IN` voice if the browser has one.
- `reply_en`: Roman Hinglish/English, used on screen in English mode and spoken by an `en-IN`/English voice when no Hindi voice is installed.

This fallback matters: headless Edge on Windows had no `hi-IN` voice, so the agent automatically spoke the Roman Hinglish version with Microsoft Heera (`en-IN`) instead of reading Devanagari with an English voice.
