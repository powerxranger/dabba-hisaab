import { describe, expect, it } from 'vitest';
import { createDb, listCustomers, seedDemo } from './db';
import { buildSystemPrompt, mapLlmJson } from './nlu/llm';

const NOW = new Date('2026-12-15T13:00:00+05:30');
const db = createDb(':memory:');
seedDemo(db, NOW);
const customers = listCustomers(db);

describe('LLM JSON mapping (no network)', () => {
  it('maps a well-formed skip result to a canonical customer and slots', () => {
    const p = mapLlmJson(
      {
        intent: 'skip',
        customer_name: 'Gupta ji',
        date_expr: 'tomorrow',
        meal: 'lunch',
        qty: null,
        amount: null,
        remove_all: null,
        confidence: 0.95,
      },
      { customers },
    );
    expect(p).toMatchObject({
      intent: 'skip',
      customer_name: 'Gupta ji',
      date_expr: 'tomorrow',
      meal: 'lunch',
      engine: 'llm',
      confidence: 0.95,
    });
    expect(p?.customer_id).toBe(customers.find((c) => c.name === 'Gupta ji')?.id);
  });

  it('matches a Hindi customer name and maps weekday names', () => {
    const p = mapLlmJson(
      {
        intent: 'add_extra',
        customer_name: 'राजेश भाईया',
        date_expr: 'sunday',
        meal: 'dinner',
        qty: 3,
        amount: null,
        remove_all: null,
        confidence: 0.88,
      },
      { customers },
    );
    expect(p?.customer_name).toBe('Rajesh bhaiya');
    expect(p?.date_expr).toBe('weekday');
    expect(p?.weekday).toBe(0);
    expect(p?.qty).toBe(3);
  });

  it('keeps valid ISO dates and drops malformed ones', () => {
    const good = mapLlmJson({ intent: 'skip', customer_name: 'Sharma ji', date_expr: '2026-12-20', confidence: 0.9 }, { customers });
    expect(good?.date_expr).toBe('2026-12-20');
    const bad = mapLlmJson({ intent: 'skip', customer_name: 'Sharma ji', date_expr: '2026-02-31', confidence: 0.9 }, { customers });
    expect(bad?.date_expr).toBeNull();
  });

  it('never invents customers, quantities or intents', () => {
    const unknownCustomer = mapLlmJson({ intent: 'payment', customer_name: 'Ronaldo', amount: 500, confidence: 0.9 }, { customers });
    expect(unknownCustomer?.customer_id).toBeNull();
    expect(unknownCustomer?.customer_name).toBeNull();
    expect(unknownCustomer?.amount).toBe(500);

    const invalid = mapLlmJson({ intent: 'delete_everything', confidence: 0.9 }, { customers });
    expect(invalid).toBeNull();

    const fractional = mapLlmJson({ intent: 'add_extra', customer_name: 'Gupta ji', qty: 2.5, amount: '500', confidence: 0.9 }, { customers });
    expect(fractional?.qty).toBeNull();
    expect(fractional?.amount).toBeNull();
    expect(fractional?.date_expr).toBeNull();
  });

  it('passes remove_all through and keeps unknown as unknown', () => {
    const p = mapLlmJson({ intent: 'remove_extra', customer_name: 'Gupta ji', remove_all: true, confidence: 0.8 }, { customers });
    expect(p?.remove_all).toBe(true);
    expect(p?.intent).toBe('remove_extra');
    const u = mapLlmJson({ intent: 'unknown', confidence: 0.2 }, { customers });
    expect(u?.intent).toBe('unknown');
  });

  it('system prompt includes today, customers and freshness instructions', () => {
    const prompt = buildSystemPrompt({ customers, today: '2026-12-15', now: NOW });
    expect(prompt).toContain('Tuesday, 2026-12-15');
    expect(prompt).toContain('Gupta ji');
    expect(prompt).toContain('Sharma ji');
    expect(prompt).toContain('do not commit');
    expect(prompt).toContain('date_expr');
  });
});
