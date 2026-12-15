# Dabba Hisaab — short submission note

**Links**

- Live demo: **https://dabba-hisaab.vercel.app** (Chrome/Edge, allow mic; text box works too)
- Video: _optional — the live link above is the working demo; add a short recording if a real tester is available._
- Code, prompts and configs: **https://github.com/powerxranger/dabba-hisaab**
- This note: `NOTES.md` in the repo

---

## Who it is for and why I picked this

For a person running a small home tiffin service — someone who cooks for a few regular customers, takes daily orders on WhatsApp, and keeps dues in a notebook or in her head. Her hands are usually busy, she speaks Hinglish, and the two questions that matter every day are: **how many tiffin do I cook today?** and **who owes me how much?**

I picked this over a hostel-mess or restaurant bot because the operator is both the user and the buyer, the workflow has real money in it, and voice genuinely fits: she can say _"Gupta ji ka kal lunch band, Sharma ji ne 500 diye"_ while packing tiffins. The agent reads everything back, writes nothing until she says "haan", and turns it into a clean cooking count, a receipt code and a running khata.

## What works today

- Hinglish (Roman or Devanagari) voice/text for: turning a meal off or back on, extra/on-demand tiffin, removing extras, payments, full-balance payments, reversing the last payment, daily cooking counts, one customer's account, all dues, and adding a new customer.
- Every write goes through **prepare → spoken readback → explicit yes → commit**. The readback is computed from server-side data (customer, resolved date/meal, quantities, rupee effect). If the commit fails, the UI shows an error card and no receipt; nothing is half-saved.
- Lunch/dinner defaults in IST (11:00 / 18:00 cutoffs, 16:00 evening switch), with the resolved date and meal always read back.
- Dashboard: today's tiffin count by meal, off/extra names, total dues, payments collected today, recent ledger with reference codes, customer balances, reset demo.
- Works without any API key using a deterministic local parser; optional Gemini/OpenAI interpretation is wired for freer phrasing and falls back safely. The live demo currently runs on the local parser because no funded LLM key was available.
- Hosted at **https://dabba-hisaab.vercel.app** (Vercel functions + private Vercel Blob snapshots via a sql.js SQLite adapter) and at **https://github.com/powerxranger/dabba-hisaab**.
- 96 automated tests + scripted Edge browser flows pass on localhost and against the live Vercel URL.

## What broke, and what I did about it

1. **Database driver crashed on this Node setup.** `better-sqlite3` (native add-on) exited with an access violation on every call under Node 22.13 here. Replaced it with Node's built-in `node:sqlite` behind a tiny synchronous adapter (`server/db.ts`), and wrote my own transaction helper. No native build step now; Node 22.5+ is required.
2. **"Kitna baaki hai?" was being treated as a cooking-count question.** The parser matched "kitna" as a count query. Added a rule: due-words without a customer or "sabka/total" route to a balance question, so the agent asks whose account. Covered by a test.
3. **Two customers in one sentence silently picked one.** The matcher took the longest matching name (`"Gupta ji aur Sharma ji ka lunch band"` → Sharma only). It now returns both and asks which customer, with chips. Also kept a guard so "Ravi" inside "Ravi Kumar" still resolves to one person.
4. **Hindi number words failed in slot-filling.** _"Gupta ji ke extra tiffin"_ → _"do"_ was rejected because the strict numeric filler check only accepted digits/known words. Rewrote it to accept any single numeric phrase spanning the answer, including `do sau pachas` → 250, and added username correction handling (`"nahi, 3"`, `"nahi, 4 extra karo"`, `"nahi, kal karo"`, `"nahi, dinner"`).
5. **Adding a customer charged them for a meal they never got.** New regulars were counted/charged from today even when added at night. Regular counts now respect `regular_since`; the add-customer modal asks **आज से / कल से** (today/tomorrow) and the dashboard excludes not-yet-started customers.
6. **Confirming failed when I manually changed the meal behind the agent's back.** Commit revalidation now throws, the agent says it could not save, shows an error card, and writes no receipt. Tested explicitly.
7. **Browser voice fallback.** Stock headless Edge had no `hi-IN` voice, only `en-IN` and `en-US`. The agent now sends both Hindi and Roman-Hinglish reply text and automatically speaks Roman Hinglish with an Indian-English voice when no Hindi voice exists, instead of reading Devanagari with an English voice.
8. **First Vercel deploy returned 500 on every API route.** Vercel's Node runtime compiles each traced TypeScript file separately and keeps ESM imports as-is, so extensionless imports like `../server/vercel` failed at runtime. Added explicit `.js` extensions to relative imports in `server/` and the `api/` entries; redeployed. Then the API worked, and the full Playwright flow passed against production.
9. **LLM via Vercel AI Gateway was blocked.** I tried the team's gateway with an OIDC token and a short-lived Token-Pass API key; both returned 403 because the Vercel account has no credit card on file for AI Gateway credit. I revoked the key I created and left the app on the local parser. (Still needs a Gemini/OpenAI key to enable freer phrasing.)

Not yet tested by a second person, so the real-user failure log is still empty below. That is deliberate — I did not want to invent it.

## What the other person said or did

_[NOT YET DONE as of this writing: no second person has been arranged. Do not invent a tester or a quote. If nobody can try it before the deadline, say that plainly here and below rather than using a dummy/fake person.]_

Suggested shape once a real person tries it (keep it short, use their words):

- **Who tried it:** e.g. _"My aunt who runs a tiffin service for ~20 customers, on 18 Dec, on my laptop with headphones."_
- **What they did:** did they start without instructions? Did they say commands in their own words? Did they use the chips or the mic?
- **Where it went wrong:** exact moment (e.g. ASR misheard a name, the agent's voice was picked up by the mic, they didn't understand "extra", a correction was missed).
- **What they said:** one or two direct quotes, positive or negative.
- **What I changed because of it:** e.g. prompt, default meal, a missing phrase, chip labels. Leave unfixed items in the failure log with "not fixed because…".

## What I deliberately left out

Login/passcode and multi-tenant accounts; WhatsApp/Telegram/UPI integrations; monthly bill close and PDF invoices; rate history and customer editing; barge-in/full-duplex audio; extra languages; a native app; custom ASR/TTS. Reasons and the 1,000-customer plan are in the README.

## What I'd build next with one more week

1. Real-user feedback loop: 3–5 tiffin operators try it on their own phones; fix the top failure phrases and add a real Hindi voice.
2. A monthly bill-close screen with a shareable PDF/WhatsApp receipt for each customer; click-to-chat receipts first, official WhatsApp API only if customers ask for it.
3. Optional LLM key enabled by default for freer Hinglish, with an eval sheet of 50 recorded Hinglish utterances (accent/noise variants) and a fallback threshold.
4. Hosted DB + login + backups; outbox for daily count notifications; audit view for every change including reversals.

## Tools and AI I used

- **AI coding assistant:** OpenCode (AI agent) for scaffolding, implementation, tests and docs; I [reviewed / changed — add your own line here] every part I am submitting and can explain the flow.
- **Stack:** Node.js 22 (`node:sqlite` locally), Express 5, TypeScript, React 19 + Vite, plain CSS; browser Web Speech API for STT/TTS; optional OpenAI or Gemini REST for intent JSON only; Vitest; Playwright (Edge) for UI smoke checks; hosted on Vercel (Node functions + private Vercel Blob + sql.js WASM SQLite); GitHub CLI and Vercel CLI for publishing.
- **Assets:** Baloo 2 + Mukta fonts via `@fontsource` (SIL OFL); all UI/code/text otherwise original. No paid services, phone numbers or hardware were used.
