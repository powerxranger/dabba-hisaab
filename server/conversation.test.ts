import { beforeEach, describe, expect, it } from 'vitest';
import { handleTurn } from './conversation';
import { getCustomer, listCustomers, seedDemo, createDb, type Db } from './db';
import { mealBoard } from './domain';

const NOW = new Date('2026-12-15T13:00:00+05:30'); // Tuesday 15 Dec 2026, 1:00 pm IST
const TODAY = '2026-12-15';
const TOMORROW = '2026-12-16';

function setup(now: Date = NOW) {
  const db = createDb(':memory:');
  seedDemo(db, now);
  return db;
}

async function say(db: Db, text: string, opts: { session?: string; now?: Date } = {}) {
  return handleTurn(db, { sessionId: opts.session ?? 'test-session', text, lang: 'hi' }, { now: opts.now ?? NOW });
}

function customerId(db: Db, name: string): number {
  const c = listCustomers(db).find((x) => x.name === name);
  if (!c) throw new Error(`missing ${name}`);
  return c.id;
}

function scalar(db: Db, sql: string): number {
  return (db.prepare(sql).get() as { n: number }).n;
}

describe('default date and meal resolution', () => {
  let db: Db;
  beforeEach(() => {
    db = setup();
  });

  it('at 1 pm, "lunch" with no date means tomorrow (lunch cutoff 11 am has passed)', async () => {
    const res = await say(db, 'Gupta ji ka lunch band kar do');
    expect(res.stage).toBe('confirming');
    expect(res.reply_hi).toContain('कल');
    expect(res.reply_hi).toContain('लंच');
    expect(res.suggestions.map((s) => s.text_en)).toEqual(['yes', 'no']);
    expect(res.draft_id).toBeTruthy();
  });

  it('at 1 pm, "dinner" with no date means today (before the 6 pm dinner cutoff)', async () => {
    const res = await say(db, 'Gupta ji ka dinner band kar do');
    expect(res.stage).toBe('confirming');
    expect(res.reply_hi).toContain('आज');
    expect(res.reply_hi).toContain('डिनर');
  });

  it('with no meal, picks the next meal: dinner at 1 pm, lunch tomorrow at 7 pm', async () => {
    const afternoon = await say(db, 'Gupta ji ka band kar do');
    expect(afternoon.reply_hi).toContain('आज');
    expect(afternoon.reply_hi).toContain('डिनर');

    const eveningNow = new Date('2026-12-15T19:00:00+05:30');
    const eveningDb = setup(eveningNow);
    const evening = await say(eveningDb, 'Gupta ji ka band kar do', { now: eveningNow });
    expect(evening.reply_hi).toContain('कल');
    expect(evening.reply_hi).toContain('लंच');
  });

  it('with only "aaj", lunch before 4 pm and dinner after 4 pm', async () => {
    const res = await say(db, 'Gupta ji ka aaj band kar do');
    expect(res.reply_hi).toContain('आज');
    expect(res.reply_hi).toContain('लंच');

    const lateNow = new Date('2026-12-15T16:30:00+05:30');
    const lateDb = setup(lateNow);
    const late = await say(lateDb, 'Gupta ji ka aaj band kar do', { now: lateNow });
    expect(late.reply_hi).toContain('आज');
    expect(late.reply_hi).toContain('डिनर');
  });

  it('resolves weekdays to the next occurrence', async () => {
    const res = await say(db, 'Gupta ji ka Sunday lunch band kar do');
    expect(res.stage).toBe('confirming');
    expect(res.reply_hi).toContain('रविवार');
    expect(res.reply_hi).toContain('20 दिसंबर');
  });
});

