import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleVercelApi } from '../server/vercel.js';

export const config = { maxDuration: 30 };

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleVercelApi(req, res, '/api/customers');
}
