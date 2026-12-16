import { chromium } from 'playwright-core';
import fs from 'node:fs';
import assert from 'node:assert/strict';

fs.mkdirSync('screenshots', { recursive: true });
const BASE = process.env.BASE_URL || 'http://localhost:8787';
const resetRes = await fetch(`${BASE}/api/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
const resetJson = await resetRes.json();
// Balances grow with the calendar date, so derive Sharma ji's starting balance
// from the freshly seeded dashboard instead of hardcoding one day's number.
const sharmaBefore = resetJson.dashboard.customers.find((c) => c.name === 'Sharma ji').balance;
const sharmaAfter = sharmaBefore - 500;
const inrDigits = (n) => Math.abs(n).toLocaleString('en-IN');

const executablePath = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

async function sendText(text) {
  const input = page.locator('.type-input');
  await input.fill(text);
  await input.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.mic-button')?.classList.contains('is-busy'), null, { timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector('.msg-pending'), null, { timeout: 10000 });
  await page.waitForTimeout(250);
}

async function lastAgentText() {
  return page.locator('.msg-agent .bubble').last().innerText();
}

await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await page.waitForSelector('.voice-card');
await page.waitForTimeout(700);

// 1. Query flow via text input
await sendText('कल कितने टिफिन बनाने हैं?');
assert.equal(await page.locator('.result-card.kind-summary').count(), 1);
const summaryText = await page.locator('.result-card.kind-summary').last().innerText();
assert.match(summaryText, /Lunch|लंच/);
assert.match(summaryText, /9/);
await page.screenshot({ path: 'screenshots/10-summary.png', fullPage: false });
console.log('summary ok:', summaryText.split('\n').slice(0, 3).join(' | '));

// 2. Payment: text -> confirm -> receipt
await sendText('शर्मा जी ने 500 रुपये दिए');
await page.waitForSelector('.chip-confirm');
const confirmText = await lastAgentText();
assert.ok(confirmText.includes(inrDigits(sharmaBefore)), `readback should mention current balance ${inrDigits(sharmaBefore)}: ${confirmText}`);
assert.ok(confirmText.includes(inrDigits(sharmaAfter)), `readback should mention new balance ${inrDigits(sharmaAfter)}: ${confirmText}`);
await page.screenshot({ path: 'screenshots/11-payment-confirm.png', fullPage: false });
await page.locator('.chip-confirm').click();
await page.waitForSelector('.result-card.kind-receipt');
await page.waitForFunction(() => !document.querySelector('.chip-confirm'), null, { timeout: 10000 });
await page.waitForTimeout(500);
const stats1 = await page.locator('.stat').allInnerTexts();
assert.match(stats1[2], /500/);
const receiptText = await page.locator('.result-card.kind-receipt').last().innerText();
assert.ok(receiptText.includes(`₹${inrDigits(sharmaAfter)}`), `receipt should mention new balance ₹${inrDigits(sharmaAfter)}: ${receiptText}`);
console.log('payment ok:', (await page.locator('.result-card.kind-receipt').last().innerText()).replace(/\n+/g, ' | ').slice(0, 140));

// 3. Missing qty via chips. Say "aaj" so this adds to today's meal at any hour
// (without a date, evenings default to tomorrow's lunch and today's total stays 17).
await sendText('गुप्ता जी के aaj extra tiffin');
const qtyChips = await page.locator('.suggest-wrap .chip').allInnerTexts();
assert.deepEqual(qtyChips.map((x) => x.trim()), ['1', '2', '3']);
await page.locator('.suggest-wrap .chip', { hasText: /^2$/ }).click();
await page.waitForSelector('.chip-confirm');
assert.match(await lastAgentText(), /2 एक्स्ट्रा/);
await page.locator('.chip-confirm').click();
await page.waitForSelector('.result-card.kind-receipt');
await page.waitForFunction(() => !document.querySelector('.chip-confirm'), null, { timeout: 10000 });
await page.waitForTimeout(500);
assert.match(await page.locator('.stat').first().innerText(), /19/); // 17 + 2 extra (today dinner)
console.log('extra ok, total tiffins now 19');

// 4. Switch to English and query
await page.locator('.lang-toggle button').nth(1).click();
await page.waitForTimeout(300);
assert.equal(await page.locator('h2.section-title').first().innerText(), 'How many tiffin today?');
await sendText('Aaj ka hisaab');
assert.equal(await page.locator('.result-card.kind-summary').count(), 2);
const enSummary = await page.locator('.result-card.kind-summary').last().innerText();
assert.match(enSummary, /Lunch/);
assert.match(enSummary, /19/);
await page.screenshot({ path: 'screenshots/12-english.png', fullPage: false });
console.log('english ok:', (await lastAgentText()).slice(0, 150));

// 5. Add customer modal (starting tomorrow)
await page.locator('.customers-section .btn-primary').click();
await page.waitForSelector('.modal');
await page.screenshot({ path: 'screenshots/13-add-modal.png', fullPage: false });
const fields = page.locator('.modal-form > .field');
await fields.nth(0).locator('input').fill('Sunita aunty');
await fields.nth(1).locator('input').fill('सुनीता आंटी');
const row = page.locator('.modal-form .field-row .field');
await row.nth(0).locator('input').fill('75');
await row.nth(1).locator('input').fill('2');
await row.nth(2).locator('input').fill('0');
await page.locator('.start-toggle button').nth(1).click(); // tomorrow
await page.locator('.modal-actions .btn-primary').click();
await page.waitForSelector('.modal', { state: 'detached', timeout: 8000 });
await page.waitForSelector('.toast');
assert.match(await page.locator('.toast').innerText(), /added|जुड़/);
await page.waitForTimeout(600);
const cards = await page.locator('.customer-card').allInnerTexts();
assert.equal(cards.length, 9);
// English mode: the Hindi name is the primary card title, Roman spelling stays as an alias.
const sunitaCard = page.locator('.customer-card', { hasText: 'सुनीता आंटी' });
assert.equal((await sunitaCard.locator('.cust-name').innerText()).trim(), 'सुनीता आंटी');
assert.equal((await sunitaCard.locator('.cust-alias').innerText()).trim(), 'Sunita aunty');
assert.match(await sunitaCard.innerText(), /₹0/);
assert.match(await sunitaCard.innerText(), /Clear/);
await page.screenshot({ path: 'screenshots/14-added.png', fullPage: false });
console.log('add customer ok (Hindi name primary, Roman alias), cards:', cards.length);

// Add a customer using ONLY the Hindi field while the UI is in English mode.
await page.locator('.customers-section .btn-primary').click();
await page.waitForSelector('.modal');
const hiOnlyFields = page.locator('.modal-form > .field');
await hiOnlyFields.nth(1).locator('input').fill('सविता भाभी'); // leave the first field blank
const hiOnlyRow = page.locator('.modal-form .field-row .field');
await hiOnlyRow.nth(0).locator('input').fill('70');
await hiOnlyRow.nth(1).locator('input').fill('1');
await hiOnlyRow.nth(2).locator('input').fill('0');
await page.locator('.start-toggle button').nth(1).click();
await page.locator('.modal-actions .btn-primary').click();
await page.waitForSelector('.modal', { state: 'detached', timeout: 8000 });
await page.waitForFunction(() => document.querySelectorAll('.customer-card').length === 10, null, { timeout: 8000 });
await page.waitForTimeout(400);
const savitaCard = page.locator('.customer-card', { hasText: 'सविता भाभी' });
assert.equal((await savitaCard.locator('.cust-name').innerText()).trim(), 'सविता भाभी');
assert.equal(await savitaCard.locator('.cust-alias').count(), 0);
await page.screenshot({ path: 'screenshots/14b-hindi-only.png', fullPage: false });
console.log('Hindi-only customer add ok (blank Roman field accepted)');

// New customer is addressable by voice/text immediately (in Hindi)
await page.locator('.lang-toggle button').nth(0).click();
await page.waitForTimeout(250);
await sendText('सुनीता आंटी का कल लंच बंद कर दो');
await page.waitForSelector('.chip-confirm');
assert.match(await lastAgentText(), /सुनीता आंटी/);
assert.match(await lastAgentText(), /कल/);
await page.locator('.chip-confirm').click();
await page.waitForSelector('.result-card.kind-receipt');
await page.waitForFunction(() => !document.querySelector('.chip-confirm'), null, { timeout: 10000 });
console.log('new customer voice-flow ok');

// 6. Mic button click: starts listening then stop/error without crashing
const micBtn = page.locator('.mic-button');
assert.equal(await micBtn.isDisabled(), false);
await micBtn.click();
await page.waitForTimeout(1600);
const liveBarCount = await page.locator('.live-bar').count();
const statusAfterMic = await page.locator('.status-pill').innerText();
await page.screenshot({ path: 'screenshots/15-listening.png', fullPage: false });
if (liveBarCount > 0) {
  await page.locator('.mic-button').click();
  await page.waitForTimeout(1200);
}
console.log('mic click state:', { liveBarCount, statusAfterMic, error: (await page.locator('.voice-error').count()) ? await page.locator('.voice-error').innerText() : null });
// Clear any mic error bubble from the chat isn't needed; take reset from header.

// 7. Reset demo (two taps) resets data, chat, stage
await page.locator('.reset-btn').click();
assert.match(await page.locator('.reset-btn').innerText(), /पक्का/);
await page.locator('.reset-btn').click();
await page.waitForFunction(() => document.querySelectorAll('.customer-card').length === 8, null, { timeout: 10000 });
await page.waitForTimeout(800);
assert.equal(await page.locator('.msg').count(), 1); // only greeting
assert.equal(await page.locator('.result-card').count(), 0);
assert.match(await page.locator('.stat').first().innerText(), /17/);
assert.equal(await page.locator('.chip-confirm').count(), 0);
await page.screenshot({ path: 'screenshots/16-after-reset.png', fullPage: false });
console.log('reset ok');

console.log('errors:', errors);
assert.equal(errors.length, 0);
await browser.close();
console.log('ALL UI FLOWS PASSED');
