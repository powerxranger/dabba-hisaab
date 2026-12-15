import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { CustomerRecord, Meal } from '../shared/types.js';
import { addDays, dateShort, formatRupeesSpeech, istIso, istToday, MEAL_LABEL_HI } from './time.js';

export interface Stmt {
  run(...params: SQLInputValue[]): { changes: number; lastInsertRowid: number };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get(...params: SQLInputValue[]): any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  all(...params: SQLInputValue[]): any[];
}

/** Small synchronous DB interface over Node's built-in SQLite (no native addon). */
export interface Db {
  prepare(sql: string): Stmt;
  exec(sql: string): void;
  close(): void;
}

/** Run fn inside a transaction; rolls back on any thrown error and rethrows. */
export function withTransaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure; surface the original error
    }
    throw err;
  }
}

export interface CustomerRow {
  id: number;
  name: string;
  name_hi: string;
  aliases: string;
  rate: number;
  regular_lunch_qty: number;
  regular_dinner_qty: number;
  regular_since: string;
  created_at: string;
}

export interface OverrideRow {
  customer_id: number;
  service_date: string;
  meal: Meal;
  skipped: number;
  extra_qty: number;
  updated_at: string;
}

export interface PaymentRow {
  id: number;
  customer_id: number;
  amount: number;
  kind: 'payment' | 'reversal';
  reverses_id: number | null;
  note: string | null;
  created_at: string;
  reversed_at: string | null;
}

export interface LedgerRow {
  id: number;
  reference: string;
  draft_id: string | null;
  kind: string;
  customer_id: number | null;
  service_date: string | null;
  meal: string | null;
  qty: number | null;
  amount: number | null;
  description_hi: string;
  description_en: string;
  created_at: string;
}

