# Comsync FDE Intern task - my submission

**Option 1 : Voice agent - Dabba Hisaab**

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
3. Allow the microphone; headphones are better so the agent's voice isn't captured again. Tap the orange mic, speak in Hinglish, then pause. Or type in the box beside the mic - both use the same flow.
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

### Short note (if there is a separate note box; short version of NOTES.md)

```text
Who for / why: people running small home tiffin services. They take daily orders from regular customers on WhatsApp, some pause or add extra tiffin, payments come in cash/UPI, and dues are in a notebook or just in their head. They are mostly cooking or packing, speak Hinglish, and every day they just need to know 2 things - how many tiffin to cook today and who owes how much. I picked this because the person running it is both the user and the buyer, real money is involved, and talking is easier than typing when hands are busy. Dabba Hisaab reads back every entry, saves only after haan/yes, and gives a receipt code, cooking count and khata. I did not add any API key, it runs on a local Hinglish parser.

What broke and what I did:
- SQLite driver was crashing on this Node setup, so I moved to built-in node:sqlite locally, and sql.js + private Vercel Blob on Vercel.
- First Vercel deploy gave 500 on API routes because imports had no .js extension. Added .js, redeployed, then the browser flow passed on the live URL.
- My reviewer added a name in the Hindi field and it showed in English. Fixed - cards and meal tags now show the Hindi name first, Roman name as a small alias in English mode. Hindi-only entry with a blank first field also works now.
- My reviewer tried some random/abusive lines. Two got "not understood". One line ending "...jo teen tiffin ek saath andar leti hai?" was wrongly treated as 3 extra tiffin. It asked which customer, then after "Rajesh bhaiya" + "Yes" it saved DH-1010. The readback stopped it from being silent, but parsing it as an order was wrong. Fixed the parser - question/off-topic words block add-extra, and a bare "N tiffin" without lagao/bhejo/extra only counts if the sentence is short and normal. Now that line says not understood and the next name opens no draft. Added tests.
- Smaller ones: "kitna baaki hai" was read as a count question, "do" was rejected while filling a missing number, two customers in one sentence silently picked one, and a customer added at night was charged for an already cooked meal (now starts today/tomorrow). Fixed and tested.
- LLM key: did not add one. Vercel AI Gateway needed a credit card on file (403), so I revoked the test key and kept the local parser.

What the other person said or did: a real reviewer (not me) used the live site on 16 Dec. Not a tiffin-service operator. They used the text box, not the mic.
- Worked: "Rajesh bhaiya ke kal ke liye 2 extra tiffin" -> readback of 2 extra, total 4 tiffin, Rs 180 -> "yes" -> receipt DH-1009. Two random/abusive messages were rejected properly.
- Broke: "He added name in hindi section and its added in english" and the "teen tiffin" off-topic line became a +3 extra readback and DH-1010 (both fixed above).
- Not yet: they have not re-tested the fixes. No human other than me has spoken into the mic; the mic path is only checked via browser automation/headless audio. So real Hinglish voice accuracy, echo and latency in a room are still unverified.

What I left out: login/multi-user accounts, WhatsApp/Telegram/UPI, monthly bill close/PDF invoices, rate history and customer editing, barge-in audio, extra languages, a native app, custom speech models. More in the README.

Next week: 1) get 3-5 tiffin operators to use it with real voice, fix the top misheard lines and try a proper Hinglish voice. 2) monthly bill close with a shareable WhatsApp/PDF receipt per customer. 3) a proper hosted DB with login/backups, and an optional LLM parser tested on ~50 noisy Hinglish recordings.

Tools/AI: OpenCode (AI agent) for setup, code, tests, deployment and doc drafts. Stack - Node 22, Express 5, TypeScript, React 19 + Vite, browser Web Speech API, optional OpenAI/Gemini (not enabled), Vitest (99 tests), Playwright Edge, GitHub, Vercel + private Vercel Blob + sql.js. Fonts Baloo 2 and Mukta from fontsource. No paid services, phone numbers, hardware or API keys used.
```
