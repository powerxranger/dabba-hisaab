import type { CustomerRecord, Meal } from '../../shared/types.js';

export function toAsciiDigits(s: string): string {
  return s.replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

/**
 * Lowercase, strip punctuation/emoji, normalise whitespace. Keeps Unicode
 * letters AND combining marks (Devanagari matras are marks, not letters!).
 */
export function cleanText(raw: string): string {
  if (!raw) return '';
  let s = toAsciiDigits(raw.normalize('NFC').toLowerCase());
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, '');
  s = s.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ');
  s = s.replace(/(\d)(\p{L})/gu, '$1 $2').replace(/(\p{L})(\d)/gu, '$1 $2');
  return s.replace(/\s+/g, ' ').trim();
}

export function tokensOf(cleaned: string): string[] {
  return cleaned ? cleaned.split(' ') : [];
}

/** Whole-token/phrase match on already-cleaned text. */
export function hasAnyWord(cleaned: string, words: readonly string[]): boolean {
  if (!cleaned) return false;
  const padded = ` ${cleaned} `;
  return words.some((w) => padded.includes(` ${cleanText(w)} `));
}

export function hasAnyPhrase(cleaned: string, phrases: readonly string[]): boolean {
  return hasAnyWord(cleaned, phrases);
}

/** Token starts-with match for word families like hata/hatao/hatado. */
export function hasAnyStem(cleaned: string, stems: readonly string[]): boolean {
  const tokens = tokensOf(cleaned);
  return tokens.some((t) => stems.some((s) => t.startsWith(cleanText(s))));
}

// ---------------------------------------------------------------------------
// Numbers (digits, English, Roman Hindi, Devanagari)
// ---------------------------------------------------------------------------

const NUM_WORDS: Record<string, number> = {
  // English
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  // Roman Hindi
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  panch: 5,
  paanch: 5,
  panchh: 5,
  chhe: 6,
  chhah: 6,
  che: 6,
  chah: 6,
  chh: 6,
  saat: 7,
  sat: 7,
  aath: 8,
  ath: 8,
  nau: 9,
  das: 10,
  dus: 10,
  gyarah: 11,
  gyara: 11,
  barah: 12,
  bara: 12,
  terah: 13,
  tera: 13,
  chaudah: 14,
  chauda: 14,
  pandrah: 15,
  pandra: 15,
  solah: 16,
  sola: 16,
  satrah: 17,
  satara: 17,
  atharah: 18,
  athara: 18,
  unnis: 19,
  unis: 19,
  bees: 20,
  bis: 20,
  pachees: 25,
  pachchis: 25,
  pachis: 25,
  tees: 30,
  tis: 30,
  chalees: 40,
  chalis: 40,
  pachas: 50,
  pachaas: 50,
  pachhas: 50,
  saath: 60,
  sath: 60,
  sattar: 70,
  assi: 80,
  asi: 80,
  nabbe: 90,
  nabbey: 90,
  dedh: 1.5,
  dhedh: 1.5,
  dhai: 2.5,
  dhaai: 2.5,
  adha: 0.5,
  aadha: 0.5,
  // Devanagari
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पांच: 5,
  पाँच: 5,
  पच: 5,
  छह: 6,
  छः: 6,
  छे: 6,
  सात: 7,
  आठ: 8,
  नौ: 9,
  दस: 10,
  ग्यारह: 11,
  बारह: 12,
  तेरह: 13,
  चौदह: 14,
  पंद्रह: 15,
  पन्द्रह: 15,
  सोलह: 16,
  सत्रह: 17,
  अठारह: 18,
  उन्नीस: 19,
  बीस: 20,
  पच्चीस: 25,
  पचीस: 25,
  तीस: 30,
  चालीस: 40,
  पचास: 50,
  साठ: 60,
  सत्तर: 70,
  अस्सी: 80,
  नब्बे: 90,
  डेढ़: 1.5,
  डेढ: 1.5,
  ढाई: 2.5,
  आधा: 0.5,
};

const HUNDRED_WORDS = ['sau', 'so', 'hundred', 'सौ'];
const THOUSAND_WORDS = ['hazar', 'hazaar', 'hajar', 'thousand', 'हज़ार', 'हजार'];

const hundredSet = new Set(HUNDRED_WORDS);
const thousandSet = new Set(THOUSAND_WORDS);

export interface NumberHit {
  value: number;
  start: number; // token index, inclusive
  end: number; // token index, inclusive
  raw: string;
}

