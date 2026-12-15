import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import type { Db, Stmt } from './db.js';

/**
 * SQLite compiled to WebAssembly (sql.js) implementing the same synchronous
 * Db interface as the local node:sqlite adapter. Used only in the Vercel
 * function deployment, where the database bytes are loaded from/saved to
 * Vercel Blob once per request.
 */

let sqlPromise: Promise<SqlJsStatic> | null = null;

function wasmCandidates(): string[] {
  const candidates: string[] = [];
  try {
    const require = createRequire(import.meta.url);
    candidates.push(require.resolve('sql.js/dist/sql-wasm.wasm'));
  } catch {
    // bundled function: fall through to cwd-relative paths
  }
  candidates.push(path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'));
  candidates.push(path.join(process.cwd(), 'sql-wasm.wasm'));
  return candidates;
}

async function getSql(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    const wasmPath = wasmCandidates().find((p) => fs.existsSync(p));
    if (!wasmPath) {
      throw new Error(`sql-wasm.wasm not found. Tried: ${wasmCandidates().join(', ')}`);
    }
    const buf = fs.readFileSync(wasmPath);
    const wasmBinary = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    sqlPromise = initSqlJs({ wasmBinary });
  }
  return sqlPromise;
}

export interface SqlJsHandle {
  db: Db;
  exportBytes: () => Uint8Array;
}

export async function openSqlJsDb(bytes?: Uint8Array): Promise<SqlJsHandle> {
  const SQL = await getSql();
  const raw = bytes && bytes.length > 0 ? new SQL.Database(bytes) : new SQL.Database();
  raw.run('PRAGMA foreign_keys = ON');

  const db: Db = {
    prepare(sql: string): Stmt {
      return {
        run(...params) {
          // Our SQL uses only string / number / null parameters.
          raw.run(sql, params as unknown as Parameters<typeof raw.run>[1]);
          const changes = raw.getRowsModified();
          const result = raw.exec('SELECT last_insert_rowid() AS id');
          const id = Number(result[0]?.values?.[0]?.[0] ?? 0);
          return { changes, lastInsertRowid: id };
        },
        get(...params) {
          const stmt = raw.prepare(sql);
          try {
            if (params.length > 0) stmt.bind(params as unknown as Parameters<typeof stmt.bind>[0]);
            if (!stmt.step()) return undefined;
            return stmt.getAsObject();
          } finally {
            stmt.free();
          }
        },
        all(...params) {
          const stmt = raw.prepare(sql);
          try {
            if (params.length > 0) stmt.bind(params as unknown as Parameters<typeof stmt.bind>[0]);
            const rows: Array<Record<string, unknown>> = [];
            while (stmt.step()) rows.push(stmt.getAsObject());
            return rows;
          } finally {
            stmt.free();
          }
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

  return { db, exportBytes: () => raw.export() };
}
