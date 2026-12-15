import 'dotenv/config';
import path from 'node:path';
import { createApp } from './app.js';
import { createDb, ensureSeeded } from './db.js';

const port = Number(process.env.PORT) || 8787;
const dbPath = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : path.resolve(process.cwd(), 'data', 'dabba.sqlite');

const db = createDb(dbPath);
ensureSeeded(db, new Date());

const app = createApp(db);
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`[dabba-hisaab] listening on http://localhost:${port}`);
  console.log(`[dabba-hisaab] db: ${dbPath}`);
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
