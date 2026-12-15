import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app.js';
import { loadVercelStore } from './vercel-store.js';

type VercelReq = IncomingMessage & { body?: unknown; _body?: boolean };

/**
 * Vercel pre-parses JSON bodies for some runtimes and leaves the raw stream for
 * others. Normalise both cases ourselves, then tell Express's json middleware
 * the body is already handled.
 */
async function ensureParsedBody(req: VercelReq): Promise<void> {
  if (req.method === 'GET' || req.method === 'HEAD') {
    req._body = true;
    return;
  }
  if (req.body === undefined) {
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
        size += buf.length;
        if (size > 64 * 1024) break;
        chunks.push(buf);
      }
    } catch {
      // stream already consumed or aborted; treat as empty body
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (raw) {
      try {
        req.body = JSON.parse(raw);
      } catch {
        req.body = undefined;
      }
    }
  } else if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
    try {
      req.body = JSON.parse(req.body.toString());
    } catch {
      req.body = undefined;
    }
  }
  req._body = true;
}

/**
 * Entry point shared by the Vercel functions in /api. It loads the latest
 * SQLite snapshot from private Vercel Blob storage, runs the normal Express
 * app for one request, and persists a new snapshot before responding to any
 * mutating endpoint.
 */
export async function handleVercelApi(req: IncomingMessage, res: ServerResponse, apiPath: string): Promise<void> {
  try {
    const store = await loadVercelStore(new Date());
    if (store.fresh) {
      // First request ever: save the seeded snapshot immediately so the next
      // request (possibly another lambda) sees the same data.
      await store.persist();
    }
    const app = createApp(store.db, { onChange: store.persist, serveStatic: false });
    const parsed = new URL(req.url || apiPath, 'http://internal.local');
    req.url = `${apiPath}${parsed.search}`;
    await ensureParsedBody(req as VercelReq);
    app(req as unknown as Parameters<typeof app>[0], res as unknown as Parameters<typeof app>[1]);
  } catch (err) {
    console.error('[vercel-api] request failed:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'server_error' }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