/**
 * Extract numeric phrases from cleaned text. Combines Hindi-style phrases:
 * "do sau pachas" -> 250, "dedh sau" -> 150, "ek hazar do sau" -> 1200.
 * Adjacent separate numbers like "500 200" stay separate.
 */
export function extractNumbers(cleaned: string): NumberHit[] {
  const tokens = tokensOf(cleaned);
  const out: NumberHit[] = [];
  let i = 0;
  while (i < tokens.length) {
    const start = i;
    let total = 0;
    let current = 0;
    let used = false;
    let digitsUsed = false;
    while (i < tokens.length) {
      const tok = tokens[i];
      if (/^\d+$/.test(tok)) {
        if (digitsUsed) break;
        current += Number(tok);
        used = true;
        digitsUsed = true;
        i += 1;
        continue;
      }
      if (tok in NUM_WORDS) {
        if (digitsUsed) break;
        current += NUM_WORDS[tok];
        used = true;
        i += 1;
        continue;
      }
      if (hundredSet.has(tok)) {
        current = (current === 0 ? 1 : current) * 100;
        used = true;
        digitsUsed = false;
        i += 1;
        continue;
      }
      if (thousandSet.has(tok)) {
        total += (current === 0 ? 1 : current) * 1000;
        current = 0;
        used = true;
        digitsUsed = false;
        i += 1;
        continue;
      }
      break;
    }
    if (used) {
      out.push({ value: total + current, start, end: i - 1, raw: tokens.slice(start, i).join(' ') });
    } else {
      i += 1;
    }
  }
  return out;
}

export function integerHits(cleaned: string): NumberHit[] {
  return extractNumbers(cleaned).filter((n) => Number.isInteger(n.value) && n.value > 0);
}

// ---------------------------------------------------------------------------
// Customer matching
// ---------------------------------------------------------------------------

export function levenshtein(a: string, b: string): number {
  const sa = Array.from(a);
  const sb = Array.from(b);
  if (sa.length === 0) return sb.length;
  if (sb.length === 0) return sa.length;
  const prev = new Array<number>(sb.length + 1);
  const cur = new Array<number>(sb.length + 1);
  for (let j = 0; j <= sb.length; j++) prev[j] = j;
  for (let i = 1; i <= sa.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= sb.length; j++) {
      const cost = sa[i - 1] === sb[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= sb.length; j++) prev[j] = cur[j];
  }
  return prev[sb.length];
}

export interface CustomerMention {
  customer?: CustomerRecord;
  ambiguous?: CustomerRecord[];
  matched?: string;
}

/**
 * Match a customer mention against aliases. Exact whole-word alias matches win;
 * only if none match do we try a conservative fuzzy match on single-token aliases.
 */
export function matchCustomer(cleaned: string, customers: CustomerRecord[]): CustomerMention {
  if (!cleaned) return {};
  const padded = ` ${cleaned} `;
  const tokens = tokensOf(cleaned);

  type Hit = { customer: CustomerRecord; alias: string; weight: number };
  const exact: Hit[] = [];
  for (const c of customers) {
    const aliases = [...c.aliases, c.name, c.name_hi, c.name.toLowerCase(), c.name_hi.toLowerCase()]
      .map(cleanText)
      .filter((a) => a.length >= 2);
    const seen = new Set<string>();
    for (const alias of aliases) {
      if (seen.has(alias)) continue;
      seen.add(alias);
      if (padded.includes(` ${alias} `)) {
        exact.push({ customer: c, alias, weight: alias.length });
      }
    }
  }
  if (exact.length > 0) {
    // Best (longest) alias per customer.
    const bestByCustomer = new Map<number, Hit>();
    for (const h of exact) {
      const prev = bestByCustomer.get(h.customer.id);
      if (!prev || h.weight > prev.weight) bestByCustomer.set(h.customer.id, h);
    }
    const best = Array.from(bestByCustomer.values()).sort((a, b) => b.weight - a.weight);
    if (best.length === 1) return { customer: best[0].customer, matched: best[0].alias };
    // Multiple customers mentioned. If every shorter match is contained inside
    // the longest customer's alias (e.g. "Ravi" inside "Ravi Kumar"), prefer the
    // longest one. Otherwise the caller must disambiguate.
    const longest = best[0];
    const longestPadded = ` ${longest.alias} `;
    const allContained = best.slice(1).every((h) => longestPadded.includes(` ${h.alias} `));
    if (allContained) return { customer: longest.customer, matched: longest.alias };
    return { ambiguous: best.map((h) => h.customer), matched: longest.alias };
  }

  // Conservative fuzzy fallback for ASR slips in single names.
  const fuzzyHits: Array<{ customer: CustomerRecord; dist: number; alias: string }> = [];
  for (const c of customers) {
    const singleAliases = [...c.aliases, c.name, c.name_hi]
      .map(cleanText)
      .filter((a) => a.length >= 4 && !a.includes(' '));
    for (const alias of singleAliases) {
      const aliasChars = Array.from(alias);
      const maxDist = aliasChars.length <= 5 ? 1 : 2;
      for (const tok of tokens) {
        const tokChars = Array.from(tok);
        if (tokChars.length < 3) continue;
        if (Math.abs(tokChars.length - aliasChars.length) > maxDist) continue;
        const d = levenshtein(tok, alias);
        if (d > 0 && d <= maxDist) fuzzyHits.push({ customer: c, dist: d, alias });
      }
    }
  }
  if (fuzzyHits.length > 0) {
    const minDist = Math.min(...fuzzyHits.map((h) => h.dist));
    const top = fuzzyHits.filter((h) => h.dist === minDist);
    const ids = new Set(top.map((h) => h.customer.id));
    if (ids.size === 1) return { customer: top[0].customer, matched: top[0].alias };
    return { ambiguous: top.map((h) => h.customer), matched: top[0].alias };
  }

  return {};
}

