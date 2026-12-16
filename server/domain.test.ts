import { beforeEach, describe, expect, it } from 'vitest';
import type { DraftPayload } from '../shared/types';
import { addCustomer, commitDraft, computeBalance, dashboardData, DomainError, mealBoard, prepareDraft } from './domain';
import { createDb, getCustomer, getOverride, listCustomers, seedDemo, type Db } from './db';

const NOW = new Date('2026-12-15T13:00:00+05:30'); // Tuesday, 15 Dec 2026, 1:00 pm IST
const TODAY = '2026-12-15';

function customerId(db: Db, name: string): number {
  const c = listCustomers(db).find((x) => x.name === name);
  if (!c) throw new Error(`missing seed customer ${name}`);
  return c.id;
}

function makeDraft(db: Db, payload: DraftPayload, id = `draft-${Math.random().toString(36).slice(2)}`) {
  const outcome = prepareDraft(db, payload, TODAY, id);
  return { outcome, id };
}

function expectDraft(outcome: ReturnType<typeof prepareDraft>) {
  if (outcome.kind !== 'draft') throw new Error(`expected draft, got info: ${outcome.reply_en}`);
  return outcome.draft;
}

describe('seed data and dashboard', () => {
  let db: Db;
  beforeEach(() => {
    db = createDb(':memory:');
    seedDemo(db, NOW);
  });

  it('computes seeded lunch and dinner counts', () => {
    const lunch = mealBoard(db, TODAY, 'lunch');
    expect(lunch).toMatchObject({
      total_tiffins: 9,
      regular_tiffins: 7,
      extra_tiffins: 2,
      regular_customers: 7,
    });
    expect(lunch.skipped.map((x) => x.name).sort()).toEqual(['Iyer aunty', 'Verma aunty']);
    expect(lunch.extras).toEqual([{ customer_id: customerId(db, 'Gupta ji'), name: 'Gupta ji', name_hi: 'गुप्ता जी', qty: 2 }]);

    const dinner = mealBoard(db, TODAY, 'dinner');
    expect(dinner).toMatchObject({
      total_tiffins: 8,
      regular_tiffins: 7,
      extra_tiffins: 1,
      regular_customers: 7,
    });
    expect(dinner.skipped.map((x) => x.name)).toEqual(['Sharma ji']);
    expect(dinner.extras.map((x) => x.name)).toEqual(['Rajesh bhaiya']);
  });

  it('computes balances from regular tiffin, extras, skips and payments', () => {
    const expected: Record<string, number> = {
      'Gupta ji': 2760, // 45 tiffin + 2 extra = 47*80=3760; paid 1000
      'Sharma ji': 2110, // 30-1=29*90=2610; paid 500
      'Verma aunty': 2320, // 30-1=29*80
      'Rajesh bhaiya': 4690, // 60+1=61*90=5490; paid 800
      'Meena didi': 1200, // 15*80
      'Anil bhai': 1200, // 15*80
      'Iyer aunty': 2465, // 29*85
      Priya: 2400, // 30*80
    };
    for (const c of listCustomers(db)) {
      expect(computeBalance(db, c, TODAY).balance).toBe(expected[c.name]);
    }
    const dash = dashboardData(db, NOW, 'local');
    expect(dash.total_tiffins).toBe(17);
    expect(dash.total_outstanding).toBe(19145);
    expect(dash.total_advance).toBe(0);
    expect(dash.paid_today).toBe(0);
    expect(dash.recent).toHaveLength(8);
    expect(dash.recent[0].kind).toBe('skip');
    expect(dash.today_label_hi).toContain('आज');
  });

  it('future dates start from the regular baseline without today\'s overrides', () => {
    const tomorrow = mealBoard(db, '2026-12-16', 'lunch');
    expect(tomorrow).toMatchObject({ total_tiffins: 9, regular_tiffins: 9, extra_tiffins: 0 });
    expect(tomorrow.skipped).toEqual([]);
    expect(tomorrow.extras).toEqual([]);
    const far = mealBoard(db, '2026-12-20', 'dinner');
    expect(far.total_tiffins).toBe(8);
  });
});

