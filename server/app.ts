import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { NewCustomerInput, TurnRequest } from '../shared/types.js';
import { getLlmMode } from './nlu/llm.js';
import { addCustomer, customerView, dashboardData } from './domain.js';
import { handleTurn } from './conversation.js';
import { resetDemo, type Db } from './db.js';

export interface AppOptions {
  now?: () => Date;
  serveStatic?: boolean;
  /**
   * Called after any endpoint mutates the database and BEFORE its response is
   * sent. Serverless deployments use this to persist a snapshot; if it throws,
   * the client gets an error instead of a success response.
   */
  onChange?: () => Promise<void>;
}

function sanitizeText(input: unknown, maxLen = 1500): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function toInt(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim() !== '' && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  return fallback;
}

export function createApp(db: Db, options: AppOptions = {}): express.Express {
  const app = express();
  const nowFn = options.now ?? (() => new Date());
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  // Lightweight in-memory rate limiting for the turn endpoint. Enough to keep a
  // public demo link from burning model credits; not a substitute for auth.
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const TURN_LIMIT = 80;
  const TURN_WINDOW_MS = 60_000;
  function rateLimited(ip: string): boolean {
    const now = Date.now();
    const b = buckets.get(ip);
    if (!b || b.resetAt <= now) {
      buckets.set(ip, { count: 1, resetAt: now + TURN_WINDOW_MS });
      if (buckets.size > 5000) {
        for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
      }
      return false;
    }
    b.count += 1;
    return b.count > TURN_LIMIT;
  }

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  async function persistOrFail(res: express.Response): Promise<boolean> {
    if (!options.onChange) return true;
    try {
      await options.onChange();
      return true;
    } catch (err) {
      console.error('[persist] failed to save snapshot:', err);
      res.status(500).json({ error: 'persist_failed' });
      return false;
    }
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, llm: getLlmMode(), now: nowFn().toISOString() });
  });

  app.get('/api/dashboard', (_req, res) => {
    res.json(dashboardData(db, nowFn(), getLlmMode()));
  });

  app.post('/api/turn', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (rateLimited(ip)) {
      res.status(429).json({ error: 'rate_limited' });
      return;
    }
    const body = (req.body ?? {}) as Partial<TurnRequest>;
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim().slice(0, 120) : '';
    const text = sanitizeText(body.text);
    if (!sessionId || sessionId.length < 6) {
      res.status(400).json({ error: 'invalid_session' });
      return;
    }
    if (!text) {
      res.status(400).json({ error: 'empty_text' });
      return;
    }
    try {
      const lang = body.lang === 'en' ? 'en' : 'hi';
      const response = await handleTurn(db, { sessionId, text, lang }, { now: nowFn() });
      if (!(await persistOrFail(res))) return;
      res.json(response);
    } catch (err) {
      console.error('[turn] unexpected error:', err);
      res.status(500).json({ error: 'turn_failed' });
    }
  });

  app.post('/api/customers', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const input: NewCustomerInput = {
      name: sanitizeText(body.name, 60),
      name_hi: sanitizeText(body.name_hi, 60),
      rate: toInt(body.rate, 80),
      regular_lunch_qty: toInt(body.regular_lunch_qty, 0),
      regular_dinner_qty: toInt(body.regular_dinner_qty, 0),
      regular_since: sanitizeText(body.regular_since, 10) || undefined,
    };
    const result = addCustomer(db, input, nowFn());
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    if (!(await persistOrFail(res))) return;
    const today = dashboardData(db, nowFn(), getLlmMode()).today;
    res.status(201).json({
      customer: customerView(db, result.customer, today),
      dashboard: dashboardData(db, nowFn(), getLlmMode()),
    });
  });

  app.post('/api/reset', async (_req, res) => {
    resetDemo(db, nowFn());
    if (!(await persistOrFail(res))) return;
    res.json({ ok: true, dashboard: dashboardData(db, nowFn(), getLlmMode()) });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  const shouldServeStatic = options.serveStatic ?? process.env.NODE_ENV === 'production';
  if (shouldServeStatic) {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      app.use(express.static(distDir, { index: false, maxAge: '1h' }));
      app.use((req, res, next) => {
        if (req.method !== 'GET') return next();
        res.sendFile(indexHtml);
      });
    } else {
      console.warn(`[static] dist/index.html not found at ${indexHtml}; run "npm run build" first.`);
    }
  }

  return app;
}
