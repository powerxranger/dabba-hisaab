# Comsync FDE Intern task — my submission

**Option 1 : Voice agent — “Dabba Hisaab”**

This is the single link for everything: live demo, code, short note and form answers.

## All links

| What | Link |
| --- | --- |
| **Live demo** (submitted in place of a video) | **https://dabba-hisaab.vercel.app** |
| **Code, prompts and configs** | **https://github.com/powerxranger/dabba-hisaab** |
| **Short note** | **https://github.com/powerxranger/dabba-hisaab/blob/master/NOTES.md** |
| README (setup, trade-offs, architecture, 1,000-user plan) | https://github.com/powerxranger/dabba-hisaab/blob/master/README.md |
| Prompt + parser notes | https://github.com/powerxranger/dabba-hisaab/blob/master/docs/PROMPT.md |

## How to try the live demo

1. Open **https://dabba-hisaab.vercel.app** in Chrome or Edge (phone or laptop).
2. Tap **डेमो रीसेट** twice if the data looks old. It loads 8 sample customers, today's offs/extras and old payments.
3. Allow the microphone; headphones are better so the agent's voice isn't captured again. Tap the orange mic, speak in Hinglish, then pause. Or type in the box beside the mic — both use the same flow.
4. Try: _"Gupta ji ka aaj lunch band kar do"_, _"Sharma ji ne 500 rupaye diye"_, _"kal kitne tiffin banane hain?"_. Every write is read back and saved only after **haan / yes**.
5. It's a shared, no-login demo on the free Vercel plan; first load can take a few seconds.

## What it is

A Hinglish voice order book and khata for a home tiffin-service operator. One person cooks for regular customers, takes daily orders on WhatsApp, pauses/adds tiffin, collects payments, and keeps dues in a notebook or in her head. She needs two answers daily: how many tiffin to cook, and who owes how much. Dabba Hisaab lets her just say it, reads it back, saves it only after "haan", then gives a receipt code, updates the cooking count and the customer's khata. It works without any API key using the built-in Hinglish parser.

## Form answers (casual, copy-paste)

### Which option did you build?

```text
Option 1 : Voice agent
```

### Please provide links and documentation as shareable links in this answer.

```text
I built Option 1: Voice agent. I made Dabba Hisaab - a Hinglish voice agent for people running small home tiffin services. They can speak orders, extras, payments etc and it updates the cooking count + customer khata. Every entry is read back and only saved after you say yes/haan.

Everything in one place: https://github.com/powerxranger/dabba-hisaab/blob/master/SUBMISSION.md

Live demo: https://dabba-hisaab.vercel.app
Code + prompts + configs: https://github.com/powerxranger/dabba-hisaab
Short note: https://github.com/powerxranger/dabba-hisaab/blob/master/NOTES.md

To try: open the live link in Chrome/Edge, allow mic (headphones better), tap orange mic and speak, or type in the box next to it. Click "डेमो रीसेट" twice first if the data looks old. No login needed.
```

### Short note (if there is a separate box; full version is in NOTES.md)

```text
Who for / why: people running small home tiffin services. They take daily orders on WhatsApp, some pause or add extra tiffin, payments come in cash/UPI, and dues are in a notebook or in their head. They are mostly cooking or packing, speak Hinglish, and every day they just need 2 answers - how many tiffin to cook today, and who owes how much. I picked this because the person running it is both the user and the buyer, real money is involved, and speaking is easier than typing when hands are busy. The agent reads everything back and saves only after haan/yes, then gives a receipt code, cooking count and khata. No API key needed - it runs on a local Hinglish parser.

What broke / what I did:
- SQLite driver was crashing on this Node setup -> switched to built-in node:sqlite, and on Vercel used sql.js + private Vercel Blob snapshots.
- First Vercel deploy gave 500 on all API routes because imports had no .js extension -> added .js, redeployed, full browser flow passed on live URL.
- My reviewer added a name in Hindi field and it showed in English -> cards and meal tags now show Hindi name first, Roman name as small alias in English mode. Hindi-only entry with blank first field also works now.
- My reviewer tried random/abusive lines. Two got "not understood". One off-topic line "...jo teen tiffin ek saath andar leti hai?" was read as +3 extra tiffin, asked which customer, then after "Rajesh bhaiya" + "Yes" saved DH-1010. Readback stopped it from being silent but parsing was wrong. Fixed parser: question/off-topic words block add-extra, and bare "N tiffin" without lagao/bhejo/extra only counts if sentence is short and neutral. Added tests. Now it says not understood and next name opens no draft.
- Smaller fixes: "kitna baaki hai" treated as count question; "do" rejected while filling missing number; two customers in one sentence silently picking one; customer added at night charged for already cooked meal (now starts today/tomorrow). Stale commit shows error card, no receipt.
- No LLM key added: Vercel AI Gateway needed credit card on file (403), so I revoked the test key and kept local parser.
- Voice fallback: test browser had no Hindi voice, so replies have Hindi + Roman Hinglish; if no hi-IN voice, agent speaks Roman Hinglish with Indian-English voice.

Other person: a real reviewer (not me) used the live site on 16 Dec. Not a tiffin service operator. They used text box, not mic.
- Worked: "Rajesh bhaiya ke kal ke liye 2 extra tiffin" -> readback of 2 extra, total 4, Rs 180 -> "yes" -> receipt DH-1009. Two random/abusive messages were rejected properly.
- Broke: "He added name in hindi section and its added in english" (fixed). The "teen tiffin" off-topic line became +3 extra readback and DH-1010 after "Rajesh bhaiya" + "Yes" (fixed).
- Not yet: they have not re-tested fixes. No human other than me has spoken into mic; mic path is checked only via browser automation/headless audio, so real Hinglish voice accuracy, echo and latency in a room are still unverified.

Left out: login/multi-user accounts, WhatsApp/Telegram/UPI, monthly bill close/PDF, rate history/customer editing, barge-in audio, extra languages, native app, custom speech models.

Next week: 1) get 3-5 tiffin operators to use it on their phone with real voice, fix top misheard lines and try proper Hinglish voice. 2) monthly bill close + shareable WhatsApp/PDF receipt. 3) proper hosted DB with login/backups, and optional LLM tested on ~50 noisy Hinglish recordings.

Tools/AI: OpenCode (AI coding agent) for setup, code, tests, deploy and doc drafts. Stack: Node 22, Express 5, TypeScript, React 19 + Vite, browser Web Speech API, optional OpenAI/Gemini (not enabled), Vitest (99 tests), Playwright Edge, GitHub, Vercel + private Vercel Blob + sql.js. Fonts Baloo 2 + Mukta from fontsource. No paid services, phone numbers, hardware or API keys used.
```