// ---------------------------------------------------------------------------
// Yes / no for confirmation turns
// ---------------------------------------------------------------------------

const YES_TOKENS = new Set([
  'yes',
  'yeah',
  'yep',
  'yup',
  'haan',
  'han',
  'ha',
  'haa',
  'haan',
  'ok',
  'okay',
  'confirm',
  'confirmed',
  'sahi',
  'theek',
  'thik',
  'thk',
  'bilkul',
  'done',
  'correct',
  'right',
  'proceed',
  'sure',
  'karo',
  'kardo',
  'kardo',
  'kar',
  'do',
  'dijiye',
  'दो',
  'करो',
  'करदो',
  'दीजिए',
  'हाँ',
  'हां',
  'हा',
  'जी',
  'ठीक',
  'ठीक',
  'सही',
  'बिल्कुल',
  'बिलकुल',
  'हां',
  'हाँ',
  'जरूर',
  'ज़रूर',
  'बनाओ',
  'कर',
  'दो',
]);

const YES_NEUTRAL = new Set(['hai', 'h', 'ji', 'jee', 'to', 'toh', 'please', 'plz', 'it', 'ise', 'isko', 'ye', 'yeh', 'kijiye', 'कीजिए', 'जी', 'है', 'तो', 'इसे', 'इसको', 'ये', 'यह', 'बात', 'baat']);

const NO_TOKENS = new Set([
  'no',
  'nope',
  'nahi',
  'nahin',
  'na',
  'nhi',
  'cancel',
  'cancelled',
  'canceled',
  'ruko',
  'ruk',
  'rukho',
  'rukna',
  'galat',
  'galath',
  'galti',
  'mat',
  'matt',
  'rehne',
  'rahne',
  'rad',
  'radd',
  'band',
  'mat',
  'abhi',
  'nahi',
  'नहीं',
  'नही',
  'ना',
  'नहीं',
  'कैंसिल',
  'कैंसल',
  'रुको',
  'रुक',
  'रुकिए',
  'रुकना',
  'गलत',
  'गलती',
  'मत',
  'रहने',
  'रद्द',
  'बंद',
  'रद',
]);

const NO_NEUTRAL = new Set([
  'ji',
  'jee',
  'please',
  'plz',
  'karo',
  'kar',
  'kardo',
  'do',
  'it',
  'ise',
  'isko',
  'ye',
  'yeh',
  'abhi',
  'hai',
  'hain',
  'है',
  'हैं',
  'जी',
  'करो',
  'कर',
  'करदो',
  'दो',
  'इसे',
  'इसको',
  'ये',
  'यह',
  'अभी',
  'कीजिए',
]);

function stripOuterPoliteness(tokens: string[]): string[] {
  let t = [...tokens];
  let changed = true;
  while (changed && t.length > 0) {
    changed = false;
    const first = t[0];
    const last = t[t.length - 1];
    if (['please', 'plz', 'zara', 'ji', 'जी', 'प्लीज़'].includes(first) && t.length > 1) {
      t = t.slice(1);
      changed = true;
    } else if (['please', 'plz', 'ji', 'जी', 'प्लीज़', 'karo', 'करो', 'कीजिए'].includes(last) && t.length > 1) {
      // "kar do" must survive; only strip trailing politeness when more tokens remain.
      t = t.slice(0, -1);
      changed = true;
    }
  }
  return t;
}