describe('confirm / cancel / correction', () => {
  let db: Db;
  beforeEach(() => {
    db = setup();
  });

  it('reads back first, writes nothing, then commits only after yes', async () => {
    const ledgerBefore = scalar(db, 'SELECT COUNT(*) AS n FROM ledger');
    const first = await say(db, 'Gupta ji ka kal lunch band kar do');
    expect(first.stage).toBe('confirming');
    expect(first.reply_hi).toContain('हाँ या नहीं?');
    expect(first.committed).toBeUndefined();
    expect(scalar(db, 'SELECT COUNT(*) AS n FROM ledger')).toBe(ledgerBefore);
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(9);

    const yes = await say(db, 'haan');
    expect(yes.stage).toBe('idle');
    expect(yes.committed).toBe(true);
    expect(yes.result?.kind).toBe('receipt');
    expect(yes.result?.reference).toMatch(/^DH-\d+$/);
    expect(yes.reply_hi).toContain(yes.result!.reference!);
    expect(yes.reply_hi).toContain('7 टिफिन');
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(7);
    expect(scalar(db, 'SELECT COUNT(*) AS n FROM ledger')).toBe(ledgerBefore + 1);
  });

  it('cancels a draft on "nahi" without writing', async () => {
    await say(db, 'Gupta ji ka kal lunch band kar do');
    const no = await say(db, 'नहीं');
    expect(no.stage).toBe('idle');
    expect(no.committed).toBeUndefined();
    expect(no.reply_hi).toContain('रद्द');
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(9);
    expect(scalar(db, "SELECT COUNT(*) AS n FROM sessions WHERE state LIKE '%confirming%'")).toBe(0);
  });

  it('handles Devanagari spoken commands and Devanagari yes', async () => {
    const first = await say(db, 'गुप्ता जी का कल लंच बंद कर दो');
    expect(first.stage).toBe('confirming');
    const yes = await say(db, 'हाँ जी');
    expect(yes.committed).toBe(true);
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(7);
  });

  it('replaces the draft on a numeric correction and keeps customer, day and meal', async () => {
    const first = await say(db, 'Gupta ji ke kal 2 extra tiffin');
    expect(first.stage).toBe('confirming');
    expect(first.reply_hi).toContain('2 एक्स्ट्रा');
    expect(first.reply_hi).toContain('कल');

    const corrected = await say(db, 'नहीं, 3');
    expect(corrected.stage).toBe('confirming');
    expect(corrected.reply_hi).toContain('3 एक्स्ट्रा');
    expect(corrected.reply_hi).toContain('कल');
    expect(corrected.reply_hi).toContain('गुप्ता जी');
    expect(corrected.draft_id).not.toBe(first.draft_id);

    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    // Baseline tomorrow lunch 9 + 3 extra for Gupta = 12.
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(12);
    const ledger = db.prepare("SELECT * FROM ledger ORDER BY id DESC LIMIT 1").get() as { kind: string; qty: number; amount: number };
    expect(ledger).toMatchObject({ kind: 'extra', qty: 3, amount: 240 });
  });

  it('takes the last number in a spoken self-correction ("4 nahi 3")', async () => {
    const first = await say(db, 'Gupta ji ke kal 4 extra tiffin');
    expect(first.stage).toBe('confirming');
    expect(first.reply_hi).toContain('4 एक्स्ट्रा');
    const corrected = await say(db, 'nahi, 4 nahi 3');
    expect(corrected.stage).toBe('confirming');
    expect(corrected.reply_hi).toContain('3 एक्स्ट्रा');
    expect(corrected.reply_hi).toContain('गुप्ता जी');
    expect(corrected.reply_hi).toContain('कल');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(12);
  });

  it('replaces the draft on a verb-first correction with the same customer', async () => {
    const first = await say(db, 'Gupta ji ke kal 2 extra tiffin');
    expect(first.stage).toBe('confirming');
    const corrected = await say(db, 'nahi, 4 extra karo');
    expect(corrected.stage).toBe('confirming');
    expect(corrected.reply_hi).toContain('4 एक्स्ट्रा');
    expect(corrected.reply_hi).toContain('गुप्ता जी');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(13);
  });

  it('changes only the meal when corrected with "nahi, dinner"', async () => {
    const first = await say(db, 'Gupta ji ke aaj lunch 2 extra tiffin');
    expect(first.stage).toBe('confirming');
    expect(first.reply_hi).toContain('लंच');
    const corrected = await say(db, 'nahi, dinner');
    expect(corrected.stage).toBe('confirming');
    expect(corrected.reply_hi).toContain('डिनर');
    expect(corrected.reply_hi).toContain('2 एक्स्ट्रा');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    // Dinner today was 8 (Sharma off, Rajesh +1). Gupta +2 -> 10.
    expect(mealBoard(db, TODAY, 'dinner').total_tiffins).toBe(10);
    // Lunch untouched at 9.
    expect(mealBoard(db, TODAY, 'lunch').total_tiffins).toBe(9);
  });

  it('changes the day when corrected with "kal karo"', async () => {
    const first = await say(db, 'Gupta ji ke aaj lunch 2 extra tiffin');
    expect(first.stage).toBe('confirming');
    const corrected = await say(db, 'nahi, kal karo');
    expect(corrected.stage).toBe('confirming');
    expect(corrected.reply_hi).toContain('कल');
    expect(corrected.reply_hi).toContain('2 एक्स्ट्रा');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(11);
    expect(mealBoard(db, TODAY, 'lunch').total_tiffins).toBe(9);
  });

  it('keeps the draft when a confirmation reply is unclear', async () => {
    const first = await say(db, 'Gupta ji ka kal lunch band kar do');
    const unclear = await say(db, 'hmm maybe');
    expect(unclear.stage).toBe('confirming');
    expect(unclear.draft_id).toBe(first.draft_id);
    expect(unclear.suggestions.map((s) => s.text_en)).toEqual(['yes', 'no']);
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
  });

  it('drops the draft and answers when the user asks a different question mid-confirmation', async () => {
    await say(db, 'Gupta ji ka kal lunch band kar do');
    const query = await say(db, 'kal kitne tiffin banane hain');
    expect(query.stage).toBe('idle');
    expect(query.result?.kind).toBe('summary');
    expect(query.reply_hi).toContain('17 टिफिन');
    const after = await say(db, 'haan');
    expect(after.committed).toBeUndefined();
    expect(after.stage).toBe('idle');
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(9);
  });

  it('does not fake success when commit fails (state changed after readback)', async () => {
    const first = await say(db, 'Verma aunty ka kal lunch band kar do');
    expect(first.stage).toBe('confirming');
    const verma = customerId(db, 'Verma aunty');
    const nowIso = NOW.toISOString();
    // Someone else marks the same meal off behind the agent's back.
    db.prepare(
      "INSERT INTO overrides (customer_id, service_date, meal, skipped, extra_qty, updated_at) VALUES (?, ?, 'lunch', 1, 0, ?)",
    ).run(verma, TOMORROW, nowIso);
    const ledgerBefore = scalar(db, 'SELECT COUNT(*) AS n FROM ledger');
    const res = await say(db, 'haan');
    expect(res.committed).toBeUndefined();
    expect(res.result?.kind).toBe('error');
    expect(res.result?.reference).toBeUndefined();
    expect(res.stage).toBe('idle');
    expect(res.reply_hi).toContain('सेव नहीं');
    expect(res.reply_en.toLowerCase()).toContain('couldn');
    expect(scalar(db, 'SELECT COUNT(*) AS n FROM ledger')).toBe(ledgerBefore);
  });

  it('returns an explanation, not a draft, for no-op requests', async () => {
    const res = await say(db, 'Verma aunty ka aaj lunch band kar do');
    expect(res.stage).toBe('idle');
    expect(res.reply_hi).toContain('पहले से बंद');
    expect(res.draft_id).toBeUndefined();
    const ledgerBefore = scalar(db, 'SELECT COUNT(*) AS n FROM ledger');
    expect(scalar(db, 'SELECT COUNT(*) AS n FROM ledger')).toBe(ledgerBefore);
  });
});

