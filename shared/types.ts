export type Meal = 'lunch' | 'dinner';

export type Lang = 'hi' | 'en';

export type IntentName =
  | 'skip'
  | 'unskip'
  | 'add_extra'
  | 'remove_extra'
  | 'payment'
  | 'reverse_payment'
  | 'daily_summary'
  | 'customer_balance'
  | 'all_balances'
  | 'help'
  | 'greeting'
  | 'unknown';

export type DateExpr = 'today' | 'tomorrow' | 'day_after' | (string & {});

export interface ParsedIntent {
  intent: IntentName;
  customer_id?: number | null;
  customer_name?: string | null;
  date_expr?: DateExpr | null;
  weekday?: number | null;
  meal?: Meal | 'both' | null;
  qty?: number | null;
  amount?: number | null;
  remove_all?: boolean | null;
  ambiguous_customer?: boolean;
  confidence?: number;
  engine?: 'local' | 'llm';
}

export interface ResolvedIntent {
  intent: IntentName;
  customer_id: number | null;
  service_date: string | null;
  meal: Meal | 'both' | null;
  qty: number | null;
  amount: number | null;
  remove_all: boolean;
}

export interface DraftPayload {
  kind: 'skip' | 'unskip' | 'add_extra' | 'remove_extra' | 'payment' | 'reverse_payment';
  customer_id: number;
  service_date?: string;
  meal?: Meal;
  qty?: number;
  amount?: number;
  remove_all?: boolean;
  payment_id?: number;
}

export interface CardItem {
  label_hi: string;
  label_en: string;
  value: string;
  value_hi?: string;
  value_en?: string;
  tone?: 'good' | 'warn' | 'bad' | 'muted' | 'accent';
}

export interface ResultCard {
  kind: 'receipt' | 'summary' | 'balance' | 'info' | 'error' | 'help';
  title_hi: string;
  title_en: string;
  subtitle_hi?: string;
  subtitle_en?: string;
  items: CardItem[];
  reference?: string;
}

export interface Draft {
  id: string;
  payload: DraftPayload;
  readback_hi: string;
  readback_en: string;
  items: CardItem[];
  title_hi: string;
  title_en: string;
}

export interface Suggestion {
  label_hi: string;
  label_en: string;
  text_hi: string;
  text_en: string;
}

export type Stage = 'idle' | 'collecting' | 'confirming';

export interface TurnRequest {
  sessionId: string;
  text: string;
  lang?: Lang;
}

export interface TurnResponse {
  sessionId: string;
  stage: Stage;
  reply_hi: string;
  reply_en: string;
  result?: ResultCard;
  suggestions: Suggestion[];
  engine: 'local' | 'llm' | 'flow';
  committed?: boolean;
  draft_id?: string;
}

export interface CustomerView {
  id: number;
  name: string;
  name_hi: string;
  rate: number;
  regular_lunch_qty: number;
  regular_dinner_qty: number;
  regular_since: string;
  charges: number;
  paid: number;
  balance: number;
}

export interface MealChangeView {
  customer_id: number;
  name: string;
  name_hi: string;
  qty: number;
}

export interface MealBoard {
  meal: Meal;
  label_hi: string;
  label_en: string;
  total_tiffins: number;
  regular_tiffins: number;
  extra_tiffins: number;
  regular_customers: number;
  skipped: MealChangeView[];
  extras: MealChangeView[];
}

export interface LedgerView {
  id: number;
  reference: string;
  created_at: string;
  time_label: string;
  day_label_hi: string;
  day_label_en: string;
  kind: string;
  customer_name: string;
  customer_name_hi: string;
  description_hi: string;
  description_en: string;
  amount: number | null;
}

export interface DashboardData {
  today: string;
  today_label_hi: string;
  today_label_en: string;
  now_iso: string;
  meals: MealBoard[];
  total_tiffins: number;
  recent: LedgerView[];
  customers: CustomerView[];
  total_outstanding: number;
  total_advance: number;
  paid_today: number;
  llm_mode: 'local' | 'openai' | 'gemini';
}

export interface NewCustomerInput {
  name: string;
  name_hi?: string;
  rate?: number;
  regular_lunch_qty?: number;
  regular_dinner_qty?: number;
  regular_since?: string;
}

export interface CustomerRecord {
  id: number;
  name: string;
  name_hi: string;
  aliases: string[];
  rate: number;
  regular_lunch_qty: number;
  regular_dinner_qty: number;
  regular_since: string;
}