export type YesNo = 'yes' | 'no' | 'unclear';

/**
 * Strictly classify short confirmation answers. Sentences that carry new
 * content ("haan, 3 extra karo" / "nahi, kal karo") return unclear so the
 * caller can parse them as corrections/new commands.
 */
export function classifyYesNo(raw: string): YesNo {
  const c = cleanText(raw);
  if (!c) return 'unclear';
  if (['ji', 'जी', 'jiii'].includes(c)) return 'yes';
  if (['nahi', 'nahin', 'na', 'नहीं', 'नही', 'ना', 'no'].includes(c)) return 'no';
  const rawTokens = c.split(' ');
  if (rawTokens.length > 7) return 'unclear';
  const tokens = stripOuterPoliteness(rawTokens);
  if (tokens.length === 0) return 'unclear';

  // "haan ji" / "nahi ji" after stripping are handled above.
  const allYes = tokens.every((t) => YES_TOKENS.has(t) || YES_NEUTRAL.has(t));
  const anyYes = tokens.some((t) => YES_TOKENS.has(t));
  const allNo = tokens.every((t) => NO_TOKENS.has(t) || NO_NEUTRAL.has(t));
  const anyNo = tokens.some((t) => NO_TOKENS.has(t));

  if (allYes && anyYes) return 'yes';
  if (allNo && anyNo) return 'no';
  return 'unclear';
}

// ---------------------------------------------------------------------------
// Dates and meals
// ---------------------------------------------------------------------------

export interface DateMention {
  date_expr: string | null;
  weekday: number | null;
  matched: string | null;
}

const RELATIVE_DATE_PHRASES: Array<{ expr: 'today' | 'tomorrow' | 'day_after'; words: string[] }> = [
  { expr: 'day_after', words: ['day after tomorrow', 'day after', 'parson', 'parso', 'parson', 'परसों', 'परसो'] },
  { expr: 'tomorrow', words: ['tomorrow', 'tomorow', 'tommorow', 'kal', 'कल'] },
  { expr: 'today', words: ['today', 'aaj', 'aj', 'आज'] },
];

const WEEKDAY_WORDS: Array<{ weekday: number; words: string[] }> = [
  { weekday: 1, words: ['monday', 'somvar', 'somwar', 'सोमवार', 'सोम'] },
  { weekday: 2, words: ['tuesday', 'tuesday', 'mangalvar', 'mangalwar', 'मंगलवार', 'मंगल'] },
  { weekday: 3, words: ['wednesday', 'budhvar', 'budhwar', 'बुधवार', 'बुध'] },
  { weekday: 4, words: ['thursday', 'guruvar', 'guruwar', 'brihaspativar', 'गुरुवार', 'बृहस्पतिवार', 'गुरु'] },
  { weekday: 5, words: ['friday', 'shukravar', 'shukrawar', 'शुक्रवार', 'शुक्र'] },
  { weekday: 6, words: ['saturday', 'shanivar', 'shaniwar', 'शनिवार', 'शनि'] },
  { weekday: 0, words: ['sunday', 'ravivar', 'raviwar', 'itvar', 'इतवार', 'रविवार', 'रवि'] },
];

/** Pick the last date expression mentioned (so "aaj nahi, kal" -> tomorrow). */
export function parseDateExpr(cleaned: string): DateMention {
  if (!cleaned) return { date_expr: null, weekday: null, matched: null };
  // Scan left-to-right, preferring the longest match at each position, so
  // "day after tomorrow" is not also counted as "tomorrow".
  type Entry = { needle: string; expr: string | null; weekday: number | null; matched: string };
  const entries: Entry[] = [];
  for (const rel of RELATIVE_DATE_PHRASES) {
    for (const w of rel.words) {
      const c = cleanText(w);
      if (c) entries.push({ needle: c, expr: rel.expr, weekday: null, matched: w });
    }
  }
  for (const wd of WEEKDAY_WORDS) {
    for (const w of wd.words) {
      const c = cleanText(w);
      if (c) entries.push({ needle: c, expr: 'weekday', weekday: wd.weekday, matched: w });
    }
  }
  entries.sort((a, b) => b.needle.length - a.needle.length);
  const padded = ` ${cleaned} `;
  const hits: Array<{ index: number; expr: string | null; weekday: number | null; matched: string }> = [];
  let pos = 0;
  while (pos < padded.length) {
    let matched: Entry | null = null;
    for (const e of entries) {
      if (padded.startsWith(` ${e.needle} `, pos)) {
        matched = e;
        break;
      }
    }
    if (matched) {
      hits.push({ index: pos, expr: matched.expr, weekday: matched.weekday, matched: matched.matched });
      pos += matched.needle.length + 1;
    } else {
      pos += 1;
    }
  }
  if (hits.length === 0) return { date_expr: null, weekday: null, matched: null };
  const last = hits[hits.length - 1];
  return { date_expr: last.expr, weekday: last.weekday, matched: last.matched };
}