describe('skip / unskip / extras', () => {
  let db: Db;
  beforeEach(() => {
    db = createDb(':memory:');
    seedDemo(db, NOW);
  });

  it('prepares without writing, then commits a skip exactly once', () => {
    const gupta = customerId(db, 'Gupta ji');
    const { outcome } = makeDraft(db, { kind: 'skip', customer_id: gupta, service_date: '2026-12-16', meal: 'lunch' }, 'skip-1');
    const draft = expectDraft(outcome);
    expect(draft.readback_hi).toContain('कल');
    expect(draft.readback_hi).toContain('हाँ या नहीं?');

    // Prepare must not mutate counts.
    expect(mealBoard(db, '2026-12-16', 'lunch').total_tiffins).toBe(9);

    const first = commitDraft(db, draft, NOW);
    expect(first.committed).toBe(true);
    expect(first.ledger.reference).toMatch(/^DH-\d+$/);
    expect(first.result.kind).toBe('receipt');
    const after = mealBoard(db, '2026-12-16', 'lunch');
    expect(after).toMatchObject({ total_tiffins: 7, regular_tiffins: 7, extra_tiffins: 0 });
    expect(after.skipped.map((x) => x.name)).toEqual(['Gupta ji']);

    // Idempotent commit (network retry) returns the same reference and adds no row.
    const ledgerCount = (db.prepare('SELECT COUNT(*) AS n FROM ledger').get() as { n: number }).n;
    const second = commitDraft(db, draft, NOW);
    expect(second.ledger.reference).toBe(first.ledger.reference);
    expect((db.prepare('SELECT COUNT(*) AS n FROM ledger').get() as { n: number }).n).toBe(ledgerCount);
  });

  it('skipping a regular meal that already has extras removes both', () => {
    const gupta = customerId(db, 'Gupta ji');
    const { outcome } = makeDraft(db, { kind: 'skip', customer_id: gupta, service_date: TODAY, meal: 'lunch' }, 'skip-today');
    const draft = expectDraft(outcome);
    expect(draft.readback_hi).toContain('2 रेगुलर और 2 एक्स्ट्रा');
    const result = commitDraft(db, draft, NOW);
    expect(result.ledger.qty).toBe(4);
    expect(mealBoard(db, TODAY, 'lunch')).toMatchObject({ total_tiffins: 5, regular_tiffins: 5, extra_tiffins: 0 });
  });

  it('cancelling an on-demand order with no regular baseline works', () => {
    const priya = customerId(db, 'Priya');
    const add = expectDraft(makeDraft(db, { kind: 'add_extra', customer_id: priya, service_date: '2026-12-16', meal: 'dinner', qty: 2 }).outcome);
    commitDraft(db, add, NOW);
    const before = mealBoard(db, '2026-12-16', 'dinner');
    expect(before.total_tiffins).toBe(10); // 8 baseline + 2 on-demand
    // Priya has regular dinner too, so pause + extra test uses a customer with no baseline instead.
    const meena = customerId(db, 'Meena didi');
    const addMeena = expectDraft(makeDraft(db, { kind: 'add_extra', customer_id: meena, service_date: '2026-12-16', meal: 'dinner', qty: 2 }).outcome);
    commitDraft(db, addMeena, NOW);
    expect(mealBoard(db, '2026-12-16', 'dinner').total_tiffins).toBe(12);
    const cancel = expectDraft(makeDraft(db, { kind: 'skip', customer_id: meena, service_date: '2026-12-16', meal: 'dinner' }).outcome);
    expect(cancel.readback_hi).toContain('ऑन-डिमांड');
    const result = commitDraft(db, cancel, NOW);
    expect(result.ledger.qty).toBe(2);
    expect(mealBoard(db, '2026-12-16', 'dinner').total_tiffins).toBe(10);
  });

  it('does not allow skipping something already off or with no order', () => {
    const verma = customerId(db, 'Verma aunty');
    const again = prepareDraft(db, { kind: 'skip', customer_id: verma, service_date: TODAY, meal: 'lunch' }, TODAY, 'd1');
    expect(again.kind).toBe('info');
    if (again.kind === 'info') expect(again.reply_hi).toContain('पहले से बंद');

    const meena = customerId(db, 'Meena didi');
    const noOrder = prepareDraft(db, { kind: 'skip', customer_id: meena, service_date: TODAY, meal: 'dinner' }, TODAY, 'd2');
    expect(noOrder.kind).toBe('info');
    if (noOrder.kind === 'info') expect(noOrder.reply_hi).toContain('कोई ऑर्डर नहीं');
  });

  it('unskipping restores the regular count', () => {
    const verma = customerId(db, 'Verma aunty');
    const draft = expectDraft(makeDraft(db, { kind: 'unskip', customer_id: verma, service_date: TODAY, meal: 'lunch' }).outcome);
    expect(draft.readback_hi).toContain('वापस चालू');
    const result = commitDraft(db, draft, NOW);
    expect(result.ledger.qty).toBe(1);
    expect(mealBoard(db, TODAY, 'lunch')).toMatchObject({ total_tiffins: 10, regular_tiffins: 8 });
    expect(getOverride(db, verma, TODAY, 'lunch')).toBeNull();

    const again = prepareDraft(db, { kind: 'unskip', customer_id: verma, service_date: TODAY, meal: 'lunch' }, TODAY, 'x');
    expect(again.kind).toBe('info');
  });

  it('adds extras on top of regular tiffin and computes the charge', () => {
    const sharma = customerId(db, 'Sharma ji'); // rate 90
    const draft = expectDraft(makeDraft(db, { kind: 'add_extra', customer_id: sharma, service_date: '2026-12-16', meal: 'dinner', qty: 2 }).outcome);
    expect(draft.readback_hi).toContain('2 एक्स्ट्रा');
    expect(draft.readback_hi).toContain('180 रुपये');
    const result = commitDraft(db, draft, NOW);
    expect(result.ledger).toMatchObject({ kind: 'extra', qty: 2, amount: 180 });
    const board = mealBoard(db, '2026-12-16', 'dinner');
    expect(board).toMatchObject({ total_tiffins: 10, regular_tiffins: 8, extra_tiffins: 2 });
    // Future extra is not charged until the date arrives.
    expect(computeBalance(db, getCustomer(db, sharma)!, TODAY).balance).toBe(2110);
    // On the service date the extra is included in the bill.
    expect(computeBalance(db, getCustomer(db, sharma)!, '2026-12-16').charges).toBe(31 * 90 + 2 * 90);
  });

  it('adds a second batch of extras and blocks extras on a skipped meal', () => {
    const gupta = customerId(db, 'Gupta ji');
    const today = mealBoard(db, TODAY, 'lunch');
    expect(today.extra_tiffins).toBe(2);
    const draft = expectDraft(makeDraft(db, { kind: 'add_extra', customer_id: gupta, service_date: TODAY, meal: 'lunch', qty: 1 }).outcome);
    expect(draft.readback_hi).toContain('पहले से 2 एक्स्ट्रा');
    const result = commitDraft(db, draft, NOW);
    expect(result.ledger.qty).toBe(1);
    expect(result.ledger.amount).toBe(80);
    expect(mealBoard(db, TODAY, 'lunch').extra_tiffins).toBe(3);

    const verma = customerId(db, 'Verma aunty'); // lunch skipped
    const blocked = prepareDraft(db, { kind: 'add_extra', customer_id: verma, service_date: TODAY, meal: 'lunch', qty: 1 }, TODAY, 'x');
    expect(blocked.kind).toBe('info');
    if (blocked.kind === 'info') expect(blocked.reply_hi).toContain('बंद है');
  });

  it('removes a specific number of extras and then all remaining', () => {
    const gupta = customerId(db, 'Gupta ji');
    const one = expectDraft(makeDraft(db, { kind: 'remove_extra', customer_id: gupta, service_date: TODAY, meal: 'lunch', qty: 1, remove_all: false }).outcome);
    expect(one.readback_hi).toContain('1 एक्स्ट्रा');
    expect(one.readback_hi).toContain('कुल 3 टिफिन');
    const result = commitDraft(db, one, NOW);
    expect(result.ledger).toMatchObject({ kind: 'extra_removed', qty: 1, amount: -80 });
    expect(getOverride(db, gupta, TODAY, 'lunch')?.extra_qty).toBe(1);
    expect(mealBoard(db, TODAY, 'lunch').total_tiffins).toBe(8);

    const rest = expectDraft(makeDraft(db, { kind: 'remove_extra', customer_id: gupta, service_date: TODAY, meal: 'lunch', remove_all: true }).outcome);
    commitDraft(db, rest, NOW);
    expect(getOverride(db, gupta, TODAY, 'lunch')).toBeNull();
    expect(mealBoard(db, TODAY, 'lunch').total_tiffins).toBe(7);

    const none = prepareDraft(db, { kind: 'remove_extra', customer_id: gupta, service_date: TODAY, meal: 'lunch', remove_all: true }, TODAY, 'none');
    expect(none.kind).toBe('info');
    if (none.kind === 'info') expect(none.reply_hi).toContain('कोई एक्स्ट्रा');
  });

  it('validates past dates, quantity limits and invalid amounts', () => {
    const gupta = customerId(db, 'Gupta ji');
    const past = prepareDraft(db, { kind: 'skip', customer_id: gupta, service_date: '2026-12-14', meal: 'lunch' }, TODAY, 'past');
    expect(past.kind).toBe('info');
    if (past.kind === 'info') expect(past.reply_hi).toContain('बीती तारीख');

    const tooMany = prepareDraft(db, { kind: 'add_extra', customer_id: gupta, service_date: TODAY, meal: 'lunch', qty: 25 }, TODAY, 'many');
    expect(tooMany.kind).toBe('info');

    const badPay = prepareDraft(db, { kind: 'payment', customer_id: gupta, amount: 0 }, TODAY, 'bad');
    expect(badPay.kind).toBe('info');
  });
});

