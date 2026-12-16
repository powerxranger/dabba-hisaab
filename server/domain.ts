import crypto from 'node:crypto';
import type {
  CardItem,
  CustomerRecord,
  CustomerView,
  DashboardData,
  Draft,
  DraftPayload,
  LedgerView,
  Meal,
  MealBoard,
  MealChangeView,
  NewCustomerInput,
  ResultCard,
} from '../shared/types.js';
import {
  getCustomer,
  getLedgerByDraftId,
  getOverride,
  listCustomers,
  referenceForId,
  withTransaction,
  type Db,
  type LedgerRow,
  type OverrideRow,
  type PaymentRow,
} from './db.js';
import * as T from './time.js';

export const MAX_EXTRA_QTY = 20;
export const MAX_PAYMENT = 1_000_000;
export const DEFAULT_RATE = 80;

const MEALS: Meal[] = ['lunch', 'dinner'];

export class DomainError extends Error {}

export interface BalanceInfo {
  charges: number;
  paid: number;
  balance: number;
  regularTiffins: number;
  extraTiffins: number;
  totalTiffins: number;
}

function nameHi(c: CustomerRecord): string {
  return c.name_hi || c.name;
}

function nameEn(c: CustomerRecord): string {
  return c.name;
}

export function regularQty(c: CustomerRecord, meal: Meal): number {
  return meal === 'lunch' ? c.regular_lunch_qty : c.regular_dinner_qty;
}

function svcHi(date: string, today: string, meal: Meal): string {
  return `${T.dateLabel(date, today, 'hi')} का ${T.MEAL_LABEL_HI[meal]}`;
}

function svcEn(date: string, today: string, meal: Meal): string {
  return `${T.dateLabel(date, today, 'en')} ${T.MEAL_LABEL_EN[meal].toLowerCase()}`;
}

function balanceSpeech(amount: number, lang: 'hi' | 'en'): string {
  if (amount === 0) return lang === 'hi' ? 'कुछ बाकी नहीं' : 'nothing due';
  if (amount < 0) {
    const abs = Math.abs(amount).toLocaleString('en-IN');
    return lang === 'hi' ? `${abs} रुपये एडवांस` : `${abs} rupaye advance`;
  }
  return lang === 'hi'
    ? `${amount.toLocaleString('en-IN')} रुपये बाकी`
    : `${amount.toLocaleString('en-IN')} rupaye baaki`;
}

function draftTitle(kind: DraftPayload['kind'], meal: Meal | undefined, lang: 'hi' | 'en'): string {
  if (kind === 'payment') return lang === 'hi' ? 'पेमेंट दर्ज करना' : 'Record payment';
  if (kind === 'reverse_payment') return lang === 'hi' ? 'पेमेंट रिवर्स करना' : 'Reverse payment';
  const isHi = lang === 'hi';
  const mHi = meal ? T.MEAL_LABEL_HI[meal] : '';
  const mEn = meal ? T.MEAL_LABEL_EN[meal].toLowerCase() : '';
  switch (kind) {
    case 'skip':
      return isHi ? `${mHi} बंद करना` : `Turn off ${mEn}`;
    case 'unskip':
      return isHi ? `${mHi} चालू करना` : `Turn ${mEn} back on`;
    case 'add_extra':
      return isHi ? 'एक्स्ट्रा टिफिन जोड़ना' : 'Add extra tiffin';
    case 'remove_extra':
      return isHi ? 'एक्स्ट्रा टिफिन हटाना' : 'Remove extra tiffin';
  }
}

// ---------------------------------------------------------------------------
// Balances and boards
// ---------------------------------------------------------------------------

export function computeBalance(db: Db, c: CustomerRecord, today: string): BalanceInfo {
  const overrides = db.prepare('SELECT * FROM overrides WHERE customer_id = ?').all(c.id) as OverrideRow[];
  const byKey = new Map<string, OverrideRow>();
  for (const o of overrides) byKey.set(`${o.service_date}|${o.meal}`, o);

  let regularTiffins = 0;
  for (const date of T.datesInclusive(c.regular_since, today)) {
    for (const meal of MEALS) {
      const base = regularQty(c, meal);
      if (base <= 0) continue;
      const ov = byKey.get(`${date}|${meal}`);
      if (ov?.skipped) continue;
      regularTiffins += base;
    }
  }

  let extraTiffins = 0;
  for (const o of overrides) {
    if (o.skipped) continue;
    if (o.extra_qty > 0 && o.service_date <= today) extraTiffins += o.extra_qty;
  }

  const totalTiffins = regularTiffins + extraTiffins;
  const charges = totalTiffins * c.rate;
  const paidRow = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE customer_id = ? AND kind = 'payment' AND reversed_at IS NULL",
    )
    .get(c.id) as { total: number };
  const paid = paidRow.total;

  return {
    charges,
    paid,
    balance: charges - paid,
    regularTiffins,
    extraTiffins,
    totalTiffins,
  };
}

export function mealBoard(db: Db, date: string, meal: Meal): MealBoard {
  const customers = listCustomers(db);
  const overrides = db
    .prepare('SELECT * FROM overrides WHERE service_date = ? AND meal = ?')
    .all(date, meal) as OverrideRow[];
  const byCustomer = new Map<number, OverrideRow>();
  for (const o of overrides) byCustomer.set(o.customer_id, o);

  let regularTiffins = 0;
  let extraTiffins = 0;
  let regularCustomers = 0;
  const skipped: MealChangeView[] = [];
  const extras: MealChangeView[] = [];

  for (const c of customers) {
    // Regular tiffin only accrue from the customer's start date onward.
    // Extras/on-demand orders are always counted if someone recorded them.
    const base = c.regular_since <= date ? regularQty(c, meal) : 0;
    const ov = byCustomer.get(c.id);
    const isSkipped = base > 0 && ov?.skipped === 1;
    const extra = isSkipped ? 0 : (ov?.extra_qty ?? 0);

    if (base > 0) {
      regularCustomers += 1;
      if (isSkipped) {
        skipped.push({ customer_id: c.id, name: c.name, name_hi: c.name_hi || c.name, qty: base });
      } else {
        regularTiffins += base;
      }
    }
    if (extra > 0) {
      extraTiffins += extra;
      extras.push({ customer_id: c.id, name: c.name, name_hi: c.name_hi || c.name, qty: extra });
    }
  }

  return {
    meal,
    label_hi: T.MEAL_LABEL_HI[meal],
    label_en: T.MEAL_LABEL_EN[meal],
    total_tiffins: regularTiffins + extraTiffins,
    regular_tiffins: regularTiffins,
    extra_tiffins: extraTiffins,
    regular_customers: regularCustomers,
    skipped,
    extras,
  };
}