const LUNCH_WORDS = ['lunch', 'लंच', 'लञ्च', 'दोपहर', 'dopahar', 'dopahr', 'dopehar'];
const DINNER_WORDS = ['dinner', 'डिनर', 'रात', 'raat', 'rat', 'night', 'रात्री'];

/** Returns "both" only when the text joins lunch and dinner with aur/and/dono. */
export function parseMeal(cleaned: string): Meal | 'both' | null {
  if (!cleaned) return null;
  const tokens = tokensOf(cleaned);
  let lunchIdx = -1;
  let dinnerIdx = -1;
  let lunchCount = 0;
  let dinnerCount = 0;
  tokens.forEach((tok, i) => {
    if (LUNCH_WORDS.includes(tok)) {
      lunchCount += 1;
      lunchIdx = i;
    }
    if (DINNER_WORDS.includes(tok)) {
      dinnerCount += 1;
      dinnerIdx = i;
    }
  });
  if (lunchCount === 0 && dinnerCount === 0) return null;
  if (lunchCount > 0 && dinnerCount === 0) return 'lunch';
  if (dinnerCount > 0 && lunchCount === 0) return 'dinner';
  const bothMarkers = ['aur', 'and', 'dono', 'dono', 'दोनों', 'और', 'both'];
  if (tokens.some((t) => bothMarkers.includes(t))) return 'both';
  return lunchIdx > dinnerIdx ? 'lunch' : 'dinner';
}

export function mealFromIndex(idx: number): Meal {
  return idx === 1 ? 'dinner' : 'lunch';
}

// ---------------------------------------------------------------------------
// Misc helpers
// ---------------------------------------------------------------------------

const ALL_WORDS = ['sabka', 'sabkaa', 'sab', 'sabhi', 'sabhi', 'सबका', 'सब', 'सभी', 'total', 'kul', 'कुल', 'outstanding', 'everyone', 'sabko', 'सबको'];
const DUE_WORDS = [
  'baaki',
  'baakee',
  'baki',
  'बाकी',
  'बाकि',
  'बकि',
  'bakaya',
  'बकाया',
  'due',
  'dues',
  'udhaar',
  'udhar',
  'उधार',
  'owes',
  'owe',
  'balance',
  'बैलेंस',
  'बैलन्स',
  'pending',
  'पेंडिंग',
  'outstanding',
  'bacha',
  'bacha',
  'बचा',
  'shesh',
  'शेष',
  'dena',
  'dene',
  'dena',
  'देना',
  'देने',
  'लेना',
  'lena',
  'लेना',
];
const QUERY_WORDS = [
  'hisaab',
  'hisab',
  'हिसाब',
  'kitne',
  'kitna',
  'kitni',
  'कितने',
  'कितना',
  'कितनी',
  'count',
  'batao',
  'bata',
  'बताओ',
  'बता',
  'bataiye',
  'बताइए',
  'ginati',
  'गिनती',
  'gin',
  'गिन',
  'banaun',
  'banau',
  'banana',
  'banane',
  'बनाना',
  'बनाऊं',
  'बनाऊ',
  'बनाने',
  'lagenge',
  'लगेंगे',
  'summary',
  'समरी',
  'hisaab',
  'total',
  'kul',
  'कुल',
  'jankari',
  'जानकारी',
];

export function hasAllWords(cleaned: string): boolean {
  return hasAnyWord(cleaned, ALL_WORDS);
}

export function hasDueWords(cleaned: string): boolean {
  return hasAnyWord(cleaned, DUE_WORDS);
}

export function hasQueryWords(cleaned: string): boolean {
  return hasAnyWord(cleaned, QUERY_WORDS);
}
