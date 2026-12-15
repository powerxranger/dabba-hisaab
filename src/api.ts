import type { DashboardData, Lang, NewCustomerInput, TurnRequest, TurnResponse } from '../shared/types';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

async function parseError(res: Response): Promise<ApiError> {
  let code = `http_${res.status}`;
  try {
    const data = (await res.json()) as { error?: string };
    if (data && typeof data.error === 'string') code = data.error;
  } catch {
    // ignore
  }
  return new ApiError(res.status, code);
}

export async function apiTurn(sessionId: string, text: string, lang: Lang): Promise<TurnResponse> {
  const body: TurnRequest = { sessionId, text, lang };
  let res: Response;
  try {
    res = await fetch('/api/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as TurnResponse;
}

export async function apiDashboard(): Promise<DashboardData> {
  let res: Response;
  try {
    res = await fetch('/api/dashboard', { headers: { Accept: 'application/json' } });
  } catch {
    throw new ApiError(0, 'network');
  }
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as DashboardData;
}

export async function apiAddCustomer(input: NewCustomerInput): Promise<{ dashboard: DashboardData }> {
  let res: Response;
  try {
    res = await fetch('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as { dashboard: DashboardData };
}

export async function apiReset(): Promise<{ dashboard: DashboardData }> {
  let res: Response;
  try {
    res = await fetch('/api/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  } catch {
    throw new ApiError(0, 'network');
  }
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as { dashboard: DashboardData };
}