describe('payments and reversals', () => {
  let db: Db;
  beforeEach(() => {
    db = createDb(':memory:');
    seedDemo(db, NOW);
  });

  it('records a payment and reduces the balance', () => {
    const sharma = customerId(db, 'Sharma ji');
    const draft = expectDraft(makeDraft(db, { kind: 'payment', customer_id: sharma, amount: 500 }).outcome);
    expect(draft.readback_hi).toContain('2,110');
    expect(draft.readback_hi).toContain('1,610');
    const result = commitDraft(db, draft, NOW);
    expect(result.ledger).toMatchObject({ kind: 'payment', amount: 500 });
    expect(result.reply_hi).toContain('1,610');
    expect(computeBalance(db, getCustomer(db, sharma)!, TODAY).balance).toBe(1610);
    const dash = dashboardData(db, NOW, 'local');
    expect(dash.paid_today).toBe(500);
    expect(dash.total_outstanding).toBe(18645);
  });

  it('handles paying more than the balance as advance', () => {
    const sharma = customerId(db, 'Sharma ji');
    const draft = expectDraft(makeDraft(db, { kind: 'payment', customer_id: sharma, amount: 5000 }).outcome);
    expect(draft.readback_hi).toContain('2,890');
    expect(draft.readback_hi).toContain('एडवांस');
    const result = commitDraft(db, draft, NOW);
    expect(result.reply_hi).toContain('एडवांस');
    expect(computeBalance(db, getCustomer(db, sharma)!, TODAY).balance).toBe(-2890);
    const dash = dashboardData(db, NOW, 'local');
    expect(dash.total_advance).toBe(2890);
    expect(dash.total_outstanding).toBe(19145 - 2110);
  });

  it('reverses the latest unreversed payment and marks it reversed', () => {
    const sharma = customerId(db, 'Sharma ji');
    const draft = expectDraft(makeDraft(db, { kind: 'reverse_payment', customer_id: sharma }).outcome);
    expect(draft.readback_hi).toContain('500');
    expect(draft.readback_hi).toContain('रिवर्स');
    const result = commitDraft(db, draft, NOW);
    expect(result.ledger).toMatchObject({ kind: 'payment_reversal', amount: -500 });
    expect(result.result.kind).toBe('receipt');
    expect(computeBalance(db, getCustomer(db, sharma)!, TODAY).balance).toBe(2610);

    const again = prepareDraft(db, { kind: 'reverse_payment', customer_id: sharma }, TODAY, 'again');
    expect(again.kind).toBe('info');
    if (again.kind === 'info') expect(again.reply_hi).toContain('कोई पेमेंट नहीं मिला');

    // A fresh payment becomes the new latest and can be reversed too.
    const pay = expectDraft(makeDraft(db, { kind: 'payment', customer_id: sharma, amount: 700 }).outcome);
    commitDraft(db, pay, NOW);
    expect(computeBalance(db, getCustomer(db, sharma)!, TODAY).balance).toBe(1910);
    const rev2 = expectDraft(makeDraft(db, { kind: 'reverse_payment', customer_id: sharma }).outcome);
    expect(rev2.readback_hi).toContain('700');
  });

  it('refuses to reverse a payment twice due to a stale draft', () => {
    const sharma = customerId(db, 'Sharma ji');
    const d1 = expectDraft(makeDraft(db, { kind: 'reverse_payment', customer_id: sharma }).outcome);
    const d2 = expectDraft(makeDraft(db, { kind: 'reverse_payment', customer_id: sharma }).outcome);
    commitDraft(db, d1, NOW);
    expect(() => commitDraft(db, d2, NOW)).toThrow(DomainError);
  });
});