export function customerView(db: Db, c: CustomerRecord, today: string): CustomerView {
  const b = computeBalance(db, c, today);
  return {
    id: c.id,
    name: c.name,
    name_hi: c.name_hi,
    rate: c.rate,
    regular_lunch_qty: c.regular_lunch_qty,
    regular_dinner_qty: c.regular_dinner_qty,
    regular_since: c.regular_since,
    charges: b.charges,
    paid: b.paid,
    balance: b.balance,
  };
}

export function dashboardData(db: Db, now: Date, llmMode: DashboardData['llm_mode']): DashboardData {
  const today = T.istToday(now);
  const meals = MEALS.map((m) => mealBoard(db, today, m));
  const customers = listCustomers(db)
    .map((c) => customerView(db, c, today))
    .sort((a, b) => b.balance - a.balance || a.id - b.id);

  const ledgerRows = db
    .prepare(
      `SELECT l.*, c.name AS c_name, c.name_hi AS c_name_hi
       FROM ledger l LEFT JOIN customers c ON c.id = l.customer_id
       ORDER BY l.id DESC LIMIT 12`,
    )
    .all() as Array<LedgerRow & { c_name: string | null; c_name_hi: string | null }>;

  const recent: LedgerView[] = ledgerRows.map((row) => {
    const entryDate = T.istToday(new Date(row.created_at));
    return {
      id: row.id,
      reference: row.reference || referenceForId(row.id),
      created_at: row.created_at,
      time_label: T.timeLabelIST(row.created_at),
      day_label_hi: T.dateLabel(entryDate, today, 'hi'),
      day_label_en: T.dateLabel(entryDate, today, 'en'),
      kind: row.kind,
      customer_name: row.c_name ?? '',
      customer_name_hi: row.c_name_hi || row.c_name || '',
      description_hi: row.description_hi,
      description_en: row.description_en,
      amount: row.amount,
    };
  });

  const paymentRows = db
    .prepare("SELECT amount, created_at FROM payments WHERE kind = 'payment' AND reversed_at IS NULL")
    .all() as Array<{ amount: number; created_at: string }>;
  const paidToday = paymentRows
    .filter((p) => T.istToday(new Date(p.created_at)) === today)
    .reduce((sum, p) => sum + p.amount, 0);

  let totalOutstanding = 0;
  let totalAdvance = 0;
  for (const c of customers) {
    if (c.balance > 0) totalOutstanding += c.balance;
    else if (c.balance < 0) totalAdvance += -c.balance;
  }

  return {
    today,
    today_label_hi: T.dateLabel(today, today, 'hi'),
    today_label_en: T.dateLabel(today, today, 'en'),
    now_iso: now.toISOString(),
    meals,
    total_tiffins: meals.reduce((sum, m) => sum + m.total_tiffins, 0),
    recent,
    customers,
    total_outstanding: totalOutstanding,
    total_advance: totalAdvance,
    paid_today: paidToday,
    llm_mode: llmMode,
  };
}

// ---------------------------------------------------------------------------
// Draft preparation (no writes)
// ---------------------------------------------------------------------------

export type PrepareOutcome =
  | { kind: 'draft'; draft: Draft }
  | { kind: 'info'; reply_hi: string; reply_en: string; result?: ResultCard };

function info(reply_hi: string, reply_en: string): PrepareOutcome {
  return { kind: 'info', reply_hi, reply_en };
}

function cardItem(
  label_hi: string,
  label_en: string,
  value: string | { hi: string; en: string },
  tone?: CardItem['tone'],
): CardItem {
  if (typeof value === 'string') return { label_hi, label_en, value, tone };
  return { label_hi, label_en, value: value.hi, value_hi: value.hi, value_en: value.en, tone };
}

function makeDraft(opts: {
  id: string;
  payload: DraftPayload;
  title_hi: string;
  title_en: string;
  readback_hi: string;
  readback_en: string;
  items: CardItem[];
}): PrepareOutcome {
  return {
    kind: 'draft',
    draft: {
      id: opts.id,
      payload: opts.payload,
      title_hi: opts.title_hi,
      title_en: opts.title_en,
      readback_hi: `${opts.readback_hi} हाँ या नहीं?`,
      readback_en: `${opts.readback_en} Yes or no?`,
      items: opts.items,
    },
  };
}

