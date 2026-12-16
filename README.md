# दब्बा हिसाब · Dabba Hisaab

**A voice-first order book and khata for home tiffin services.**

A tiffin aunty's phone buzzes all morning: _"aaj 3 tiffin"_, _"kal band"_, _"Sunday 10 tiffin"_, _"500 diye"_. Her hands are in atta, so she scrolls later and remembers half of it. Dabba Hisaab lets her **speak** these things in Hinglish. The agent reads each entry back, saves it only after she says "haan", and immediately updates:

- **how many tiffin to cook** for lunch/dinner (regulars minus time-off plus extras),
- **who owes what** (running khata, payments, reversals),
- a searchable log with reference codes (e.g. `DH-1009`).

> **Live demo:** [https://dabba-hisaab.vercel.app](https://dabba-hisaab.vercel.app) - open on Chrome/Edge, allow the mic, no login needed.
> **Code:** [https://github.com/powerxranger/dabba-hisaab](https://github.com/powerxranger/dabba-hisaab)
> **Video:** optional - the working live link above is the demo. A short real-person recording can be added later.
> **Everything in one page (submission hub):** [SUBMISSION.md](SUBMISSION.md)
> **Short submission note:** [NOTES.md](NOTES.md)
> **Prompt / language notes:** [docs/PROMPT.md](docs/PROMPT.md)

| Voice counter + receipt | Daily cooking count |
| --- | --- |
| ![Voice counter with a confirmed receipt](docs/screenshots/receipt.png) | ![Daily count card](docs/screenshots/daily-count.png) |

## Why this use case

- **One operator, real money.** A home tiffin service runs on a small set of regular customers. Mistakes are expensive: cook too little or too much, forget a pause, argue over a missed payment.
- **Voice is the natural interface.** The operator is cooking, packing or serving. She speaks Hinglish, not formal English; typing a structured form is slower and unnatural.
- **The useful outcome is structured.** The voice is not the product; the clean order count, receipts and customer ledger are. Every write is confirmed before it changes a number.

It was built for a home tiffin service rather than a restaurant or hostel mess because the operator is also the buyer and the workflow is small enough to work end-to-end in a few hours.

## What it does today

| The operator says (Roman Hinglish or Devanagari) | What happens |
| --- | --- |
| _"Gupta ji ka kal lunch band kar do"_ / _"गुप्ता जी का आज लंच बंद कर दो"_ | Resolves customer, date and meal, reads back, turns that meal off after "haan" and lowers the count |
| _"Gupta ji ka lunch chalu karo"_ | Restores a skipped regular meal |
| _"Rajesh bhaiya ke kal raat ke 2 extra tiffin bhejo"_ | Adds extra/on-demand tiffin, quotes the add-on charge, updates count |
| _"Gupta ji ke saare extra hata do"_ / _"ek extra kam karo"_ | Removes extras, recalculates total |
| _"Sharma ji ne paanch sau rupaye diye"_ | Records a payment, shows previous and new balance |
| _"Sharma ji ne poora hisaab de diya"_ or tap **पूरा हिसाब** when asked the amount | Pays off the current outstanding balance |
| _"Sharma ji ka payment wapas karo"_ / _"aakhri entry galat hai"_ | Reverses the latest unreversed payment (readback shows the new due) |
| _"Aaj ka hisaab"_, _"kal kitne tiffin banane hain"_, _"aaj lunch kitna banana hai"_ | Shows per-meal tiffin count with regular/extra/off breakdown and names |
| _"Sharma ji ka kitna baaki hai"_, _"sabka hisaab"_ | Shows one customer's full account or all dues |
| _"500 diye"_, _"Sharma ji ne payment kiya"_, _"Gupta ji ke extra tiffin"_ | Asks only for the missing detail (customer / amount / quantity) and continues |

A **new customer** can be added from the screen with a Hindi name for voice, rate per tiffin, regular lunch/dinner quantity and whether they start today or tomorrow. They are immediately usable by voice.

Example readback before any write:

> शर्मा जी से 500 रुपये का पेमेंट दर्ज करूँ? अभी 2,110 रुपये बाकी है; इसके बाद 1,610 रुपये बाकी रहेगा। हाँ या नहीं?

After confirmation the student-facing receipt-like card shows `DH-1009`, the dashboard's "today" total and "paid today" change, and the ledger gets a new entry.

### Screens

- **Voice counter** (dark card, left): big mic button, live transcript, conversation, confirmation chips, text fallback. Works in **Hinglish (Devanagari UI + Hindi/Hinglish speech)** or **English**; the agent's past replies switch language too.
- **Today's counter** (right): total tiffin, total dues, payments collected today, lunch/dinner boards with off/extra names, recent ledger with reference codes.
- **Customers & dues** (below): every customer with regular plan, per-tiffin rate and running balance; add-customer modal.
- **Reset demo** (header, two taps): restores the eight sample customers, sample changes and payments.

## Run it locally

**Requirements:** Node.js **22.5 or newer** (uses the built-in `node:sqlite`; no native database add-on) and Chrome or Edge for voice. No API keys are required - the built-in Hinglish rule parser handles the core workflow.

```bash
npm install
npm run build
npm start
# open http://localhost:8787
```

For development with hot reload:

```bash
npm run dev      # Vite at http://localhost:5173 (proxies /api to :8787)
```

Tests:

```bash
npm test         # 99 server tests: parser, ledger/domain, conversation state machine, LLM JSON mapping, sql.js snapshot adapter
```

Optional UI smoke flow (requires a running server on :8787 and Microsoft Edge; edit `executablePath` in the script if needed):

```bash
node scripts/ui-flow.mjs
```

**Voice input:** tap the orange mic, speak, then pause (or tap the mic again to stop). Chrome/Edge use the browser's speech recognition; on a laptop use headphones so the agent's voice isn't captured again. Microphone permission requires `localhost` or HTTPS. If speech recognition is unavailable, slow or noisy, the text box beside the mic uses exactly the same server flow.

**Privacy:** the app stores only the customer/ledger data and the current session's draft state - it does not record or upload audio, and it does not keep the conversation transcript. In Chrome/Edge the browser's own speech service processes the microphone audio (and, when an LLM key is configured, the transcript text goes to that provider). For real customer data, add consent, access control and a retention policy first.

**Demo data:** the SQLite file at `data/dabba.sqlite` is created and seeded on first run with 8 customers, sample offs/extras and three old payments (relative to the first-run date). Use **Reset demo** to restore it.

## Configuration

Copy `.env.example` to `.env` if you need to change anything:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP server port |
| `DATABASE_PATH` | `./data/dabba.sqlite` | SQLite file |
| `LLM_PROVIDER` | auto | `local` forces rules; `openai` or `gemini` picks that provider when its key exists |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | none; model defaults to `gpt-4o-mini` | Optional LLM interpretation |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | none; model defaults to `gemini-2.5-flash` | Optional LLM interpretation |

The LLM is **only an utterance-to-JSON interpreter**; it never computes totals or writes to the database. See [docs/PROMPT.md](docs/PROMPT.md) for the prompt, rules, mapping and fallbacks.

## How it works

```
Browser (React + Vite, served by Express in production)
  mic → Web Speech API (hi-IN / en-IN) → live transcript
  text fallback ─┐
                 ▼
  POST /api/turn { sessionId, text }
                 ▼
Express API ──► conversation state machine (server/conversation.ts)
                 │  interpret: optional LLM → local rule parser
                 │  resolve customer / date / meal / missing slots
                 │  prepareDraft()  ──►  readback + confirm card  (no DB write)
                 │  on spoken/clicked yes → commitDraft() in a transaction
                 ▼
             SQLite: customers, overrides, payments, ledger, sessions
                 │
                 ├─► dashboard data (counts, balances, recent ledger)
                 └─► reply_hi + reply_en + receipt/summary card
                        ▼
              speechSynthesis (hi-IN voice if present, else en-IN speaking Roman Hinglish)
```

Key design choices:

1. **Prepare, read back, then commit.** `prepareDraft()` validates the request against current data and returns the exact readback and receipt preview without writing. The draft id is stored in the session. `commitDraft()` re-validates (e.g. the cutoff/day or an existing change could have moved) inside one `BEGIN IMMEDIATE` transaction. If anything fails, nothing changes and the UI shows an **error card**, never a receipt.
2. **Dates and numbers are computed on the server.** The model/parser supplies `today` / `tomorrow` / a weekday; `resolveService()` applies lunch (11:00), dinner (18:00) and evening (16:00) rules in IST. The resolved date/meal is always read back.
3. **Idempotent commits.** Every draft has a UUID; the ledger has a unique `draft_id`. Retrying the same commit returns the original reference and does not double-write.
4. **Conservative language understanding.** Unknown phrasing yields "I didn't understand" with example chips. Two different customers in one sentence are flagged and the agent asks whose account. Missing slots are collected one at a time, with chips for customers, meal, quantity and full-balance payment. Low-confidence LLM output is treated as unknown and handed to the local parser.
5. **Corrections without editing history.** Payments are never edited: a reversal marks the original and inserts a negative entry, with a new ledger reference. Skips are reversed with "chalu karo". Extras are added/removed with audit entries.
6. **Two reply texts.** `reply_hi` is Devanagari/Hindi (with common English words in Devanagari); `reply_en` is Roman Hinglish/English. The browser uses a `hi-IN` voice when installed, otherwise it falls back to an `en-IN`/English voice speaking the Roman text. This matters on stock Windows Edge, which often has only Indian-English voices.

### Running khata model

- Each customer has a per-tiffin `rate`, regular `lunch` / `dinner` quantities, and a `regular_since` date. Regular charges accrue for each day from `regular_since` through **today**, except skipped meals.
- A meal can have one override per customer/day/meal: skipped, extra quantity, or both (extras are blocked while a meal is off; skipping a meal that had extras removes both, and the readback says so).
- Extras (including on-demand orders for customers with 0 regular tiffin) are charged once their service date is today or past; future extras affect counts but not the balance yet.
- Balance = regular tiffin + billable extras − **unreversed** payments. Overpaying creates an advance (negative balance).
- Counts for a future date start from regular baselines and only include customers whose `regular_since` is on/before that date.
- Today's count = regular tiffin not skipped + extras. It is the number to cook under the current entries.

## Verified vs. not yet verified

**Automated and checked in this build**

- 99 server tests covering numbers/dates/yes-no handling, Roman + Devanagari commands, seed counts and exact balances, skip/unskip/extras, payments, overpayments, reversals, duplicate/stale commits, no-op requests, multi-turn slot filling, corrections (including "4 nahi 3"), meal/day changes, count queries, balances, adding customers with today/tomorrow starts and Hindi-only names, off-topic-sentence rejection, LLM JSON mapping, and the sql.js snapshot adapter used on Vercel.
- Scripted Edge browser flows via Playwright - run against the production URL `https://dabba-hisaab.vercel.app` (and earlier localhost): text → confirm → receipt, payment, missing-quantity chips, English mode, add customer modal (starting tomorrow → ₹0 due, Hindi name shown as primary with Roman alias in English mode, Hindi-only entry accepted with a blank Roman field), demo reset, no console errors, desktop and mobile layouts. On the live URL this also exercises persistence across separate serverless requests via Vercel Blob.
- The mic button starts browser speech recognition, live interim text renders, stopping sends the transcript through the same turn API, and replies are spoken through `speechSynthesis` (checked in headless Edge with a fake media device).

**Real-user feedback so far**

- A real reviewer other than the builder used the live site via the **text input** on 16 Dec and found two real issues: a Hindi name entered in the add-customer form appeared only in English on the card, and an off-topic sentence containing "teen tiffin" was misread as a request to add 3 extra tiffins. Both are fixed in the current build (see [NOTES.md](NOTES.md)); the reviewer has not re-tested the fixes yet.
- The reviewer did not use a microphone, so a real human speaking Hinglish into the mic in a noisy room is still unverified. The mic pipeline itself has only been exercised by the builder through automation/headless audio; ASR accuracy, accent, echo and latency remain browser- and room-dependent.

**Not yet verified**

- Live LLM calls (no provider key with available credit was set up while building). The mapping and failure fallback are unit-tested; the network call still needs a smoke test with a real key. The live demo currently runs on the deterministic local parser.
- Optional: a short recording of the real person using it (the live link is already provided, which the brief allows in place of a video).

## Trade-offs and deliberately left out

- **No auth or multi-tenant accounts.** The prototype is one shared ledger. A public link lets any visitor add entries or reset demo data; fine for a controlled demo, not for real customer data. Deliberately left for a real pilot (owner passcode/login first).
- **No WhatsApp/Telegram messaging or UPI.** The operator's dashboard and receipts are the product. A receipt share link, WhatsApp voice-note ingestion or click-to-chat receipt would be the next integration; payment recording is manual, not a payment gateway.
- **Running khata, not monthly invoices.** No bill-close cycle, PDF invoices, rate history, mid-month plan edits, customer deletion or payment-date backdating. Rates are current values, so changing a rate later would recalculate history; there is no rate-edit UI.
- **Default date/meal rules are opinionated** (11:00 / 18:00 / 16:00 IST) and configurable only in `server/time.ts`. Every write is read back so a wrong default is visible before saving.
- **No streaming full-duplex audio.** Interaction is push-to-talk / tap-to-stop with one speaker at a time. That is robust in a noisy kitchen and avoids echo, but it is not a natural barge-in phone call.
- **Built-in SQLite** removed the native `better-sqlite3` dependency that crashed on this Node setup. Node's `node:sqlite` is still marked experimental in Node 22; production should either pin/verify the Node version or move to a hosted Postgres/SQLite service.
- **Hinglish parser coverage is finite when no LLM key is set.** It handles the demonstrated patterns and their common variants, not arbitrary conversation. The optional LLM exists for that gap and always falls back.
- **No offline/PWA, no native app, no extra languages, no avatar.** Not needed for this operator.

### If this had to serve 1,000 customers

- Auth + operator accounts, per-business tenancy and role-based access; hosted Postgres with backups.
- Server-side speech (e.g. a streaming Hinglish ASR/LLM/TTS pipeline with barge-in) instead of relying on browser Web Speech; recorded-audio evals per accent and noisy environment.
- Structured state machine for money operations with an append-only double-entry-style ledger, audit views, and explicit approval for exceptions.
- Notification outbox (receipt to customer, daily count to cook), rate plans, monthly bill close/export, and observability (turn latency, ASR failures, commit failures, cost per minute).
- WhatsApp/phone as primary channels; the backend turn API is already channel-agnostic.

## Project structure

```
server/
  index.ts          Express + SQLite startup
  app.ts            API routes, rate limit, static serving
  db.ts             SQLite adapter (node:sqlite), schema, demo seed/reset
  domain.ts         counts, balances, prepareDraft, commitDraft, addCustomer
  conversation.ts   state machine: confirming / collecting / idle, corrections, replies
  time.ts           IST dates, cutoffs, labels, Hindi/English formatting
  nlu/
    normalize.ts    cleaning, numbers, dates, meals, customer matching, yes/no
    local.ts        deterministic Hinglish intent parser
    llm.ts          optional OpenAI/Gemini JSON interpreter + mapping + prompt
  *.test.ts         99 vitest tests
shared/types.ts     shared request/response/dashboard types
src/                React UI (App, VoicePanel, Dashboard, CustomersSection, AddCustomerModal, useSpeech)
docs/PROMPT.md      prompt, rules and fallback explanation
docs/screenshots/   README images
api/                Vercel function entry points (turn, dashboard, health, customers, reset)
server/sqljs-db.ts  same Db interface on sql.js (WASM SQLite) for Vercel
server/vercel-store.ts  private Vercel Blob snapshot load/save
server/vercel.ts    shared Vercel request handler
vercel.json         Vercel build + function config (includes sql-wasm.wasm)
scripts/ui-flow.mjs optional Playwright smoke flow (set BASE_URL to test production)
Dockerfile, render.yaml, .env.example
```

## Deployment notes

**Current live deployment - Vercel.** The React app is static on Vercel's CDN; each `/api/*` route is a Node function. Because Vercel functions have no shared disk, the function deployment loads the newest SQLite snapshot from a private **Vercel Blob** store (`ledger/*.sqlite`), runs the same domain/conversation code on `sql.js` (SQLite WASM), and - before responding to any mutating endpoint - writes a new immutable snapshot and deletes old ones. Blob access is server-side only (`BLOB_READ_WRITE_TOKEN` + OIDC in Vercel env). This is a single-operator store: two people writing at the exact same moment can overwrite each other (last snapshot wins); a real multi-user pilot needs a transactional hosted database. The live demo has no auth, so treat it as a shared demo.

**Single-process / Docker.** `Dockerfile` builds the app and serves API + static files on port `8787` using local `node:sqlite` at `/app/data/dabba.sqlite`; `render.yaml` is an optional Render blueprint. On an ephemeral filesystem, data (including sessions mid-confirmation) resets on restart/redeploy - mount a persistent disk at `/app/data`, or swap the `server/db.ts` adapter for a hosted database, before using it for real. No secrets are baked into the image; optional provider keys come from environment variables.

## AI tools and credits

Built with an AI coding assistant (OpenCode) for implementation, tests and debugging, with the problem, scope and trade-offs chosen deliberately. Fonts: Baloo 2 and Mukta via `@fontsource` (SIL Open Font License). Everything else is original code and hand-written Hinglish copy. See [NOTES.md](NOTES.md) for the honest build/test log to update with real-user findings.
