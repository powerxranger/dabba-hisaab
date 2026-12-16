import { describe, expect, it } from 'vitest';
import { createDb, listCustomers, seedDemo } from './db';
import { parseLocal } from './nlu/local';
import {
  classifyYesNo,
  cleanText,
  extractNumbers,
  integerHits,
  parseDateExpr,
  parseMeal,
} from './nlu/normalize';

const NOW = new Date('2026-12-15T13:00:00+05:30');

function setup() {
  const db = createDb(':memory:');
  seedDemo(db, NOW);
  return { db, customers: listCustomers(db), now: NOW };
}

describe('normalization and number parsing', () => {
  it('preserves Devanagari vowel signs while cleaning punctuation', () => {
    expect(cleanText('गुप्ता जी, आज लंच बंद!')).toBe('गुप्ता जी आज लंच बंद');
    expect(cleanText('शर्मा जी ने ₹500 दिए।')).toBe('शर्मा जी ने 500 दिए');
  });

  it('extracts Hindi and English numbers, including compound phrases', () => {
    const n = (s: string) => extractNumbers(cleanText(s)).map((h) => h.value);
    expect(n('do sau pachas')).toEqual([250]);
    expect(n('dedh sau')).toEqual([150]);
    expect(n('ek hazar do sau')).toEqual([1200]);
    expect(n('pandrah sau')).toEqual([1500]);
    expect(n('paanch sau')).toEqual([500]);
    expect(n('५००')).toEqual([500]);
    expect(n('500 200')).toEqual([500, 200]);
    expect(n('2 tiffin aur 3 extra')).toEqual([2, 3]);
    expect(integerHits(cleanText('do sau pachas')).map((h) => h.value)).toEqual([250]);
  });

  it('does not treat English "no" as nine', () => {
    expect(extractNumbers(cleanText('no lunch')).map((h) => h.value)).toEqual([]);
  });
});

describe('date and meal parsing', () => {
  it('prefers the longest match and the last date mentioned', () => {
    expect(parseDateExpr(cleanText('day after tomorrow')).date_expr).toBe('day_after');
    expect(parseDateExpr(cleanText('parson')).date_expr).toBe('day_after');
    expect(parseDateExpr(cleanText('aaj nahi kal')).date_expr).toBe('tomorrow');
    expect(parseDateExpr(cleanText('kal nahi aaj')).date_expr).toBe('today');
    expect(parseDateExpr(cleanText('Sunday')).weekday).toBe(0);
    expect(parseDateExpr(cleanText('Gupta ji ka lunch')).date_expr).toBeNull();
  });

  it('returns both meals only when they are joined', () => {
    expect(parseMeal(cleanText('lunch aur dinner'))).toBe('both');
    expect(parseMeal(cleanText('lunch nahi dinner'))).toBe('dinner');
    expect(parseMeal(cleanText('kal raat'))).toBe('dinner');
    expect(parseMeal(cleanText('aaj dopahar'))).toBe('lunch');
    expect(parseMeal(cleanText('Gupta ji ka band karo'))).toBeNull();
  });
});

describe('confirmation answers', () => {
  const cases: Array<[string, string]> = [
    ['haan', 'yes'],
    ['haan ji', 'yes'],
    ['ji', 'yes'],
    ['theek hai', 'yes'],
    ['ok', 'yes'],
    ['haan bilkul sahi hai', 'yes'],
    ['kar do', 'yes'],
    ['nahi', 'no'],
    ['nahi ji', 'no'],
    ['cancel karo', 'no'],
    ['ruko', 'no'],
    ['galat hai', 'no'],
    ['nahi, 3 extra', 'unclear'],
    ['haan, kal karo', 'unclear'],
    ['kal karo', 'unclear'],
    ['3', 'unclear'],
    ['haan cancel karo', 'unclear'],
    ['nahi sahi hai', 'unclear'],
  ];
  it.each(cases)('%s -> %s', (text, expected) => {
    expect(classifyYesNo(text)).toBe(expected);
  });
});

