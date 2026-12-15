import { chromium } from 'playwright-core';
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://localhost:8787';
const executablePath = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'docs/screenshots';
fs.mkdirSync(OUT, { recursive: true });

async function reset() {
  const res = await fetch(`${BASE}/api/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  if (!res.ok) throw new Error(`reset failed: ${res.status}`);
}

const browser = await chromium.launch({ executablePath, headless: true });

async function newDesktopPage() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForSelector('.customer-card');
  const input = page.locator('.type-input');
  return { ctx, page, input };
}

async function send(page, text) {
  const input = page.locator('.type-input');
  await input.fill(text);
  await input.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.msg-pending') && !document.querySelector('.mic-button.is-busy'), null, { timeout: 10000 });
  await page.waitForTimeout(700);
}

// 1. Fresh voice counter
await reset();
{
  const { ctx, page } = await newDesktopPage();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/voice-counter.png` });
  await ctx.close();
}

// 2. Daily count conversation
await reset();
{
  const { ctx, page } = await newDesktopPage();
  await send(page, 'कल कितने टिफिन बनाने हैं?');
  await page.screenshot({ path: `${OUT}/daily-count.png` });
  await ctx.close();
}

// 3. Confirm + receipt
await reset();
{
  const { ctx, page } = await newDesktopPage();
  await page.locator('.chips .chip').first().click();
  await page.waitForSelector('.chip-confirm');
  await page.waitForTimeout(500);
  await page.locator('.chip-confirm').click();
  await page.waitForSelector('.result-card.kind-receipt');
  await page.waitForFunction(() => !document.querySelector('.chip-confirm'));
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/receipt.png` });
  await ctx.close();
}

// 4. Add-customer modal (no submission)
await reset();
{
  const { ctx, page } = await newDesktopPage();
  await page.locator('.customers-section .btn-primary').click();
  await page.waitForSelector('.modal');
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUT}/add-customer.png` });
  await ctx.close();
}

// 5. Mobile fresh view
await reset();
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForSelector('.customer-card');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/mobile.png` });
  await ctx.close();
}

await reset();
await browser.close();
console.log('screenshots written to', OUT);