describe('collecting missing details', () => {
  let db: Db;
  beforeEach(() => {
    db = setup();
  });

  it('asks which customer paid when only an amount is given, then uses chips/text', async () => {
    const ask = await say(db, '500 diye');
    expect(ask.stage).toBe('collecting');
    expect(ask.reply_hi).toContain('किस कस्टमर ने पैसे दिए');
    expect(ask.suggestions.length).toBe(8);
    expect(ask.suggestions.map((s) => s.text_en)).toContain('Sharma ji');

    const draft = await say(db, 'Sharma ji');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('शर्मा जी');
    expect(draft.reply_hi).toContain('500');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect((yes.result?.items ?? []).some((i) => i.value.includes('1,610'))).toBe(true);
  });

  it('asks how much was received when the amount is missing', async () => {
    const ask = await say(db, 'Sharma ji ne payment kiya');
    expect(ask.stage).toBe('collecting');
    expect(ask.reply_hi).toContain('कितने रुपये मिले');
    expect(ask.suggestions[0]?.text_hi).toBe('पूरा हिसाब');
    const draft = await say(db, 'paanch sau');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('500');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(mealBoard(db, TODAY, 'lunch').total_tiffins).toBe(9);
  });

  it('fills the full outstanding balance from the suggestion', async () => {
    const ask = await say(db, 'Sharma ji ne payment kiya');
    expect(ask.suggestions[0].label_hi).toContain('2,110');
    expect(ask.suggestions[0].text_hi).toBe('पूरा हिसाब');
    const draft = await say(db, 'पूरा हिसाब');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('2,110');
    expect(draft.reply_hi).toContain('हिसाब पूरा');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    const sharma = listCustomers(db).find((c) => c.name === 'Sharma ji')!;
    const bal = db.prepare("SELECT amount FROM payments WHERE customer_id = ? AND kind = 'payment' AND reversed_at IS NULL").all(sharma.id) as Array<{ amount: number }>;
    expect(bal.map((x) => x.amount)).toContain(2110);
  });

  it('detects a full-balance payment phrase in the first utterance', async () => {
    const draft = await say(db, 'Sharma ji ne poora hisaab de diya');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('2,110');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(yes.result?.title_hi).toContain('पेमेंट');
  });

  it('asks how many extra tiffin and accepts a Hindi number word', async () => {
    const ask = await say(db, 'Gupta ji ke extra tiffin');
    expect(ask.stage).toBe('collecting');
    expect(ask.reply_hi).toContain('कितने एक्स्ट्रा टिफिन');
    expect(ask.suggestions.map((s) => s.label_en)).toEqual(['1', '2', '3']);
    const draft = await say(db, 'do');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('2 एक्स्ट्रा');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    // No date/meal at 1 pm -> dinner today; baseline 8 + 2 = 10.
    expect(mealBoard(db, TODAY, 'dinner').total_tiffins).toBe(10);
  });

  it('fills missing customer and quantity across turns in sequence', async () => {
    const askCustomer = await say(db, 'extra tiffin lagao');
    expect(askCustomer.stage).toBe('collecting');
    expect(askCustomer.reply_hi).toContain('किस कस्टमर');
    const askQty = await say(db, 'Gupta ji');
    expect(askQty.stage).toBe('collecting');
    expect(askQty.reply_hi).toContain('कितने एक्स्ट्रा टिफिन');
    const draft = await say(db, '2');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('गुप्ता जी');
    expect(draft.reply_hi).toContain('2 एक्स्ट्रा');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(mealBoard(db, TODAY, 'dinner').extra_tiffins).toBe(3); // seeded +1 for Rajesh, +2 Gupta
  });

  it('asks which meal when both are mentioned for a write', async () => {
    const ask = await say(db, 'Gupta ji ka kal lunch aur dinner band kar do');
    expect(ask.stage).toBe('collecting');
    expect(ask.reply_hi).toContain('लंच या डिनर');
    expect(ask.suggestions.map((s) => s.text_en)).toEqual(['lunch', 'dinner']);
    const draft = await say(db, 'lunch');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('लंच');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(7);
    expect(mealBoard(db, TOMORROW, 'dinner').total_tiffins).toBe(8);
  });

  it('asks whose account when a balance question names nobody', async () => {
    const ask = await say(db, 'kitna baaki hai');
    expect(ask.stage).toBe('collecting');
    expect(ask.reply_hi).toContain('किसका हिसाब');
    const ans = await say(db, 'Sharma ji');
    expect(ans.stage).toBe('idle');
    expect(ans.result?.kind).toBe('balance');
    expect(ans.reply_hi).toContain('2,110');
  });

  it('does not open a draft for an off-topic sentence that happens to contain "teen tiffin"', async () => {
    const ledgerBefore = scalar(db, 'SELECT COUNT(*) AS n FROM ledger');
    const offTopic = await say(db, 'savita bhabhi pehchante ho jo teen tiffin ek saath andar leti hai?');
    expect(offTopic.stage).toBe('idle');
    expect(offTopic.reply_hi).toContain('समझ नहीं पाई');
    expect(offTopic.committed).toBeUndefined();

    // A bare customer name afterwards must not complete any hidden pending request.
    const name = await say(db, 'Rajesh bhaiya');
    expect(name.stage).toBe('idle');
    expect(name.committed).toBeUndefined();
    expect(name.draft_id).toBeUndefined();
    expect(scalar(db, 'SELECT COUNT(*) AS n FROM ledger')).toBe(ledgerBefore);
  });

  it('can switch to a different request while collecting', async () => {
    await say(db, '500 diye');
    const ans = await say(db, 'Sharma ji ka kitna baaki hai');
    expect(ans.stage).toBe('idle');
    expect(ans.result?.kind).toBe('balance');
    expect(ans.reply_hi).toContain('2,110');
  });

  it('re-asks after an unrecognised slot answer', async () => {
    await say(db, 'Sharma ji ne payment kiya');
    const again = await say(db, 'kuch samajh nahi aaya');
    expect(again.stage).toBe('collecting');
    expect(again.reply_hi).toContain('समझ नहीं आया');
    expect(again.reply_hi).toContain('कितने रुपये मिले');
    const draft = await say(db, '500');
    expect(draft.stage).toBe('confirming');
  });
});