export function prepareDraft(db: Db, payload: DraftPayload, today: string, draftId: string): PrepareOutcome {
  const c = getCustomer(db, payload.customer_id);
  if (!c) return info('यह कस्टमर नहीं मिला।', 'That customer was not found.');
  const nh = nameHi(c);
  const ne = nameEn(c);

  if (payload.kind === 'payment') {
    const amount = payload.amount ?? 0;
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_PAYMENT) {
      return info('रकम ठीक नहीं लगी। एक रुपये से ज़्यादा की रकम बताइए।', "That amount doesn't look right. Please say an amount above zero.");
    }
    const before = computeBalance(db, c, today).balance;
    const after = before - amount;
    const amtHi = T.formatRupeesSpeech(amount, 'hi');
    const amtEn = T.formatRupeesSpeech(amount, 'en');
    let changeHi: string;
    let changeEn: string;
    if (after > 0) {
      changeHi = `अभी ${balanceSpeech(before, 'hi')} है; इसके बाद ${balanceSpeech(after, 'hi')} रहेगा।`;
      changeEn = `Currently ${balanceSpeech(before, 'en')}; after this, ${balanceSpeech(after, 'en')}.`;
    } else if (after === 0) {
      changeHi = `अभी ${balanceSpeech(before, 'hi')} है; इससे हिसाब पूरा हो जाएगा।`;
      changeEn = `Currently ${balanceSpeech(before, 'en')}; this will clear the full balance.`;
    } else if (before > 0) {
      changeHi = `अभी ${balanceSpeech(before, 'hi')} है; इसके बाद ${balanceSpeech(after, 'hi')} रह जाएगा।`;
      changeEn = `Currently ${balanceSpeech(before, 'en')}; after this, ${balanceSpeech(after, 'en')}.`;
    } else if (before === 0) {
      changeHi = `हिसाब पहले से पूरा है; इससे ${balanceSpeech(after, 'hi')} हो जाएगा।`;
      changeEn = `The account is already clear; this will leave ${balanceSpeech(after, 'en')}.`;
    } else {
      changeHi = `पहले से ${balanceSpeech(before, 'hi')} है; इसके बाद ${balanceSpeech(after, 'hi')} हो जाएगा।`;
      changeEn = `There is already ${balanceSpeech(before, 'en')}; after this, ${balanceSpeech(after, 'en')}.`;
    }
    return makeDraft({
      id: draftId,
      payload: { kind: 'payment', customer_id: c.id, amount },
      title_hi: draftTitle('payment', undefined, 'hi'),
      title_en: draftTitle('payment', undefined, 'en'),
      readback_hi: `${nh} से ${amtHi} का पेमेंट दर्ज करूँ? ${changeHi}`,
      readback_en: `Record a payment of ${amtEn} from ${ne}? ${changeEn}`,
      items: [
        cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
        cardItem('पेमेंट', 'Payment', T.formatRupees(amount), 'good'),
        cardItem('अभी बाकी', 'Balance now', before < 0 ? `${T.formatRupees(-before)} advance` : T.formatRupees(before), before > 0 ? 'warn' : before < 0 ? 'good' : 'muted'),
        cardItem('पेमेंट के बाद', 'After payment', after > 0 ? `${T.formatRupees(after)} due` : after < 0 ? `${T.formatRupees(-after)} advance` : 'Clear', after > 0 ? 'accent' : 'good'),
      ],
    });
  }

  if (payload.kind === 'reverse_payment') {
    const payment = db
      .prepare("SELECT * FROM payments WHERE customer_id = ? AND kind = 'payment' AND reversed_at IS NULL ORDER BY id DESC LIMIT 1")
      .get(c.id) as PaymentRow | undefined;
    if (!payment) return info(`${nh} का कोई पेमेंट नहीं मिला जिसे रिवर्स किया जा सके।`, `No payment found for ${ne} that can be reversed.`);
    const before = computeBalance(db, c, today).balance;
    const after = before + payment.amount;
    const amtHi = T.formatRupeesSpeech(payment.amount, 'hi');
    const amtEn = T.formatRupeesSpeech(payment.amount, 'en');
    const payDate = T.istToday(new Date(payment.created_at));
    let changeHi: string;
    let changeEn: string;
    if (after > 0) {
      changeHi = before > 0 ? `बाकी ${before.toLocaleString('en-IN')} से बढ़कर ${after.toLocaleString('en-IN')} रुपये हो जाएगा।` : `अब ${after.toLocaleString('en-IN')} रुपये बाकी रहेंगे।`;
      changeEn = before > 0 ? `The due will go up from ${before.toLocaleString('en-IN')} to ${after.toLocaleString('en-IN')} rupaye.` : `The new due will be ${after.toLocaleString('en-IN')} rupaye.`;
    } else if (after === 0) {
      changeHi = 'इसके बाद हिसाब पूरा हो जाएगा।';
      changeEn = 'The account will be clear after this.';
    } else {
      changeHi = `इसके बाद ${balanceSpeech(after, 'hi')} रह जाएगा।`;
      changeEn = `After this, ${balanceSpeech(after, 'en')}.`;
    }
    return makeDraft({
      id: draftId,
      payload: { kind: 'reverse_payment', customer_id: c.id, amount: payment.amount, payment_id: payment.id },
      title_hi: draftTitle('reverse_payment', undefined, 'hi'),
      title_en: draftTitle('reverse_payment', undefined, 'en'),
      readback_hi: `${nh} का आखिरी पेमेंट ${amtHi} (${T.dateShort(payDate, 'hi')}) रिवर्स यानी रद्द कर दूँ? ${changeHi}`,
      readback_en: `Reverse ${ne}'s last payment of ${amtEn} (${T.dateShort(payDate, 'en')})? ${changeEn}`,
      items: [
        cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
        cardItem('रिवर्स पेमेंट', 'Payment reversed', T.formatRupees(payment.amount), 'bad'),
        cardItem('पेमेंट की तारीख', 'Payment date', { hi: T.dateShort(payDate, 'hi'), en: T.dateShort(payDate, 'en') }),
        cardItem('रिवर्स के बाद', 'After reversal', after > 0 ? `${T.formatRupees(after)} due` : after < 0 ? `${T.formatRupees(-after)} advance` : 'Clear', after > 0 ? 'accent' : 'good'),
      ],
    });
  }

  // Every remaining kind needs a valid service date + meal.
  const { service_date: date, meal } = payload;
  if (!date || !meal) return info('तारीख और लंच या डिनर बताइए।', 'Please tell me the date and whether it is lunch or dinner.');
  if (T.isPastDate(date, today)) {
    return info('बीती तारीख की एंट्री मैं बदल नहीं सकती। आज या आगे की तारीख बताइए।', "I can't change past dates. Please say today or a future date.");
  }
  if (!T.isWithinHorizon(date, today, 7)) {
    return info('मैं सिर्फ़ आज से सात दिन आगे तक की एंट्री कर सकती हूँ।', 'I can only record changes up to seven days ahead.');
  }

  const base = regularQty(c, meal);
  const ov = getOverride(db, c.id, date, meal);
  const oldExtra = ov?.skipped ? 0 : (ov?.extra_qty ?? 0);
  const mHi = T.MEAL_LABEL_HI[meal];
  const mEn = T.MEAL_LABEL_EN[meal].toLowerCase();
  const sHi = svcHi(date, today, meal);
  const sEn = svcEn(date, today, meal);

  if (payload.kind === 'skip') {
    if (base === 0 && oldExtra === 0) {
      return info(`${nh} का ${sHi} पहले से कोई ऑर्डर नहीं है।`, `${ne} has no order for ${sEn} yet.`);
    }
    if (base > 0 && ov?.skipped) {
      return info(`${nh} का ${sHi} पहले से बंद है। चालू करना हो तो "चालू करो" कहिए।`, `${ne}'s ${sEn} is already off. Say "chalu karo" to turn it back on.`);
    }
    let readbackHi: string;
    let readbackEn: string;
    if (base > 0) {
      const removedTotal = base + oldExtra;
      const partsHi = oldExtra > 0 ? `${base} रेगुलर और ${oldExtra} एक्स्ट्रा टिफिन` : `${base} रेगुलर टिफिन`;
      const partsEn = oldExtra > 0 ? `${base} regular and ${oldExtra} extra tiffin` : `${base} regular tiffin`;
      readbackHi = `${nh} का ${sHi} बंद कर दूँ? उनके ${partsHi} हट जाएँगे, उस दिन ${mHi} में उनका कुल 0 रहेगा।`;
      readbackEn = `Turn off ${ne}'s ${sEn}? Their ${partsEn} will be removed; their count for that ${mEn} becomes 0.`;
      return makeDraft({
        id: draftId,
        payload: { kind: 'skip', customer_id: c.id, service_date: date, meal, qty: removedTotal },
        title_hi: draftTitle('skip', meal, 'hi'),
        title_en: draftTitle('skip', meal, 'en'),
        readback_hi: readbackHi,
        readback_en: readbackEn,
        items: [
          cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
          cardItem('कब', 'When', { hi: `${T.dateLabel(date, today, 'hi')} · ${mHi}`, en: `${T.dateLabel(date, today, 'en')} · ${mEn}` }),
          cardItem('बंद हो रहे टिफिन', 'Tiffin removed', `−${removedTotal}`, 'bad'),
          cardItem('उनका नया कुल', 'Their new total', { hi: '0 टिफिन', en: '0 tiffin' }, 'muted'),
        ],
      });
    }
    // On-demand extras being cancelled.
    readbackHi = `${nh} के ${sHi} से ${oldExtra} ऑन-डिमांड टिफिन रद्द कर दूँ? उनका कुल 0 रहेगा।`;
    readbackEn = `Cancel ${ne}'s ${oldExtra} on-demand tiffin for ${sEn}? Their total becomes 0.`;
    return makeDraft({
      id: draftId,
      payload: { kind: 'skip', customer_id: c.id, service_date: date, meal, qty: oldExtra },
      title_hi: draftTitle('skip', meal, 'hi'),
      title_en: draftTitle('skip', meal, 'en'),
      readback_hi: readbackHi,
      readback_en: readbackEn,
      items: [
        cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
        cardItem('कब', 'When', { hi: `${T.dateLabel(date, today, 'hi')} · ${mHi}`, en: `${T.dateLabel(date, today, 'en')} · ${mEn}` }),
        cardItem('हट रहे टिफिन', 'Tiffin removed', `−${oldExtra}`, 'bad'),
        cardItem('उनका नया कुल', 'Their new total', { hi: '0 टिफिन', en: '0 tiffin' }, 'muted'),
      ],
    });
  }

  if (payload.kind === 'unskip') {
    if (base === 0 || !ov?.skipped) {
      return info(`${nh} का ${sHi} बंद नहीं है, यह पहले से चालू है।`, `${ne}'s ${sEn} is not off — it is already active.`);
    }
    return makeDraft({
      id: draftId,
      payload: { kind: 'unskip', customer_id: c.id, service_date: date, meal, qty: base },
      title_hi: draftTitle('unskip', meal, 'hi'),
      title_en: draftTitle('unskip', meal, 'en'),
      readback_hi: `${nh} का ${sHi} वापस चालू कर दूँ? ${base} रेगुलर टिफिन फिर से जुड़ जाएँगे, उनका कुल ${base} रहेगा।`,
      readback_en: `Turn ${ne}'s ${sEn} back on? Their ${base} regular tiffin will be added back, taking their total to ${base}.`,
      items: [
        cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
        cardItem('कब', 'When', { hi: `${T.dateLabel(date, today, 'hi')} · ${mHi}`, en: `${T.dateLabel(date, today, 'en')} · ${mEn}` }),
        cardItem('जुड़ रहे टिफिन', 'Tiffin added back', `+${base}`, 'good'),
        cardItem('उनका नया कुल', 'Their new total', { hi: `${base} टिफिन`, en: `${base} tiffin` }, 'accent'),
      ],
    });
  }

  if (payload.kind === 'add_extra') {
    const qty = payload.qty ?? 0;
    if (!Number.isInteger(qty) || qty <= 0 || qty > MAX_EXTRA_QTY) {
      return info('एक बार में 1 से 20 एक्स्ट्रा टिफिन तक जोड़ सकते हैं। कितने एक्स्ट्रा चाहिए?', 'I can add between 1 and 20 extra tiffin at a time. How many extra?');
    }
    if (ov?.skipped) {
      return info(`${nh} का ${sHi} अभी बंद है। पहले "चालू करो" कहिए, फिर एक्स्ट्रा जोड़ सकते हैं।`, `${ne}'s ${sEn} is currently off. Turn it on first, then add extras.`);
    }
    const newExtra = oldExtra + qty;
    const total = base + newExtra;
    const charge = qty * c.rate;
    let readbackHi: string;
    let readbackEn: string;
    if (oldExtra > 0) {
      readbackHi = `${nh} के ${sHi} में पहले से ${oldExtra} एक्स्ट्रा है; अब ${qty} और जोड़ दूँ? कुल एक्स्ट्रा ${newExtra}, कुल टिफिन ${total}। नए ${qty} का चार्ज ${T.formatRupeesSpeech(charge, 'hi')}।`;
      readbackEn = `${ne} already has ${oldExtra} extra for ${sEn}; add ${qty} more? That makes ${newExtra} extra and ${total} tiffin in total. The new ${qty} will add ${T.formatRupeesSpeech(charge, 'en')} to the charge.`;
    } else if (base > 0) {
      readbackHi = `${nh} के ${sHi} में ${qty} एक्स्ट्रा टिफिन जोड़ दूँ? रेगुलर ${base} और एक्स्ट्रा ${qty}, कुल ${total} टिफिन। एक्स्ट्रा का चार्ज ${T.formatRupeesSpeech(charge, 'hi')}।`;
      readbackEn = `Add ${qty} extra tiffin for ${ne}'s ${sEn}? Regular ${base} plus ${qty} extra makes ${total} tiffin. The extra charge is ${T.formatRupeesSpeech(charge, 'en')}.`;
    } else {
      readbackHi = `${nh} के ${sHi} में ${qty} ऑन-डिमांड टिफिन जोड़ दूँ? कुल ${total} टिफिन, चार्ज ${T.formatRupeesSpeech(charge, 'hi')}।`;
      readbackEn = `Add ${qty} on-demand tiffin for ${ne}'s ${sEn}? Total ${total} tiffin, charge ${T.formatRupeesSpeech(charge, 'en')}.`;
    }
    const items: CardItem[] = [
      cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
      cardItem('कब', 'When', { hi: `${T.dateLabel(date, today, 'hi')} · ${mHi}`, en: `${T.dateLabel(date, today, 'en')} · ${mEn}` }),
    ];
    if (base > 0) items.push(cardItem('रेगुलर', 'Regular', `${base}`));
    if (oldExtra > 0) items.push(cardItem('पहले से एक्स्ट्रा', 'Existing extra', `${oldExtra}`));
    items.push(
      cardItem('जोड़ रहे हैं', 'Adding', `+${qty}`, 'good'),
      cardItem('कुल टिफिन', 'New total', { hi: `${total} टिफिन`, en: `${total} tiffin` }, 'accent'),
      cardItem('नया चार्ज', 'New charge', T.formatRupees(charge), 'warn'),
    );
    return makeDraft({
      id: draftId,
      payload: { kind: 'add_extra', customer_id: c.id, service_date: date, meal, qty },
      title_hi: draftTitle('add_extra', meal, 'hi'),
      title_en: draftTitle('add_extra', meal, 'en'),
      readback_hi: readbackHi,
      readback_en: readbackEn,
      items,
    });
  }

  if (payload.kind === 'remove_extra') {
    if (oldExtra <= 0) {
      return info(`${nh} के ${sHi} में कोई एक्स्ट्रा टिफिन नहीं है।`, `${ne} has no extra tiffin for ${sEn}.`);
    }
    const removeAll = payload.remove_all === true || payload.qty === undefined || payload.qty === null;
    const requested = payload.qty ?? oldExtra;
    if (!removeAll && (!Number.isInteger(requested) || requested <= 0)) {
      return info('कितने एक्स्ट्रा हटाने हैं?', 'How many extras should I remove?');
    }
    const removeQty = removeAll ? oldExtra : Math.min(requested, oldExtra);
    const newExtra = oldExtra - removeQty;
    const total = base + newExtra;
    let remainHi: string;
    let remainEn: string;
    if (newExtra > 0 && base > 0) {
      remainHi = `अब कुल ${total} टिफिन रहेंगे — ${base} रेगुलर और ${newExtra} एक्स्ट्रा।`;
      remainEn = `That leaves ${total} tiffin — ${base} regular and ${newExtra} extra.`;
    } else if (newExtra > 0) {
      remainHi = `अब कुल ${newExtra} ऑन-डिमांड टिफिन रहेंगे।`;
      remainEn = `That leaves ${newExtra} on-demand tiffin.`;
    } else if (base > 0) {
      remainHi = `अब सिर्फ़ ${base} रेगुलर टिफिन रहेंगे, कुल ${base}।`;
      remainEn = `That leaves only the ${base} regular tiffin, ${base} in total.`;
    } else {
      remainHi = 'अब कोई टिफिन नहीं रहेगा, कुल 0।';
      remainEn = 'That leaves no tiffin, total 0.';
    }
    return makeDraft({
      id: draftId,
      payload: { kind: 'remove_extra', customer_id: c.id, service_date: date, meal, qty: removeQty },
      title_hi: draftTitle('remove_extra', meal, 'hi'),
      title_en: draftTitle('remove_extra', meal, 'en'),
      readback_hi: `${nh} के ${sHi} से ${removeQty} एक्स्ट्रा टिफिन हटा दूँ? ${remainHi}`,
      readback_en: `Remove ${removeQty} extra tiffin from ${ne}'s ${sEn}? ${remainEn}`,
      items: [
        cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
        cardItem('कब', 'When', { hi: `${T.dateLabel(date, today, 'hi')} · ${mHi}`, en: `${T.dateLabel(date, today, 'en')} · ${mEn}` }),
        cardItem('हट रहे एक्स्ट्रा', 'Extra removed', `−${removeQty}`, 'bad'),
        cardItem('कुल टिफिन', 'New total', { hi: `${total} टिफिन`, en: `${total} tiffin` }, 'accent'),
      ],
    });
  }

  return info('यह काम अभी नहीं कर सकती।', "I can't do that yet.");
}