describe('local Hinglish intent parser', () => {
  it('parses skip in Roman and Devanagari', () => {
    const { customers, now } = setup();
    for (const text of ['Gupta ji ka aaj lunch band kar do', 'गुप्ता जी का आज लंच बंद कर दो', 'गुप्ता जी आज दोपहर नहीं लेंगे']) {
      const p = parseLocal(text, { customers, now });
      expect(p.intent).toBe('skip');
      expect(p.customer_name).toBe('Gupta ji');
      expect(p.meal).toBe('lunch');
      expect(p.date_expr).toBe('today');
    }
  });

  it('parses payments with Hindi number words', () => {
    const { customers, now } = setup();
    const p1 = parseLocal('Sharma ji ne paanch sau rupaye diye', { customers, now });
    expect(p1).toMatchObject({ intent: 'payment', customer_name: 'Sharma ji', amount: 500 });
    const p2 = parseLocal('शर्मा जी ने 500 रुपये दिए', { customers, now });
    expect(p2).toMatchObject({ intent: 'payment', customer_name: 'Sharma ji', amount: 500 });
    const p3 = parseLocal('Sharma ji ne payment kiya', { customers, now });
    expect(p3.intent).toBe('payment');
    expect(p3.amount).toBeNull();
  });

  it('parses extras, date, meal and quantity', () => {
    const { customers, now } = setup();
    const p = parseLocal('Rajesh bhaiya ke kal raat ke 2 extra tiffin bhejo', { customers, now });
    expect(p).toMatchObject({
      intent: 'add_extra',
      customer_name: 'Rajesh bhaiya',
      date_expr: 'tomorrow',
      meal: 'dinner',
      qty: 2,
    });
    const p2 = parseLocal('गुप्ता जी के कल के लिए दो टिफिन और भेजो', { customers, now });
    expect(p2).toMatchObject({ intent: 'add_extra', customer_name: 'Gupta ji', date_expr: 'tomorrow', qty: 2 });
  });

  it('parses removals, cancellations and unskips', () => {
    const { customers, now } = setup();
    expect(parseLocal('Gupta ji ke saare extra hata do', { customers, now })).toMatchObject({
      intent: 'remove_extra',
      customer_name: 'Gupta ji',
      remove_all: true,
    });
    expect(parseLocal('Gupta ji ke ek extra kam karo', { customers, now })).toMatchObject({
      intent: 'remove_extra',
      qty: 1,
      remove_all: false,
    });
    expect(parseLocal('Gupta ji ka lunch chalu karo', { customers, now })).toMatchObject({
      intent: 'unskip',
      customer_name: 'Gupta ji',
      meal: 'lunch',
    });
    expect(parseLocal('Verma aunty kal nahi lenge', { customers, now })).toMatchObject({
      intent: 'skip',
      customer_name: 'Verma aunty',
      date_expr: 'tomorrow',
    });
  });

  it('parses payment reversals', () => {
    const { customers, now } = setup();
    expect(parseLocal('Sharma ji ka payment wapas karo', { customers, now })).toMatchObject({
      intent: 'reverse_payment',
      customer_name: 'Sharma ji',
    });
    expect(parseLocal('गुप्ता जी की आखिरी एंट्री गलत है', { customers, now })).toMatchObject({
      intent: 'reverse_payment',
      customer_name: 'Gupta ji',
    });
  });

  it('parses counts, balances, totals, help and greetings', () => {
    const { customers, now } = setup();
    const summary = parseLocal('कल कितने टिफिन बनाने हैं?', { customers, now });
    expect(summary).toMatchObject({ intent: 'daily_summary', date_expr: 'tomorrow', meal: null, customer_id: null });
    expect(parseLocal('Aaj lunch kitna banana hai', { customers, now })).toMatchObject({
      intent: 'daily_summary',
      date_expr: 'today',
      meal: 'lunch',
    });
    expect(parseLocal('Sharma ji ka kitna baaki hai?', { customers, now })).toMatchObject({
      intent: 'customer_balance',
      customer_name: 'Sharma ji',
    });
    expect(parseLocal('sabka hisaab', { customers, now })).toMatchObject({ intent: 'all_balances' });
    expect(parseLocal('kitna baaki hai', { customers, now })).toMatchObject({
      intent: 'customer_balance',
      customer_id: null,
    });
    expect(parseLocal('नमस्ते', { customers, now }).intent).toBe('greeting');
    expect(parseLocal('madad chahiye', { customers, now }).intent).toBe('help');
    expect(parseLocal('kuch bhi random', { customers, now }).intent).toBe('unknown');
  });

  it('does not turn a long off-topic/question sentence containing "N tiffin" into an order', () => {
    const { customers, now } = setup();
    const offTopic = parseLocal('savita bhabhi pehchante ho jo teen tiffin ek saath andar leti hai?', { customers, now });
    expect(offTopic.intent).toBe('unknown');
    expect(offTopic.qty).toBeNull();

    const englishOffTopic = parseLocal('do you know who takes three tiffin at once?', { customers, now });
    expect(englishOffTopic.intent).toBe('unknown');

    // Short, neutral order phrasing without an explicit verb still works.
    const shortOrder = parseLocal('Gupta ji ke 2 tiffin', { customers, now });
    expect(shortOrder).toMatchObject({ intent: 'add_extra', customer_name: 'Gupta ji', qty: 2 });
    const shortOrderWithDate = parseLocal('Rajesh bhaiya ke kal ke liye 2 tiffin', { customers, now });
    expect(shortOrderWithDate).toMatchObject({ intent: 'add_extra', customer_name: 'Rajesh bhaiya', date_expr: 'tomorrow', qty: 2 });
  });

  it('flags two different customers as ambiguous', () => {
    const { customers, now } = setup();
    const p = parseLocal('Gupta ji aur Sharma ji ka kal lunch band karo', { customers, now });
    expect(p.intent).toBe('skip');
    expect(p.customer_id).toBeNull();
    expect(p.ambiguous_customer).toBe(true);
  });

  it('matches typical ASR slips conservatively', () => {
    const { customers, now } = setup();
    const p = parseLocal('गुपता जी का आज लंच बंद करो', { customers, now });
    expect(p.customer_name).toBe('Gupta ji');
    expect(p.intent).toBe('skip');
  });
});