describe('query answers', () => {
  let db: Db;
  beforeEach(() => {
    db = setup();
  });

  it('gives today\'s lunch and dinner counts with names in the card', async () => {
    const res = await say(db, 'aaj ka hisaab');
    expect(res.stage).toBe('idle');
    expect(res.result?.kind).toBe('summary');
    expect(res.reply_hi).toContain('लंच में कुल 9 टिफिन');
    expect(res.reply_hi).toContain('डिनर में कुल 8 टिफिन');
    expect(res.reply_hi).toContain('कुल मिलाकर 17 टिफिन');
    const items = res.result!.items;
    expect(items.some((i) => i.label_en.includes('Lunch') && i.value_en === '9 tiffin')).toBe(true);
    expect(items.some((i) => i.label_en === 'Off' && i.value_en?.includes('Verma aunty (1)'))).toBe(true);
    expect(items.some((i) => i.label_en === 'Extra' && i.value_en?.includes('Gupta ji (2)'))).toBe(true);
  });

  it('answers tomorrow\'s baseline count with no meal filter', async () => {
    const res = await say(db, 'kal kitne tiffin banane hain');
    expect(res.result?.kind).toBe('summary');
    expect(res.reply_hi).toContain('कल');
    expect(res.reply_hi).toContain('लंच में कुल 9 टिफिन');
    expect(res.reply_hi).toContain('डिनर में कुल 8 टिफिन');
    expect(res.reply_hi).toContain('17 टिफिन');
  });

  it('answers a single meal count', async () => {
    const res = await say(db, 'aaj lunch kitna banana hai');
    expect(res.reply_hi).toContain('लंच में कुल 9 टिफिन');
    expect(res.reply_hi).not.toContain('डिनर');
    expect(res.result?.items.some((i) => i.label_en.includes('Dinner'))).toBe(false);
  });

  it('answers one customer\'s balance with breakdown', async () => {
    const res = await say(db, 'Sharma ji ka kitna baaki hai');
    expect(res.result?.kind).toBe('balance');
    expect(res.reply_hi).toContain('2,110 रुपये बाकी');
    expect(res.reply_hi).toContain('2,610 रुपये');
    expect(res.reply_hi).toContain('500 रुपये का पेमेंट');
    const items = res.result!.items;
    expect(items.find((i) => i.label_en === 'Total charges')?.value).toBe('₹2,610');
    expect(items.find((i) => i.label_en === 'Balance')?.value_en).toBe('₹2,110 due');
  });

  it('answers total dues across all customers', async () => {
    const res = await say(db, 'sabka hisaab');
    expect(res.result?.kind).toBe('balance');
    expect(res.reply_hi).toContain('19,145 रुपये बाकी');
    expect(res.reply_hi).toContain('राजेश भाईया');
    expect(res.result!.items.find((i) => i.label_en === 'Total due')?.value).toBe('₹19,145');
    expect(res.result!.items.filter((i) => i.tone === 'warn')).toHaveLength(8);
  });

  it('answers "kitna baaki hai" after asking whose account', async () => {
    const ask = await say(db, 'kitna baaki hai');
    expect(ask.stage).toBe('collecting');
    const res = await say(db, 'Gupta ji');
    expect(res.result?.kind).toBe('balance');
    expect(res.reply_hi).toContain('2,760 रुपये बाकी');
  });

  it('reports the count after a committed change', async () => {
    await say(db, 'Sharma ji ka kal lunch band kar do');
    const yes = await say(db, 'haan');
    expect(yes.result?.kind).toBe('receipt');
    expect(yes.reply_hi).toContain('8 टिफिन');
    const count = await say(db, 'kal lunch kitne tiffin');
    expect(count.reply_hi).toContain('लंच में कुल 8 टिफिन');
    expect(count.reply_hi).toContain('एक कस्टमर का 1 टिफिन बंद है');
  });
});