// ---------------------------------------------------------------------------
// Commit
// ---------------------------------------------------------------------------

export interface CommitSuccess {
  ledger: LedgerRow;
  reply_hi: string;
  reply_en: string;
  result: ResultCard;
  committed: true;
}

function ledgerByDraft(db: Db, draftId: string): LedgerRow | null {
  return getLedgerByDraftId(db, draftId);
}

function insertLedger(
  db: Db,
  draft: Draft,
  row: {
    kind: string;
    customer_id: number;
    service_date?: string | null;
    meal?: string | null;
    qty?: number | null;
    amount?: number | null;
    description_hi: string;
    description_en: string;
  },
  nowIso: string,
): LedgerRow {
  const info = db
    .prepare(
      `INSERT INTO ledger (draft_id, kind, customer_id, service_date, meal, qty, amount, description_hi, description_en, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      draft.id,
      row.kind,
      row.customer_id,
      row.service_date ?? null,
      row.meal ?? null,
      row.qty ?? null,
      row.amount ?? null,
      row.description_hi,
      row.description_en,
      nowIso,
    );
  const id = Number(info.lastInsertRowid);
  const reference = referenceForId(id);
  db.prepare('UPDATE ledger SET reference = ? WHERE id = ?').run(reference, id);
  const created = db.prepare('SELECT * FROM ledger WHERE id = ?').get(id) as LedgerRow;
  return created;
}

function upsertOverride(db: Db, customerId: number, date: string, meal: Meal, skipped: 0 | 1, extraQty: number, nowIso: string): void {
  db.prepare(
    `INSERT INTO overrides (customer_id, service_date, meal, skipped, extra_qty, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(customer_id, service_date, meal) DO UPDATE SET
       skipped = excluded.skipped, extra_qty = excluded.extra_qty, updated_at = excluded.updated_at`,
  ).run(customerId, date, meal, skipped, extraQty, nowIso);
}

function deleteOverride(db: Db, customerId: number, date: string, meal: Meal): void {
  db.prepare('DELETE FROM overrides WHERE customer_id = ? AND service_date = ? AND meal = ?').run(customerId, date, meal);
}

function receiptFromExisting(db: Db, existing: LedgerRow): CommitSuccess {
  const c = existing.customer_id ? getCustomer(db, existing.customer_id) : null;
  const reference = existing.reference || referenceForId(existing.id);
  return {
    ledger: existing,
    committed: true,
    reply_hi: `यह एंट्री पहले ही दर्ज हो चुकी है। रेफरेंस ${reference}।`,
    reply_en: `This entry is already recorded. Reference ${reference}.`,
    result: {
      kind: 'receipt',
      title_hi: 'पहले से दर्ज है',
      title_en: 'Already recorded',
      subtitle_hi: existing.description_hi,
      subtitle_en: existing.description_en,
      reference,
      items: [
        cardItem('कस्टमर', 'Customer', { hi: c ? nameHi(c) : '', en: c ? nameEn(c) : '' }),
        cardItem('एंट्री', 'Entry', { hi: existing.description_hi, en: existing.description_en }),
      ],
    },
  };
}

export function commitDraft(db: Db, draft: Draft, now: Date = new Date()): CommitSuccess {
  return withTransaction(db, (): CommitSuccess => {
    const existing = ledgerByDraft(db, draft.id);
    if (existing) return receiptFromExisting(db, existing);

    const p = draft.payload;
    const c = getCustomer(db, p.customer_id);
    if (!c) throw new DomainError('Customer not found');
    const today = T.istToday(now);
    const nowIso = now.toISOString();
    const nh = nameHi(c);
    const ne = nameEn(c);

    if (p.kind === 'payment') {
      const amount = p.amount ?? 0;
      if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_PAYMENT) throw new DomainError('Invalid payment amount');
      db.prepare("INSERT INTO payments (customer_id, amount, kind, reverses_id, note, created_at) VALUES (?, ?, 'payment', NULL, ?, ?)").run(
        c.id,
        amount,
        'voice',
        nowIso,
      );
      const ledger = insertLedger(
        db,
        draft,
        {
          kind: 'payment',
          customer_id: c.id,
          amount,
          description_hi: `${nh} से ${T.formatRupeesSpeech(amount, 'hi')} का पेमेंट`,
          description_en: `${ne} paid ${T.formatRupeesSpeech(amount, 'en')}`,
        },
        nowIso,
      );
      const reference = ledger.reference;
      const after = computeBalance(db, c, today).balance;
      const afterHi = balanceSpeech(after, 'hi');
      const afterEn = balanceSpeech(after, 'en');
      return {
        ledger,
        committed: true,
        reply_hi: `पेमेंट दर्ज हो गया! ${nh} का हिसाब अब: ${afterHi}। रेफरेंस ${reference}।`,
        reply_en: `Payment recorded! ${ne}'s balance is now ${afterEn}. Reference ${reference}.`,
        result: {
          kind: 'receipt',
          title_hi: 'पेमेंट दर्ज हो गया',
          title_en: 'Payment recorded',
          subtitle_hi: `${nh} से ${T.formatRupees(amount)}`,
          subtitle_en: `${ne} paid ${T.formatRupees(amount)}`,
          reference,
          items: [
            cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
            cardItem('पेमेंट', 'Payment', T.formatRupees(amount), 'good'),
            cardItem('अब बाकी', 'Balance now', after < 0 ? `${T.formatRupees(-after)} advance` : after === 0 ? 'Clear' : T.formatRupees(after), after > 0 ? 'accent' : 'good'),
          ],
        },
      };
    }

    if (p.kind === 'reverse_payment') {
      const original = p.payment_id
        ? (db.prepare('SELECT * FROM payments WHERE id = ?').get(p.payment_id) as PaymentRow | undefined)
        : undefined;
      if (!original || original.customer_id !== c.id || original.kind !== 'payment') throw new DomainError('Payment not found');
      if (original.reversed_at) throw new DomainError('Payment already reversed');
      db.prepare('UPDATE payments SET reversed_at = ? WHERE id = ?').run(nowIso, original.id);
      db.prepare("INSERT INTO payments (customer_id, amount, kind, reverses_id, note, created_at) VALUES (?, ?, 'reversal', ?, ?, ?)").run(
        c.id,
        original.amount,
        original.id,
        'voice reversal',
        nowIso,
      );
      const payDate = T.istToday(new Date(original.created_at));
      const ledger = insertLedger(
        db,
        draft,
        {
          kind: 'payment_reversal',
          customer_id: c.id,
          amount: -original.amount,
          description_hi: `${nh} का ${T.formatRupeesSpeech(original.amount, 'hi')} का पेमेंट रिवर्स (${T.dateShort(payDate, 'hi')})`,
          description_en: `${ne}'s payment of ${T.formatRupeesSpeech(original.amount, 'en')} reversed (${T.dateShort(payDate, 'en')})`,
        },
        nowIso,
      );
      const reference = ledger.reference;
      const after = computeBalance(db, c, today).balance;
      return {
        ledger,
        committed: true,
        reply_hi: `पेमेंट रिवर्स हो गया! ${nh} का हिसाब अब: ${balanceSpeech(after, 'hi')}। रेफरेंस ${reference}।`,
        reply_en: `Payment reversed! ${ne}'s balance is now ${balanceSpeech(after, 'en')}. Reference ${reference}.`,
        result: {
          kind: 'receipt',
          title_hi: 'पेमेंट रिवर्स हो गया',
          title_en: 'Payment reversed',
          subtitle_hi: `${nh} का ${T.formatRupees(original.amount)} का पेमेंट रद्द`,
          subtitle_en: `${ne}'s payment of ${T.formatRupees(original.amount)} was reversed`,
          reference,
          items: [
            cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
            cardItem('रिवर्स पेमेंट', 'Reversed payment', `−${T.formatRupees(original.amount)}`, 'bad'),
            cardItem('अब बाकी', 'Balance now', after < 0 ? `${T.formatRupees(-after)} advance` : after === 0 ? 'Clear' : T.formatRupees(after), after > 0 ? 'accent' : 'good'),
          ],
        },
      };
    }

    // Service-bound kinds
    if (!p.service_date || !p.meal) throw new DomainError('Missing service date or meal');
    if (T.isPastDate(p.service_date, today)) throw new DomainError('Cannot change a past date');
    if (!T.isWithinHorizon(p.service_date, today, 7)) throw new DomainError('Date outside booking horizon');
    const date = p.service_date;
    const meal = p.meal;
    const base = regularQty(c, meal);
    const ov = getOverride(db, c.id, date, meal);
    const oldExtra = ov?.skipped ? 0 : (ov?.extra_qty ?? 0);
    const mHi = T.MEAL_LABEL_HI[meal];
    const mEn = T.MEAL_LABEL_EN[meal].toLowerCase();
    const sHi = svcHi(date, today, meal);
    const sEn = svcEn(date, today, meal);
    const dateShortHi = T.dateShort(date, 'hi');
    const dateShortEn = T.dateShort(date, 'en');

    if (p.kind === 'skip') {
      if (base > 0) {
        if (ov?.skipped) throw new DomainError('Already skipped');
        const removed = base + oldExtra;
        upsertOverride(db, c.id, date, meal, 1, 0, nowIso);
        const ledger = insertLedger(
          db,
          draft,
          {
            kind: 'skip',
            customer_id: c.id,
            service_date: date,
            meal,
            qty: removed,
            description_hi: `${nh} — ${dateShortHi} ${mHi} बंद (${removed} टिफिन कम)`,
            description_en: `${ne} — ${dateShortEn} ${mEn} off (${removed} tiffin less)`,
          },
          nowIso,
        );
        const total = mealBoard(db, date, meal).total_tiffins;
        const reference = ledger.reference;
        return {
          ledger,
          committed: true,
          reply_hi: `हो गया! ${nh} का ${sHi} बंद हो गया। ${T.dateLabel(date, today, 'hi')} के ${mHi} में अब कुल ${total} टिफिन हैं। रेफरेंस ${reference}।`,
          reply_en: `Done! ${ne}'s ${sEn} is off. Total tiffin for ${T.dateLabel(date, today, 'en')} ${mEn} is now ${total}. Reference ${reference}.`,
          result: {
            kind: 'receipt',
            title_hi: `${mHi} बंद हो गया`,
            title_en: `${T.MEAL_LABEL_EN[meal]} turned off`,
            subtitle_hi: `${nh} · ${T.dateLabel(date, today, 'hi')}`,
            subtitle_en: `${ne} · ${T.dateLabel(date, today, 'en')}`,
            reference,
            items: [
              cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
              cardItem('क्या हुआ', 'What changed', { hi: `${removed} टिफिन कम`, en: `${removed} tiffin less` }, 'bad'),
              cardItem(`${mHi} में कुल टिफिन`, `Total ${mEn} tiffin`, `${total}`, 'accent'),
            ],
          },
        };
      }
      if (oldExtra > 0) {
        deleteOverride(db, c.id, date, meal);
        const ledger = insertLedger(
          db,
          draft,
          {
            kind: 'skip',
            customer_id: c.id,
            service_date: date,
            meal,
            qty: oldExtra,
            description_hi: `${nh} — ${dateShortHi} ${mHi} के ${oldExtra} ऑन-डिमांड टिफिन रद्द`,
            description_en: `${ne} — ${oldExtra} on-demand tiffin cancelled for ${dateShortEn} ${mEn}`,
          },
          nowIso,
        );
        const total = mealBoard(db, date, meal).total_tiffins;
        const reference = ledger.reference;
        return {
          ledger,
          committed: true,
          reply_hi: `हो गया! ${nh} के ${sHi} से ${oldExtra} ऑन-डिमांड टिफिन हट गए। उस दिन ${mHi} में अब कुल ${total} टिफिन हैं। रेफरेंस ${reference}।`,
          reply_en: `Done! ${ne}'s ${oldExtra} on-demand tiffin for ${sEn} were cancelled. Total for ${mEn} is now ${total}. Reference ${reference}.`,
          result: {
            kind: 'receipt',
            title_hi: 'ऑर्डर रद्द हो गया',
            title_en: 'Order cancelled',
            subtitle_hi: `${nh} · ${T.dateLabel(date, today, 'hi')} · ${mHi}`,
            subtitle_en: `${ne} · ${T.dateLabel(date, today, 'en')} · ${mEn}`,
            reference,
            items: [
              cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
              cardItem('क्या हुआ', 'What changed', { hi: `${oldExtra} ऑन-डिमांड टिफिन रद्द`, en: `${oldExtra} on-demand tiffin cancelled` }, 'bad'),
              cardItem(`${mHi} में कुल टिफिन`, `Total ${mEn} tiffin`, `${total}`, 'accent'),
            ],
          },
        };
      }
      throw new DomainError('Nothing to skip');
    }

    if (p.kind === 'unskip') {
      if (base <= 0 || !ov?.skipped) throw new DomainError('Not skipped');
      deleteOverride(db, c.id, date, meal);
      const ledger = insertLedger(
        db,
        draft,
        {
          kind: 'unskip',
          customer_id: c.id,
          service_date: date,
          meal,
          qty: base,
          description_hi: `${nh} — ${dateShortHi} ${mHi} वापस चालू (${base} टिफिन जुड़े)`,
          description_en: `${ne} — ${dateShortEn} ${mEn} back on (${base} tiffin added)`,
        },
        nowIso,
      );
      const total = mealBoard(db, date, meal).total_tiffins;
      const reference = ledger.reference;
      return {
        ledger,
        committed: true,
        reply_hi: `हो गया! ${nh} का ${sHi} वापस चालू है। ${base} टिफिन जुड़ गए; अब उस दिन ${mHi} में कुल ${total} टिफिन हैं। रेफरेंस ${reference}।`,
        reply_en: `Done! ${ne}'s ${sEn} is back on. ${base} tiffin were added; total for ${mEn} is now ${total}. Reference ${reference}.`,
        result: {
          kind: 'receipt',
          title_hi: `${mHi} वापस चालू`,
          title_en: `${T.MEAL_LABEL_EN[meal]} back on`,
          subtitle_hi: `${nh} · ${T.dateLabel(date, today, 'hi')}`,
          subtitle_en: `${ne} · ${T.dateLabel(date, today, 'en')}`,
          reference,
          items: [
            cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
            cardItem('क्या हुआ', 'What changed', { hi: `${base} टिफिन जुड़े`, en: `${base} tiffin added back` }, 'good'),
            cardItem(`${mHi} में कुल टिफिन`, `Total ${mEn} tiffin`, `${total}`, 'accent'),
          ],
        },
      };
    }

    if (p.kind === 'add_extra') {
      const qty = p.qty ?? 0;
      if (!Number.isInteger(qty) || qty <= 0 || qty > MAX_EXTRA_QTY) throw new DomainError('Invalid extra quantity');
      if (ov?.skipped) throw new DomainError('Meal is off');
      const newExtra = oldExtra + qty;
      const total = base + newExtra;
      const charge = qty * c.rate;
      upsertOverride(db, c.id, date, meal, 0, newExtra, nowIso);
      const ledger = insertLedger(
        db,
        draft,
        {
          kind: 'extra',
          customer_id: c.id,
          service_date: date,
          meal,
          qty,
          amount: charge,
          description_hi: `${nh} — ${dateShortHi} ${mHi} में ${qty} एक्स्ट्रा (कुल ${total} टिफिन)`,
          description_en: `${ne} — ${qty} extra for ${dateShortEn} ${mEn} (total ${total} tiffin)`,
        },
        nowIso,
      );
      const boardTotal = mealBoard(db, date, meal).total_tiffins;
      const reference = ledger.reference;
      return {
        ledger,
        committed: true,
        reply_hi: `हो गया! ${nh} के ${sHi} में ${qty} एक्स्ट्रा जुड़ गए। उनका कुल ${total} टिफिन, और उस दिन ${mHi} में कुल ${boardTotal} टिफिन हैं। रेफरेंस ${reference}।`,
        reply_en: `Done! ${qty} extra added for ${ne}'s ${sEn}. Their total is ${total} tiffin; the ${mEn} count is now ${boardTotal}. Reference ${reference}.`,
        result: {
          kind: 'receipt',
          title_hi: 'एक्स्ट्रा टिफिन जुड़ गए',
          title_en: 'Extra tiffin added',
          subtitle_hi: `${nh} · ${T.dateLabel(date, today, 'hi')} · ${mHi}`,
          subtitle_en: `${ne} · ${T.dateLabel(date, today, 'en')} · ${mEn}`,
          reference,
          items: [
            cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
            cardItem('जोड़े गए', 'Added', `+${qty} extra`, 'good'),
            cardItem('उनका कुल', 'Their total', { hi: `${total} टिफिन`, en: `${total} tiffin` }, 'accent'),
            cardItem('चार्ज', 'Charge', T.formatRupees(charge), 'warn'),
            cardItem(`${mHi} में कुल टिफिन`, `Total ${mEn} tiffin`, `${boardTotal}`, 'accent'),
          ],
        },
      };
    }

    if (p.kind === 'remove_extra') {
      if (oldExtra <= 0) throw new DomainError('No extra tiffin to remove');
      const removeQty = Math.min(p.qty ?? oldExtra, oldExtra);
      if (removeQty <= 0) throw new DomainError('Invalid removal quantity');
      const newExtra = oldExtra - removeQty;
      const total = base + newExtra;
      const charge = removeQty * c.rate;
      // With no extras left and no skip flag, the override row is just noise.
      if (newExtra === 0) deleteOverride(db, c.id, date, meal);
      else upsertOverride(db, c.id, date, meal, 0, newExtra, nowIso);
      const ledger = insertLedger(
        db,
        draft,
        {
          kind: 'extra_removed',
          customer_id: c.id,
          service_date: date,
          meal,
          qty: removeQty,
          amount: -charge,
          description_hi: `${nh} — ${dateShortHi} ${mHi} से ${removeQty} एक्स्ट्रा हटाए (कुल ${total} टिफिन)`,
          description_en: `${ne} — ${removeQty} extra removed from ${dateShortEn} ${mEn} (total ${total} tiffin)`,
        },
        nowIso,
      );
      const boardTotal = mealBoard(db, date, meal).total_tiffins;
      const reference = ledger.reference;
      return {
        ledger,
        committed: true,
        reply_hi: `हो गया! ${nh} के ${sHi} से ${removeQty} एक्स्ट्रा हट गए। अब उनका कुल ${total} टिफिन, और उस दिन ${mHi} में कुल ${boardTotal} टिफिन हैं। रेफरेंस ${reference}।`,
        reply_en: `Done! ${removeQty} extra removed from ${ne}'s ${sEn}. Their total is now ${total} tiffin; the ${mEn} count is ${boardTotal}. Reference ${reference}.`,
        result: {
          kind: 'receipt',
          title_hi: 'एक्स्ट्रा टिफिन हट गए',
          title_en: 'Extra tiffin removed',
          subtitle_hi: `${nh} · ${T.dateLabel(date, today, 'hi')} · ${mHi}`,
          subtitle_en: `${ne} · ${T.dateLabel(date, today, 'en')} · ${mEn}`,
          reference,
          items: [
            cardItem('कस्टमर', 'Customer', { hi: nh, en: ne }),
            cardItem('हटाए गए', 'Removed', `−${removeQty} extra`, 'bad'),
            cardItem('उनका कुल', 'Their total', { hi: `${total} टिफिन`, en: `${total} tiffin` }, 'accent'),
            cardItem(`${mHi} में कुल टिफिन`, `Total ${mEn} tiffin`, `${boardTotal}`, 'accent'),
          ],
        },
      };
    }

    throw new DomainError('Unsupported draft kind');
  });
}

