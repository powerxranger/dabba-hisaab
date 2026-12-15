import { describe, expect, it } from 'vitest';
import { handleTurn } from './conversation';
import { SCHEMA_SQL, seedDemo, type Db } from './db';
import { commitDraft, prepareDraft } from './domain';
import { openSqlJsDb } from './sqljs-db';

const NOW = new Date('2026-12-15T13:00:00+05:30');

describe('sql.js adapter (used by the Vercel Blob deployment)', () => {
  it('seeds, commits, exports and reloads the same ledger', async () => {
    const first = await openSqlJsDb();
    first.db.exec(SCHEMA_SQL);
    seedDemo(first.db, NOW);
    const count = (db: Db, sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(count(first.db, 'SELECT COUNT(*) AS n FROM customers')).toBe(8);
    expect(count(first.db, 'SELECT COUNT(*) AS n FROM ledger')).toBe(8);

    const gupta = first.db.prepare("SELECT id FROM customers WHERE name = 'Gupta ji'").get() as { id: number };
    const outcome = prepareDraft(
      first.db,
      { kind: 'payment', customer_id: gupta.id, amount: 500 },
      '2026-12-15',
      'sqljs-draft-1',
    );
    expect(outcome.kind).toBe('draft');
    if (outcome.kind !== 'draft') return;
    const committed = commitDraft(first.db, outcome.draft, NOW);
    expect(committed.ledger.reference).toMatch(/^DH-\d+$/);
    expect(count(first.db, "SELECT COUNT(*) AS n FROM ledger WHERE kind = 'payment'")).toBe(4);

    const bytes = first.exportBytes();
    expect(bytes.length).toBeGreaterThan(10_000);

    // Reopen from the exported snapshot; everything must still be there.
    const second = await openSqlJsDb(bytes);
    expect(count(second.db, 'SELECT COUNT(*) AS n FROM customers')).toBe(8);
    expect(count(second.db, 'SELECT COUNT(*) AS n FROM ledger')).toBe(9);
    const sharma = second.db.prepare("SELECT id FROM customers WHERE name = 'Sharma ji'").get() as { id: number };

    // A full conversation turn against the reloaded DB works with ad-hoc SQL and sessions.
    const ask = await handleTurn(second.db, { sessionId: 'sqljs-session', text: 'Sharma ji ne 500 diye', lang: 'hi' }, { now: NOW });
    expect(ask.stage).toBe('confirming');
    const yes = await handleTurn(second.db, { sessionId: 'sqljs-session', text: 'haan', lang: 'hi' }, { now: NOW });
    expect(yes.committed).toBe(true);
    expect(yes.result?.kind).toBe('receipt');
    const paid = second.db.prepare("SELECT amount FROM payments WHERE customer_id = ? AND kind = 'payment'").all(sharma.id) as Array<{ amount: number }>;
    expect(paid.map((p) => p.amount)).toContain(500);
    expect(count(second.db, 'SELECT COUNT(*) AS n FROM ledger')).toBe(10);
    expect(count(second.db, "SELECT COUNT(*) AS n FROM sessions WHERE state LIKE '%\"stage\":\"idle\"%'")).toBe(1);
  });

  it('supports reset and transaction rollback', async () => {
    const handle = await openSqlJsDb();
    handle.db.exec(SCHEMA_SQL);
    seedDemo(handle.db, NOW);
    handle.db.prepare("INSERT INTO customers (name, name_hi, aliases, rate, regular_lunch_qty, regular_dinner_qty, regular_since, created_at) VALUES ('X', '', '[]', 50, 0, 0, '2026-12-15', 'x')").run();
    const before = (handle.db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n;
    expect(before).toBe(9);
    expect(() => handle.db.exec('BEGIN IMMEDIATE; DELETE FROM customers; SELECT * FROM no_such_table; COMMIT;')).toThrow();
    // A failed multi-statement exec can leave a transaction open in SQLite; roll it back.
    try {
      handle.db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    expect((handle.db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n).toBe(before);
  });
});