describe('payments, reversals and help through conversation', () => {
  let db: Db;
  beforeEach(() => {
    db = setup();
  });

  it('records a payment, shows the new balance and updates today\'s collected amount', async () => {
    const draft = await say(db, 'Sharma ji ne 500 rupaye diye');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('अभी 2,110 रुपये बाकी है');
    expect(draft.reply_hi).toContain('1,610 रुपये बाकी रहेगा');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(yes.result?.kind).toBe('receipt');
    expect(yes.reply_hi).toContain('1,610 रुपये बाकी');
    expect(yes.reply_hi).toContain('DH-');
    const dash = db.prepare("SELECT SUM(amount) AS n FROM payments WHERE kind = 'payment' AND reversed_at IS NULL").get() as { n: number };
    expect(dash.n).toBe(2300 + 500);
  });

  it('reverses the last payment with confirmation', async () => {
    const draft = await say(db, 'Sharma ji ka payment wapas karo');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('500');
    expect(draft.reply_hi).toContain('रिवर्स');
    expect(draft.reply_hi).toContain('2,610');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(yes.result?.kind).toBe('receipt');
    expect(yes.result?.title_hi).toContain('रिवर्स');
    expect(yes.reply_hi).toContain('2,610 रुपये बाकी');
    const next = await say(db, 'Sharma ji ka payment wapas karo');
    expect(next.stage).toBe('idle');
    expect(next.reply_hi).toContain('कोई पेमेंट नहीं मिला');
  });

  it('corrects a payment amount by voice before confirming', async () => {
    const draft = await say(db, 'Sharma ji ne 500 rupaye diye');
    expect(draft.stage).toBe('confirming');
    const corrected = await say(db, 'nahi, 300');
    expect(corrected.stage).toBe('confirming');
    expect(corrected.reply_hi).toContain('300');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    expect(yes.reply_hi).toContain('1,810 रुपये बाकी');
  });

  it('greets, gives help, and handles unknown speech with examples', async () => {
    const hi = await say(db, 'नमस्ते');
    expect(hi.stage).toBe('idle');
    expect(hi.suggestions.length).toBe(4);
    expect(hi.reply_hi).toContain('नमस्ते');

    const help = await say(db, 'madad chahiye');
    expect(help.result?.kind).toBe('help');
    expect(help.suggestions.length).toBe(4);

    const unknown = await say(db, 'kuch bhi random');
    expect(unknown.stage).toBe('idle');
    expect(unknown.result).toBeUndefined();
    expect(unknown.reply_hi).toContain('समझ नहीं पाई');
    expect(unknown.suggestions.length).toBe(4);
  });

  it('keeps a new customer usable by voice after adding them', async () => {
    const { addCustomer } = await import('./domain');
    const added = addCustomer(
      db,
      { name: 'Sunita aunty', name_hi: 'सुनीता आंटी', rate: 70, regular_lunch_qty: 1, regular_dinner_qty: 0 },
      NOW,
    );
    expect(added.ok).toBe(true);
    const draft = await say(db, 'सुनीता आंटी का कल लंच बंद कर दो');
    expect(draft.stage).toBe('confirming');
    expect(draft.reply_hi).toContain('सुनीता आंटी');
    const yes = await say(db, 'haan');
    expect(yes.committed).toBe(true);
    // Baseline tomorrow lunch 9 + Sunita 1 = 10; skip her -> 9.
    expect(mealBoard(db, TOMORROW, 'lunch').total_tiffins).toBe(9);
    const c = listCustomers(db).find((x) => x.name === 'Sunita aunty')!;
    expect(getCustomer(db, c.id)?.name_hi).toBe('सुनीता आंटी');
  });
});
