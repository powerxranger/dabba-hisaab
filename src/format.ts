export function inr(amount: number): string {
  const sign = amount < 0 ? '−' : '';
  return `${sign}₹${Math.abs(amount).toLocaleString('en-IN')}`;
}

export function initials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const first = Array.from(trimmed)[0] ?? '?';
  return first.toUpperCase();
}

/** Ledger amounts have different meanings by entry kind; display them honestly. */
export function ledgerAmountView(kind: string, amount: number | null): { text: string; tone: 'good' | 'bad' | 'muted' | 'neutral' } | null {
  if (amount === null || amount === undefined) return null;
  if (kind === 'payment') return { text: `+${inr(amount)}`, tone: 'good' };
  if (kind === 'payment_reversal') return { text: inr(amount), tone: 'bad' };
  if (kind === 'extra') return { text: inr(amount), tone: 'neutral' };
  if (kind === 'extra_removed') return { text: inr(amount), tone: 'muted' };
  return null;
}

export function ledgerKindLabel(kind: string, lang: 'hi' | 'en'): string {
  const map: Record<string, { hi: string; en: string }> = {
    payment: { hi: 'पेमेंट', en: 'Payment' },
    payment_reversal: { hi: 'रिवर्स', en: 'Reversal' },
    extra: { hi: 'एक्स्ट्रा', en: 'Extra' },
    extra_removed: { hi: 'एक्स्ट्रा हटा', en: 'Extra removed' },
    skip: { hi: 'बंद', en: 'Off' },
    unskip: { hi: 'चालू', en: 'Back on' },
  };
  return map[kind]?.[lang] ?? kind;
}