export function referenceForId(id: number): string {
  return `DH-${1000 + id}`;
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_hi TEXT NOT NULL DEFAULT '',
  aliases TEXT NOT NULL DEFAULT '[]',
  rate INTEGER NOT NULL,
  regular_lunch_qty INTEGER NOT NULL DEFAULT 0,
  regular_dinner_qty INTEGER NOT NULL DEFAULT 0,
  regular_since TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS overrides (
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  service_date TEXT NOT NULL,
  meal TEXT NOT NULL CHECK (meal IN ('lunch','dinner')),
  skipped INTEGER NOT NULL DEFAULT 0,
  extra_qty INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (customer_id, service_date, meal)
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('payment','reversal')),
  reverses_id INTEGER,
  note TEXT,
  created_at TEXT NOT NULL,
  reversed_at TEXT
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL DEFAULT '',
  draft_id TEXT UNIQUE,
  kind TEXT NOT NULL,
  customer_id INTEGER,
  service_date TEXT,
  meal TEXT,
  qty INTEGER,
  amount INTEGER,
  description_hi TEXT NOT NULL,
  description_en TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_overrides_date ON overrides(service_date);
CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_ledger_created ON ledger(created_at);
`;

export function createDb(filePath: string): Db {
  if (filePath !== ':memory:') {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }
  const raw = new DatabaseSync(filePath);
  raw.exec('PRAGMA journal_mode = WAL');
  raw.exec('PRAGMA foreign_keys = ON');
  raw.exec(SCHEMA_SQL);
  return {
    prepare(sql: string): Stmt {
      const stmt = raw.prepare(sql);
      return {
        run(...params: SQLInputValue[]) {
          const result = stmt.run(...params);
          return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
        },
        get(...params: SQLInputValue[]) {
          return stmt.get(...params);
        },
        all(...params: SQLInputValue[]) {
          return stmt.all(...params);
        },
      };
    },
    exec(sql: string) {
      raw.exec(sql);
    },
    close() {
      raw.close();
    },
  };
}

export function parseAliases(raw: string): string[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function rowToCustomer(row: CustomerRow): CustomerRecord {
  return {
    id: row.id,
    name: row.name,
    name_hi: row.name_hi,
    aliases: parseAliases(row.aliases),
    rate: row.rate,
    regular_lunch_qty: row.regular_lunch_qty,
    regular_dinner_qty: row.regular_dinner_qty,
    regular_since: row.regular_since,
  };
}

export function listCustomers(db: Db): CustomerRecord[] {
  const rows = db.prepare('SELECT * FROM customers ORDER BY id').all() as CustomerRow[];
  return rows.map(rowToCustomer);
}

export function getCustomer(db: Db, id: number): CustomerRecord | null {
  const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as CustomerRow | undefined;
  return row ? rowToCustomer(row) : null;
}

export function getOverride(db: Db, customerId: number, date: string, meal: Meal): OverrideRow | null {
  const row = db
    .prepare('SELECT * FROM overrides WHERE customer_id = ? AND service_date = ? AND meal = ?')
    .get(customerId, date, meal) as OverrideRow | undefined;
  return row ?? null;
}

export function getLedgerByDraftId(db: Db, draftId: string): LedgerRow | null {
  const row = db.prepare('SELECT * FROM ledger WHERE draft_id = ?').get(draftId) as LedgerRow | undefined;
  return row ?? null;
}

export function nextReference(db: Db): string {
  const row = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'ledger'").get() as
    | { seq: number }
    | undefined;
  const nextId = (row?.seq ?? 0) + 1;
  return referenceForId(nextId);
}

interface SeedCustomer {
  name: string;
  name_hi: string;
  rate: number;
  lunch: number;
  dinner: number;
  aliases: string[];
}

const SEED_CUSTOMERS: SeedCustomer[] = [
  {
    name: 'Gupta ji',
    name_hi: 'गुप्ता जी',
    rate: 80,
    lunch: 2,
    dinner: 1,
    aliases: ['gupta', 'gupta ji', 'guptaji', 'गुप्ता', 'गुप्ता जी', 'गुप्ताजी'],
  },
  {
    name: 'Sharma ji',
    name_hi: 'शर्मा जी',
    rate: 90,
    lunch: 1,
    dinner: 1,
    aliases: ['sharma', 'sharma ji', 'sharmaji', 'शर्मा', 'शर्मा जी', 'शर्माजी'],
  },
  {
    name: 'Verma aunty',
    name_hi: 'वर्मा आंटी',
    rate: 80,
    lunch: 1,
    dinner: 1,
    aliases: ['verma', 'verma aunty', 'verma ji', 'varma', 'वर्मा', 'वर्मा आंटी', 'वर्मा जी', 'वर्मा आंटी'],
  },
  {
    name: 'Rajesh bhaiya',
    name_hi: 'राजेश भाईया',
    rate: 90,
    lunch: 2,
    dinner: 2,
    aliases: ['rajesh', 'rajesh bhaiya', 'rajesh bhai', 'rajesh bhaiyya', 'राजेश', 'राजेश भाईया', 'राजेश भैया', 'राजेश भाई'],
  },
  {
    name: 'Meena didi',
    name_hi: 'मीना दीदी',
    rate: 80,
    lunch: 1,
    dinner: 0,
    aliases: ['meena', 'meena didi', 'mina', 'मीना', 'मीना दीदी', 'मीना जी'],
  },
  {
    name: 'Anil bhai',
    name_hi: 'अनिल भाई',
    rate: 80,
    lunch: 0,
    dinner: 1,
    aliases: ['anil', 'anil bhai', 'anil bhaiya', 'अनिल', 'अनिल भाई', 'अनिल भैया', 'अनिल भाईया'],
  },
  {
    name: 'Iyer aunty',
    name_hi: 'अय्यर आंटी',
    rate: 85,
    lunch: 1,
    dinner: 1,
    aliases: ['iyer', 'iyer aunty', 'ayer', 'ayer aunty', 'अय्यर', 'अय्यर आंटी', 'आयर आंटी', 'अयर आंटी'],
  },
  {
    name: 'Priya',
    name_hi: 'प्रिया',
    rate: 80,
    lunch: 1,
    dinner: 1,
    aliases: ['priya', 'priya ji', 'प्रिया', 'प्रिया जी'],
  },
];

function insertLedgerSeed(
  db: Db,
  row: {
    kind: string;
    customer_id: number;
    service_date?: string | null;
    meal?: string | null;
    qty?: number | null;
    amount?: number | null;
    description_hi: string;
    description_en: string;
    created_at: string;
  },
): void {
  const info = db
    .prepare(
      `INSERT INTO ledger (kind, customer_id, service_date, meal, qty, amount, description_hi, description_en, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.kind,
      row.customer_id,
      row.service_date ?? null,
      row.meal ?? null,
      row.qty ?? null,
      row.amount ?? null,
      row.description_hi,
      row.description_en,
      row.created_at,
    );
  const id = Number(info.lastInsertRowid);
  db.prepare('UPDATE ledger SET reference = ? WHERE id = ?').run(referenceForId(id), id);
}

