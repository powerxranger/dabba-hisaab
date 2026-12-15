import { randomUUID } from 'node:crypto';
import { del, get, list, put } from '@vercel/blob';
import { SCHEMA_SQL, seedDemo, type Db } from './db.js';
import { openSqlJsDb } from './sqljs-db.js';

/**
 * Vercel Blob backed persistence for the serverless deployment.
 *
 * Each request loads the newest SQLite snapshot from a private Blob store,
 * executes against an in-memory sql.js database, and — if anything changed —
 * writes a new immutable snapshot. Old snapshots are deleted best-effort.
 *
 * This is intentionally a single-operator design: concurrent writes from
 * different people can overwrite each other (last snapshot wins). For a real
 * multi-user deployment, use a transactional hosted database instead.
 */

const PREFIX = 'ledger/';

export interface VercelStore {
  db: Db;
  fresh: boolean;
  persist: () => Promise<void>;
}

export async function loadVercelStore(now: Date = new Date()): Promise<VercelStore> {
  const listed = await list({ prefix: PREFIX, limit: 100 });
  const blobs = [...listed.blobs].sort((a, b) => {
    const bt = new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime();
    return bt !== 0 ? bt : b.pathname.localeCompare(a.pathname);
  });

  let bytes: Uint8Array | undefined;
  let knownPathnames: string[] = [];

  if (blobs.length > 0) {
    const latest = blobs[0];
    knownPathnames = blobs.map((b) => b.pathname);
    const result = await get(latest.pathname, { access: 'private', useCache: false });
    if (result && result.statusCode === 200 && result.stream) {
      bytes = new Uint8Array(await new Response(result.stream).arrayBuffer());
    } else {
      console.warn(`[vercel-store] latest blob ${latest.pathname} could not be read; reseeding`);
    }
  }

  let handle: Awaited<ReturnType<typeof openSqlJsDb>>;
  let fresh = false;
  if (bytes && bytes.length > 0) {
    handle = await openSqlJsDb(bytes);
  } else {
    handle = await openSqlJsDb();
    handle.db.exec(SCHEMA_SQL);
    seedDemo(handle.db, now);
    fresh = true;
  }

  const { db, exportBytes } = handle;

  const persist = async (): Promise<void> => {
    const data = exportBytes();
    const pathname = `${PREFIX}${Date.now()}-${randomUUID()}.sqlite`;
    await put(pathname, Buffer.from(data), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: 'application/x-sqlite3',
      cacheControlMaxAge: 60,
    });
    const oldOnes = knownPathnames.filter((p) => p !== pathname);
    knownPathnames = [...oldOnes, pathname];
    if (oldOnes.length > 0) {
      try {
        // Keep the store small. Failure to clean up is harmless.
        await del(oldOnes);
      } catch (err) {
        console.warn('[vercel-store] snapshot cleanup failed (kept old blobs):', err instanceof Error ? err.message : err);
      }
    }
  };

  return { db, fresh, persist };
}