describe('adding customers', () => {
  let db: Db;
  beforeEach(() => {
    db = createDb(':memory:');
    seedDemo(db, NOW);
  });

  it('adds a customer with Hindi alias and zero opening balance', () => {
    const res = addCustomer(
      db,
      { name: 'Sunita aunty', name_hi: 'सुनीता आंटी', rate: 70, regular_lunch_qty: 1, regular_dinner_qty: 0 },
      NOW,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.customer).toMatchObject({ name: 'Sunita aunty', name_hi: 'सुनीता आंटी', rate: 70, regular_since: TODAY });
    expect(res.customer.aliases).toContain('सुनीता आंटी');
    expect(res.customer.aliases).toContain('सुनीता');
    // Starting today means today's regular lunch is already on her account.
    expect(computeBalance(db, res.customer, TODAY).balance).toBe(70);
    expect(mealBoard(db, TODAY, 'lunch').total_tiffins).toBe(10);
    expect(mealBoard(db, '2026-12-16', 'lunch').total_tiffins).toBe(10);

    // A customer starting tomorrow is not counted or charged today.
    const later = addCustomer(
      db,
      { name: 'Rakesh', rate: 75, regular_lunch_qty: 2, regular_dinner_qty: 0, regular_since: '2026-12-16' },
      NOW,
    );
    expect(later.ok).toBe(true);
    if (!later.ok) return;
    expect(computeBalance(db, later.customer, TODAY).balance).toBe(0);
    expect(mealBoard(db, TODAY, 'lunch').total_tiffins).toBe(10);
    expect(mealBoard(db, '2026-12-16', 'lunch').total_tiffins).toBe(12);
  });

  it('accepts a customer entered only in Hindi and keeps the Hindi name primary', () => {
    const res = addCustomer(db, { name: '', name_hi: 'सविता भाभी', rate: 80, regular_lunch_qty: 1, regular_dinner_qty: 0 }, NOW);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.customer.name).toBe('सविता भाभी');
    expect(res.customer.name_hi).toBe('सविता भाभी');
    expect(res.customer.aliases).toContain('सविता भाभी');
    expect(res.customer.aliases).toContain('सविता');

    // A customer with both names keeps the Hindi name in name_hi and the Roman spelling in name.
    const both = addCustomer(db, { name: 'Sunita aunty', name_hi: 'सुनीता आंटी', rate: 80, regular_lunch_qty: 0, regular_dinner_qty: 0 }, NOW);
    expect(both.ok).toBe(true);
    if (!both.ok) return;
    expect(both.customer.name).toBe('Sunita aunty');
    expect(both.customer.name_hi).toBe('सुनीता आंटी');
  });

  it('rejects duplicates and invalid input', () => {
    expect(addCustomer(db, { name: 'Gupta ji', rate: 80, regular_lunch_qty: 1 }, NOW).ok).toBe(false);
    expect(addCustomer(db, { name: 'A', rate: 80 }, NOW).ok).toBe(false);
    expect(addCustomer(db, { name: 'New person', rate: 0 }, NOW).ok).toBe(false);
    expect(addCustomer(db, { name: 'New person', rate: 80, regular_lunch_qty: 99 }, NOW).ok).toBe(false);
    expect(addCustomer(db, { name: 'New person', rate: 80, regular_lunch_qty: 1 }, NOW).ok).toBe(true);
  });
});