// ---------------------------------------------------------------------------
// Add customer
// ---------------------------------------------------------------------------

export interface AddCustomerResult {
  ok: true;
  customer: CustomerRecord;
}

export interface AddCustomerError {
  ok: false;
  error: string;
}

function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildAliases(name: string, nameHi: string): string[] {
  const set = new Set<string>();
  const addFrom = (raw: string) => {
    const n = raw.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!n) return;
    set.add(n);
    const tokens = n.split(' ');
    if (tokens.length > 1) {
      const honorifics = ['ji', 'jee', 'aunty', 'didi', 'bhai', 'bhaiya', 'bhaiyya', 'जी', 'आंटी', 'दीदी', 'भाई', 'भाईया', 'भैया'];
      const first = tokens.filter((t) => !honorifics.includes(t));
      if (first.length > 0) {
        set.add(first[0]);
        if (first.length > 1) set.add(first.join(' '));
      }
      // Also allow first name + honorific (e.g. "verma ji" from "verma aunty")
      if (first.length === 1) {
        set.add(`${first[0]} ji`);
        set.add(`${first[0]} जी`);
      }
    }
  };
  addFrom(name);
  if (nameHi) addFrom(nameHi);
  return Array.from(set);
}

export function addCustomer(db: Db, input: NewCustomerInput, now: Date = new Date()): AddCustomerResult | AddCustomerError {
  const rawName = (input.name ?? '').trim().replace(/\s+/g, ' ');
  const nameHi = (input.name_hi ?? '').trim().replace(/\s+/g, ' ');
  // A Hindi-only entry is valid: if the Roman/primary field is empty, use the
  // Hindi name as the primary name so it appears and is spoken in Hindi.
  const name = rawName || nameHi;
  if (name.length < 2) return { ok: false, error: 'नाम कम से कम दो अक्षरों का होना चाहिए।' };
  if (name.length > 40) return { ok: false, error: 'नाम बहुत लंबा है।' };

  const rate = input.rate ?? DEFAULT_RATE;
  const lunch = input.regular_lunch_qty ?? 0;
  const dinner = input.regular_dinner_qty ?? 0;
  if (!Number.isInteger(rate) || rate <= 0 || rate > 10000) return { ok: false, error: 'रेट 1 से 10,000 रुपये के बीच होना चाहिए।' };
  if (!Number.isInteger(lunch) || lunch < 0 || lunch > MAX_EXTRA_QTY || !Number.isInteger(dinner) || dinner < 0 || dinner > MAX_EXTRA_QTY) {
    return { ok: false, error: 'रेगुलर टिफिन 0 से 20 के बीच होने चाहिए।' };
  }

  const existing = listCustomers(db).find((c) => normalizeName(c.name) === normalizeName(name) || (nameHi && normalizeName(c.name_hi) === normalizeName(nameHi)));
  if (existing) return { ok: false, error: `"${existing.name}" पहले से मौजूद है।` };

  const today = T.istToday(now);
  let since = input.regular_since?.trim() || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || Number.isNaN(Date.parse(`${since}T12:00:00Z`))) since = today;
  if (T.diffDays(today, since) < 0) since = today; // no back-dated customers (avoids surprise bills)
  if (T.diffDays(today, since) > 31) since = today; // ignore absurdly far start dates
  const nowIso = now.toISOString();
  const aliases = buildAliases(name, nameHi);
  const info = db
    .prepare(
      `INSERT INTO customers (name, name_hi, aliases, rate, regular_lunch_qty, regular_dinner_qty, regular_since, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(name, nameHi, JSON.stringify(aliases), rate, lunch, dinner, since, nowIso);
  const customer = getCustomer(db, Number(info.lastInsertRowid));
  if (!customer) return { ok: false, error: 'कस्टमर सेव नहीं हो सका।' };
  return { ok: true, customer };
}

/** Update aliases for tests / future admin editing. */
export function randomDraftId(): string {
  return crypto.randomUUID();
}