export function seedDemo(db: Db, now: Date = new Date()): void {
  const today = istToday(now);
  const firstOfMonth = `${today.slice(0, 8)}01`;
  const nowIso = now.toISOString();

  withTransaction(db, () => {
    // 1. Customers
    const insertCustomer = db.prepare(
      `INSERT INTO customers (name, name_hi, aliases, rate, regular_lunch_qty, regular_dinner_qty, regular_since, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const ids: Record<string, number> = {};
    for (const c of SEED_CUSTOMERS) {
      const info = insertCustomer.run(
        c.name,
        c.name_hi,
        JSON.stringify(c.aliases),
        c.rate,
        c.lunch,
        c.dinner,
        firstOfMonth,
        nowIso,
      );
      ids[c.name] = Number(info.lastInsertRowid);
    }

    // 2. Older payments (with matching ledger entries)
    const payments: Array<{ name: string; amount: number; date: string; hour: number; minute: number }> = [
      { name: 'Gupta ji', amount: 1000, date: addDays(today, -4), hour: 19, minute: 10 },
      { name: 'Sharma ji', amount: 500, date: addDays(today, -2), hour: 20, minute: 15 },
      { name: 'Rajesh bhaiya', amount: 800, date: addDays(today, -1), hour: 12, minute: 30 },
    ];
    const insertPayment = db.prepare(
      `INSERT INTO payments (customer_id, amount, kind, reverses_id, note, created_at)
       VALUES (?, ?, 'payment', NULL, ?, ?)`,
    );
    for (const p of payments) {
      const created = istIso(p.date, p.hour, p.minute);
      const cid = ids[p.name];
      insertPayment.run(cid, p.amount, 'seed', created);
      const customer = SEED_CUSTOMERS.find((c) => c.name === p.name)!;
      insertLedgerSeed(db, {
        kind: 'payment',
        customer_id: cid,
        amount: p.amount,
        description_hi: `${customer.name_hi} से ${formatRupeesSpeech(p.amount, 'hi')} का पेमेंट`,
        description_en: `${customer.name} paid ${formatRupeesSpeech(p.amount, 'en')}`,
        created_at: created,
      });
    }

    // 3. Today's seed changes, inserted oldest first
    const upsertOverride = db.prepare(
      `INSERT INTO overrides (customer_id, service_date, meal, skipped, extra_qty, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(customer_id, service_date, meal) DO UPDATE SET
         skipped = excluded.skipped, extra_qty = excluded.extra_qty, updated_at = excluded.updated_at`,
    );
    const seedChange = (opts: {
      name: string;
      meal: Meal;
      skipped: 0 | 1;
      extra: number;
      minutesAgo: number;
      ledgerQty: number;
      amount: number | null;
    }) => {
      const c = SEED_CUSTOMERS.find((x) => x.name === opts.name)!;
      const cid = ids[opts.name];
      const created = new Date(now.getTime() - opts.minutesAgo * 60_000).toISOString();
      upsertOverride.run(cid, today, opts.meal, opts.skipped, opts.extra, created);
      const mealHi = MEAL_LABEL_HI[opts.meal];
      const mealEn = opts.meal;
      const dateHi = dateShort(today, 'hi');
      const dateEn = dateShort(today, 'en');
      if (opts.skipped) {
        insertLedgerSeed(db, {
          kind: 'skip',
          customer_id: cid,
          service_date: today,
          meal: opts.meal,
          qty: opts.ledgerQty,
          amount: null,
          description_hi: `${c.name_hi} — ${dateHi} ${mealHi} बंद (${opts.ledgerQty} टिफिन कम)`,
          description_en: `${c.name} — ${dateEn} ${mealEn} off (${opts.ledgerQty} tiffin less)`,
          created_at: created,
        });
      } else {
        insertLedgerSeed(db, {
          kind: 'extra',
          customer_id: cid,
          service_date: today,
          meal: opts.meal,
          qty: opts.extra,
          amount: opts.amount,
          description_hi: `${c.name_hi} — ${dateHi} ${mealHi} में ${opts.extra} एक्स्ट्रा`,
          description_en: `${c.name} — ${opts.extra} extra for ${dateEn} ${mealEn}`,
          created_at: created,
        });
      }
    };

    seedChange({ name: 'Verma aunty', meal: 'lunch', skipped: 1, extra: 0, minutesAgo: 48, ledgerQty: 1, amount: null });
    seedChange({ name: 'Iyer aunty', meal: 'lunch', skipped: 1, extra: 0, minutesAgo: 36, ledgerQty: 1, amount: null });
    seedChange({ name: 'Rajesh bhaiya', meal: 'dinner', skipped: 0, extra: 1, minutesAgo: 27, ledgerQty: 1, amount: 90 });
    seedChange({ name: 'Gupta ji', meal: 'lunch', skipped: 0, extra: 2, minutesAgo: 18, ledgerQty: 2, amount: 160 });
    seedChange({ name: 'Sharma ji', meal: 'dinner', skipped: 1, extra: 0, minutesAgo: 8, ledgerQty: 1, amount: null });
  });
}

export function resetDemo(db: Db, now: Date = new Date()): void {
  withTransaction(db, () => {
    db.exec('DELETE FROM sessions; DELETE FROM ledger; DELETE FROM payments; DELETE FROM overrides; DELETE FROM customers;');
    // sqlite_sequence exists because the schema uses AUTOINCREMENT. If a fresh
    // database somehow lacks it, resetting IDs is not essential.
    try {
      db.exec("DELETE FROM sqlite_sequence WHERE name IN ('customers','payments','ledger');");
    } catch {
      // ignore
    }
  });
  seedDemo(db, now);
}

export function ensureSeeded(db: Db, now: Date = new Date()): void {
  const row = db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number };
  if (row.n === 0) seedDemo(db, now);
}

