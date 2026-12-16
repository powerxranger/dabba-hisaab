# Dabba Hisaab — submission note

**Links**

- **Live demo** (this is the working demo link, so no separate video needed): **https://dabba-hisaab.vercel.app**
- **Code, prompts and configs:** **https://github.com/powerxranger/dabba-hisaab**
- **Prompt + parser notes:** https://github.com/powerxranger/dabba-hisaab/blob/master/docs/PROMPT.md
- **Everything in one page:** https://github.com/powerxranger/dabba-hisaab/blob/master/SUBMISSION.md

## Who it is for and why I picked this

Its for people who run small home tiffin services. They have a few regular customers, take daily orders on WhatsApp, some customers pause or add extra tiffin, payments come in cash/UPI, and dues are in a notebook or just in their head. They are mostly cooking or packing, speak Hinglish, and every day they need two answers: how many tiffin to cook today, and who owes how much.

I picked this over a hostel mess or restaurant bot because here the person running it is both the user and the buyer, and real money is involved. Talking also fits the moment — "Gupta ji ka kal lunch band, Sharma ji ne 500 diye" is easier while packing tiffins than typing a form. My agent, Dabba Hisaab, reads the entry back, saves only after haan/yes, and then gives a receipt code, updates the cooking count and khata. It works without any API key using a local Hinglish parser. Gemini/OpenAI support is coded but I did not add a key, so the live site runs on the local parser.

## What broke and what I did

- **SQLite driver crashed.** `better-sqlite3` gave an access violation on this Node setup. Switched to built-in `node:sqlite` locally. For Vercel I used `sql.js` + private Vercel Blob snapshots.
- **First Vercel deploy — every API route 500.** Vercel kept my imports without `.js` extension. Added `.js` to the server and `api/` imports, redeployed, and then the full browser flow passed on the live URL.
- **Reviewer: name in Hindi field showed in English.** In English mode the customer card showed only the Roman name. Now customer cards and meal tags show the Hindi name first, with the Roman spelling as a small alias in English mode. Typing only in the Hindi field with the first field blank also works now.
- **Reviewer: off-topic sentence with "teen tiffin" became an order.** They typed some random/abusive lines; two got "not understood". One line ending _"...jo teen tiffin ek saath andar leti hai?"_ got read as +3 extra tiffin, asked which customer, then after "Rajesh bhaiya" and "Yes" it saved `DH-1010`. The readback did its job (no silent write) but parsing it as an order was wrong. Fixed the parser: question/off-topic words block add-extra, and a bare "N tiffin" without lagao/bhejo/extra only counts if the sentence is short and neutral. That line now returns not understood, and a name typed next opens no draft. Added tests.
- **Smaller bugs, with tests:** "kitna baaki hai" was treated as a count question; "do" was rejected while filling a missing number; two customers in one sentence silently picked one; a customer added at night was charged for an already-cooked meal (now starts today/tomorrow). A stale commit shows an error card and no receipt.
- **No LLM key:** Vercel AI Gateway needed a credit card on file (403), so I revoked the test key and left it off.
- **Voice fallback:** the test browser had no Hindi voice. Replies have Hindi and Roman Hinglish versions; if there is no `hi-IN` voice, the agent speaks Roman Hinglish with an Indian-English voice instead of reading Devanagari in an English voice.

## What the other person said or did

A real reviewer (not me) used the live site on 16 Dec and shared the session. They are not a tiffin-service operator. They used the text box, not the mic (the transcript has `??` and `Yes`).

- **Worked:** _"Rajesh bhaiya ke kal ke liye 2 extra tiffin"_ → readback of 2 extra, total 4 tiffin, ₹180 → "yes" → receipt `DH-1009`. Two random/abusive messages were correctly rejected with not-understood.
- **Broke:** _"He added name in hindi section and its added in english"_ (fixed above). The "teen tiffin" off-topic line became a +3 extra readback and then `DH-1010` after "Rajesh bhaiya" + "Yes" (fixed above).
- **Not yet:** the reviewer has not re-tested these fixes. No human other than me has spoken into the mic; the mic path is only checked via browser automation/headless audio, so real Hinglish voice accuracy, echo and latency in a room are unverified.

## What I left out

Login/multi-user accounts, WhatsApp/Telegram/UPI integration, monthly bill close and PDF invoices, rate history/customer editing, barge-in audio, extra languages, a native app, custom speech models. More detail is in the README.

## What I'd build next with one more week

1. Get 3–5 tiffin operators to use it on their own phone with real voice, fix the top misheard lines and try a proper Hinglish voice.
2. Monthly bill close + a shareable WhatsApp/PDF receipt per customer; click-to-chat first.
3. A proper hosted DB with login/backups, and an optional LLM parser tested on ~50 noisy Hinglish recordings.

## Tools and AI I used

- **AI coding assistant:** OpenCode (AI agent) for setup, code, tests, deployment and doc drafts.
- **Stack:** Node 22, Express 5, TypeScript, React 19 + Vite, CSS, browser Web Speech API, optional OpenAI/Gemini (not enabled), Vitest (99 tests), Playwright (Edge), GitHub, Vercel functions + private Vercel Blob + `sql.js`.
- **Fonts:** Baloo 2 and Mukta from `@fontsource` (OFL). No paid services, phone numbers, hardware or API keys were used.
