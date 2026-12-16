import type { CustomerRecord, IntentName, ParsedIntent } from '../../shared/types.js';
import {
  classifyYesNo,
  cleanText,
  extractNumbers,
  hasAllWords,
  hasAnyPhrase,
  hasAnyStem,
  hasAnyWord,
  hasDueWords,
  hasQueryWords,
  matchCustomer,
  parseDateExpr,
  parseMeal,
  tokensOf,
  type NumberHit,
} from './normalize.js';

export interface LocalContext {
  customers: CustomerRecord[];
  now: Date;
}

const GREETING_WORDS = new Set([
  'namaste',
  'namaskar',
  'namastey',
  'hello',
  'hi',
  'hey',
  'नमस्ते',
  'नमस्कार',
  'हैलो',
  'हेलो',
  'हाय',
  'good',
  'morning',
  'afternoon',
  'evening',
  'subah',
  'शुभ',
  'ji',
  'जी',
]);

const HELP_PHRASES = [
  'help',
  'madad',
  'मदद',
  'sahayata',
  'सहायता',
  'commands',
  'command',
  'कमांड',
  'kya bol',
  'kya bolu',
  'kya bol sakti',
  'kya bol sakte',
  'kya bol sakti ho',
  'क्या बोल',
  'क्या बोलू',
  'क्या बोल सकती',
  'kya kar sakti',
  'क्या कर सकती',
  'kaise bolu',
  'कैसे बोलू',
  'how to use',
  'how does this work',
  'kya batau',
  'kya bataun',
  'क्या बताऊं',
  'क्या बताऊ',
];

const PAYMENT_WORDS = [
  'diye',
  'diya',
  'diyaa',
  'diye',
  'दिए',
  'दिया',
  'दिये',
  'pay',
  'paid',
  'payment',
  'payments',
  'पेमेंट',
  'पेमेन्ट',
  'पैमेंट',
  'jama',
  'जमा',
  'bhugtan',
  'भुगतान',
  'paisa',
  'paise',
  'पैसा',
  'पैसे',
];

const PAYMENT_PHRASES = [
  'payment kiya',
  'payment kar diya',
  'payment kar di',
  'payment de diya',
  'payment de diye',
  'paise diye',
  'paise diya',
  'paisa diya',
  'paisa diye',
  'paisa jama',
  'paise jama',
  'rupaye diye',
  'rupaye diya',
  'rupees diye',
  'rupees diya',
  'पैसे दिए',
  'पैसे दिया',
  'पैसा दिया',
  'पैसा दिए',
  'भुगतान किया',
  'भुगतान कर दिया',
  'पैसे जमा',
  'पेमेंट किया',
  'पेमेंट कर दिया',
  'पेमेंट कर दिए',
  'रुपये दिए',
  'रुपये दिया',
];

const REVERSE_WORDS = [
  'galat',
  'galath',
  'galti',
  'गलत',
  'गलती',
  'wapas',
  'waps',
  'वापस',
  'reverse',
  'रिवर्स',
  'revert',
  'undo',
  'hata',
  'hatao',
  'hatado',
  'hataa',
  'hataao',
  'हटा',
  'हटाओ',
  'हटादो',
  'cancel',
  'कैंसिल',
  'कैंसल',
  'rad',
  'radd',
  'रद्द',
  'रद',
];

const LAST_WORDS = [
  'aakhri',
  'akhri',
  'aakhiri',
  'aakhree',
  'last',
  'pichhla',
  'pichla',
  'pichhle',
  'pichle',
  'आखिरी',
  'आखरी',
  'अंतिम',
  'पिछला',
  'पिछले',
];

const EXTRA_WORDS = [
  'extra',
  'extras',
  'एक्स्ट्रा',
  'एक्सट्रा',
  'अतिरिक्त',
  'add',
  'more',
  'jodo',
  'jod',
  'jodo',
  'badhao',
  'badha',
  'badhado',
  'badhaiye',
  'badhaao',
  'badhaye',
  'जोड़ो',
  'जोड़',
  'बढ़ाओ',
  'बढ़ा',
  'ज्यादा',
  'zyada',
  'jyaada',
  'adhik',
  'अधिक',
];

const EXTRA_STEMS = ['extra', 'एक्स्ट्र', 'एक्सट्र', 'अतिरिक्त'];

const REMOVE_WORDS = [
  'hata',
  'hatao',
  'hatado',
  'hataa',
  'hataao',
  'hatade',
  'hatdo',
  'remove',
  'removed',
  'delete',
  'kam',
  'कम',
  'हटा',
  'हटाओ',
  'हटादो',
  'निकाल',
  'निकालो',
  'nikal',
  'nikalo',
  'nikaldo',
  'band',
  'बंद',
  'cancel',
  'कैंसिल',
  'कैंसल',
  'undo',
  'ghatao',
  'घटाओ',
  'ghata',
  'काटो',
  'kato',
  'kaato',
];

const REMOVE_STEMS = ['hata', 'hatā', 'हटा', 'nikal', 'निकाल', 'ghata', 'घटा', 'kaat', 'काट'];

const REMOVE_ALL_WORDS = ['saare', 'sare', 'sab', 'sabhi', 'all', 'poora', 'pura', 'puri', 'पूरे', 'पूरा', 'पूरी', 'सारे', 'सब', 'सभी', 'असल'];

const SKIP_WORDS = [
  'band',
  'bandh',
  'banda',
  'बंद',
  'बन्द',
  'skip',
  'स्किप',
  'cancel',
  'canceled',
  'cancelled',
  'कैंसिल',
  'कैंसल',
  'rad',
  'radd',
  'रद्द',
  'रद',
];

const SKIP_PHRASES = [
  'nahi chahiye',
  'नहीं चाहिए',
  'नही चाहिए',
  'nahi lena',
  'नहीं लेना',
  'nahi lena hai',
  'nahi lenaa',
  'nahi lenge',
  'nahi lengi',
  'nahi lengey',
  'nahi lene',
  'nahi lengee',
  'नहीं लेंगे',
  'नहीं लेंगी',
  'नहीं लेगें',
  'नहीं लेने',
  'nahi bhejna',
  'नहीं भेजना',
  'mat bhejo',
  'मत भेजो',
  'nahi khana',
  'नहीं खाना',
  'nahi khayenge',
  'नहीं खाएंगे',
  'not needed',
  'no need',
  'not required',
  'nahi karwana',
  'नहीं करवाना',
  'nahi karna',
  'नहीं करना',
  'skip karo',
  'skip kar do',
  'band karo',
  'band kar do',
  'band kar',
  'cancel karo',
  'cancel kar do',
  'cancel kar',
  'cancel it',
  'skip it',
  'बंद करो',
  'बंद कर दो',
  'बंद कर',
  'कैंसिल करो',
  'कैंसिल कर दो',
  'कैंसल कर दो',
  'रद्द करो',
  'रद्द कर दो',
  'lunch band',
  'dinner band',
  'lunch cancel',
  'dinner cancel',
  'lunch nahi chahiye',
  'dinner nahi chahiye',
  'lunch nahi lena',
  'dinner nahi lena',
  'lunch nahi bhejna',
  'dinner nahi bhejna',
];

const UNSKIP_WORDS = [
  'chalu',
  'chaalu',
  'चालू',
  'shuru',
  'shuroo',
  'शुरू',
  'start',
  'restart',
  'resume',
  'continue',
  'चलाओ',
  'chalado',
  'chalana',
];

const UNSKIP_PHRASES = [
  'band nahi',
  'बंद नहीं',
  'band mat karo',
  'बंद मत करो',
  'band mat kar',
  'wapas chalu',
  'वापस चालू',
  'wapas shuru',
  'वापस शुरू',
  'chalu karo',
  'chalu kar do',
  'chalu kar',
  'चालू करो',
  'चालू कर दो',
  'चालू कर',
  'shuru karo',
  'shuru kar do',
  'shuru kar',
  'शुरू करो',
  'शुरू कर दो',
  'शुरू कर',
  'wapas chalu karo',
  'वापस चालू करो',
  'वापस चालू कर दो',
];

const ADD_VERBS = [
  'lagao',
  'lagado',
  'lagade',
  'lagdo',
  'lagana',
  'lagane',
  'lagaye',
  'bhejo',
  'bhejdo',
  'bhej',
  'bhejiye',
  'bhejna',
  'send',
  'jodo',
  'jod',
  'badhao',
  'badha',
  'add',
  'karo',
  'kar',
  'kardo',
  'do',
  'dijiye',
  'chahiye',
  'dalo',
  'daalo',
  'daldo',
  'चाहिए',
  'लगाओ',
  'लगादो',
  'लगाए',
  'लगाना',
  'लगाने',
  'भेजो',
  'भेज',
  'भेजना',
  'भेजिए',
  'जोड़ो',
  'जोड़',
  'बढ़ाओ',
  'बढ़ा',
  'करो',
  'कर',
  'करदो',
  'कीजिए',
  'दीजिए',
  'दो',
  'डालो',
  'डाल',
];

const TIFFIN_STEMS = ['tiffin', 'टिफ', 'dabba', 'dabbe', 'डब्ब', 'डिब्ब', 'khana', 'khane', 'खाना', 'खाने', 'meal', 'food'];

const BALANCE_QUERY_WORDS = ['hisaab', 'hisab', 'हिसाब', 'summary', 'बैलेंस', 'balance', 'khata', 'खाता', 'account'];

/**
 * A bare "N tiffin" with no "extra/add/lagao/bhejo" verb is only treated as an
 * order when the utterance is short and free of question/off-topic words.
 * This stops a long off-topic or abusive sentence that happens to contain
 * "teen tiffin" from turning into a draft order for a random customer.
 */
// Question/knowledge words that block even a strong-looking "extra tiffin"
// phrase ("do you know who takes three tiffin?"). Pronouns like "aap"/"you"
// are intentionally absent here: "Aap Gupta ji ke 2 extra tiffin lagao" is a
// valid polite order.
const STRONG_QUESTION_WORDS = [
  'kya',
  'kyaa',
  'kyun',
  'kyon',
  'kaun',
  'kab',
  'kahan',
  'kahaan',
  'kaise',
  'pehchante',
  'pehchanti',
  'pehchan',
  'pahchante',
  'jaante',
  'jante',
  'jaanta',
  'janti',
  'who',
  'what',
  'why',
  'where',
  'when',
  'how',
  'know',
  'seen',
  'see',
  'tell',
  'listen',
  'heard',
  'hello',
  'hey',
  'did',
  'does',
  'क्या',
  'क्यों',
  'कौन',
  'कब',
  'कहाँ',
  'कहां',
  'कैसे',
  'पहचानते',
  'पहचानती',
  'जानते',
  'जानता',
  'जानती',
  'हैलो',
  'हेलो',
  'हाय',
];

const WEAK_ORDER_BLOCK_WORDS = [
  'kya',
  'kyaa',
  'kyun',
  'kyon',
  'kaun',
  'kab',
  'kahan',
  'kahaan',
  'kaise',
  'tum',
  'tumhe',
  'tumko',
  'aap',
  'pehchante',
  'pehchanti',
  'pehchan',
  'pahchante',
  'jaante',
  'jante',
  'jaanta',
  'janti',
  'who',
  'what',
  'why',
  'where',
  'when',
  'how',
  'you',
  'your',
  'hello',
  'hi',
  'hey',
  'tell',
  'know',
  'seen',
  'see',
  'listen',
  'heard',
  'did',
  'does',
  'क्या',
  'क्यों',
  'कौन',
  'कब',
  'कहाँ',
  'कहां',
  'कैसे',
  'तुम',
  'तुम्हें',
  'तुमको',
  'आप',
  'पहचानते',
  'पहचानती',
  'जानते',
  'जानता',
  'जानती',
  'हैलो',
  'हेलो',
  'हाय',
];

function baseParsed(): ParsedIntent {
  return {
    intent: 'unknown',
    customer_id: null,
    customer_name: null,
    date_expr: null,
    weekday: null,
    meal: null,
    qty: null,
    amount: null,
    remove_all: null,
    ambiguous_customer: false,
    engine: 'local',
  };
}

function pickExtraQty(hits: NumberHit[], tokens: string[]): number | null {
  if (hits.length === 0) return null;
  const keywordIdx: number[] = [];
  tokens.forEach((t, i) => {
    if (hasAnyStem(` ${t} `, TIFFIN_STEMS) || hasAnyWord(` ${t} `, EXTRA_WORDS)) keywordIdx.push(i);
  });
  if (keywordIdx.length === 0) return hits[0].value;
  let best: { value: number; dist: number } | null = null;
  for (const h of hits) {
    let dist = Infinity;
    for (const k of keywordIdx) {
      const d = h.start > k ? h.start - k : k > h.end ? k - h.end : 0;
      if (d < dist) dist = d;
    }
    if (!best || dist < best.dist) best = { value: h.value, dist };
  }
  return best ? best.value : null;
}

function isGreeting(cleaned: string): boolean {
  const tokens = tokensOf(cleaned);
  if (tokens.length === 0 || tokens.length > 3) return false;
  if (!tokens.some((t) => ['namaste', 'namaskar', 'namastey', 'hello', 'hi', 'hey', 'नमस्ते', 'नमस्कार', 'हैलो', 'हेलो', 'हाय'].includes(t))) {
    return false;
  }
  return tokens.every((t) => GREETING_WORDS.has(t));
}

/**
 * Rule-based Hinglish/Devanagari parser. Deliberately conservative: when the
 * utterance doesn't fit a known shape it returns "unknown" instead of guessing.
 */
export function parseLocal(raw: string, ctx: LocalContext): ParsedIntent {
  const cleaned = cleanText(raw);
  const out = baseParsed();
  if (!cleaned) return out;

  const dateInfo = parseDateExpr(cleaned);
  const mealInfo = parseMeal(cleaned);
  out.date_expr = dateInfo.date_expr;
  out.weekday = dateInfo.weekday;
  out.meal = mealInfo;

  if (hasAnyPhrase(cleaned, HELP_PHRASES) || tokensOf(cleaned).every((t) => ['help', 'please', 'plz', 'ji', 'madad', 'मदद', 'कृपया', 'जी'].includes(t))) {
    out.intent = 'help';
    return out;
  }
  if (isGreeting(cleaned)) {
    out.intent = 'greeting';
    return out;
  }

  const mention = matchCustomer(cleaned, ctx.customers);
  const customer = mention.customer ?? null;
  const ambiguousCustomer = !customer && !!mention.ambiguous && mention.ambiguous.length > 1;
  out.customer_id = customer ? customer.id : null;
  out.customer_name = customer ? customer.name : null;
  out.ambiguous_customer = ambiguousCustomer;

  const tokens = tokensOf(cleaned);
  const allNums = extractNumbers(cleaned);
  const ints = allNums.filter((n) => Number.isInteger(n.value) && n.value > 0);

  const paymentWord = hasAnyWord(cleaned, PAYMENT_WORDS) || hasAnyPhrase(cleaned, PAYMENT_PHRASES);
  const reverseHit = hasAnyWord(cleaned, REVERSE_WORDS) || hasAnyStem(cleaned, ['hata', 'हटा', 'reverse', 'रिवर्स', 'undo']);
  const lastHit = hasAnyWord(cleaned, LAST_WORDS);

  const extraExplicit = hasAnyWord(cleaned, EXTRA_WORDS) || hasAnyStem(cleaned, EXTRA_STEMS);
  const tiffinWord = hasAnyStem(cleaned, TIFFIN_STEMS);
  const skipPhraseHit = hasAnyPhrase(cleaned, SKIP_PHRASES);
  const removeHit = hasAnyWord(cleaned, REMOVE_WORDS) || hasAnyStem(cleaned, REMOVE_STEMS);

  // 1. Reverse last payment ("payment wapas karo", "aakhri entry galat hai")
  if (reverseHit && (paymentWord || lastHit)) {
    out.intent = 'reverse_payment';
    return out;
  }

  // 2. Payment
  if (paymentWord) {
    out.intent = 'payment';
    out.amount = ints.length > 0 ? ints.reduce((m, h) => (h.value > m ? h.value : m), 0) : null;
    return out;
  }

  // 3. Remove extra tiffin
  if (extraExplicit && (removeHit || skipPhraseHit)) {
    out.intent = 'remove_extra';
    const allExplicit = hasAnyWord(cleaned, REMOVE_ALL_WORDS);
    if (allExplicit) {
      out.remove_all = true;
    } else if (ints.length > 0) {
      out.remove_all = false;
      out.qty = ints[ints.length - 1].value;
    } else {
      out.remove_all = true;
    }
    return out;
  }

  // 4. Turn a skipped meal back on
  if (hasAnyWord(cleaned, UNSKIP_WORDS) || hasAnyPhrase(cleaned, UNSKIP_PHRASES)) {
    out.intent = 'unskip';
    return out;
  }

  // 5. Skip a meal
  if (hasAnyWord(cleaned, SKIP_WORDS) || skipPhraseHit) {
    out.intent = 'skip';
    return out;
  }

  // 6. Add extra / on-demand tiffin
  const addVerbHit = hasAnyWord(cleaned, ADD_VERBS);
  const isShortNeutralUtterance =
    tokens.length <= 10 &&
    !hasQueryWords(cleaned) &&
    !hasAnyWord(cleaned, WEAK_ORDER_BLOCK_WORDS);

  // A clear question / off-topic marker ("do you know who...", "pehchante ho
  // jo...") blocks add-extra inference even if a number + "tiffin" or a verb
  // like "do" happens to appear in the sentence.
  const looksLikeQuestion = hasAnyWord(cleaned, STRONG_QUESTION_WORDS);
  let addExtraIndicator = false;
  if (!looksLikeQuestion) {
    if (extraExplicit) {
      addExtraIndicator = true;
    } else if (tiffinWord) {
      if (ints.length > 0) {
        // Clear order verbs ("2 tiffin lagao", "2 tiffin aur bhejo") always count.
        // Bare "Gupta ji ke 2 tiffin" only counts when short and not a question.
        addExtraIndicator = addVerbHit || isShortNeutralUtterance;
      } else if (addVerbHit && !hasQueryWords(cleaned)) {
        // "Gupta ji ke tiffin bhejo" -> ask how many; "kitne tiffin chahiye" stays a count query.
        addExtraIndicator = true;
      }
    }
  }
  if (addExtraIndicator) {
    const onlyQuery = hasQueryWords(cleaned) && ints.length === 0 && !addVerbHit;
    if (!onlyQuery) {
      out.intent = 'add_extra';
      out.qty = pickExtraQty(ints, tokens);
      return out;
    }
  }

  // 7. Customer balance question
  if (customer) {
    if (hasDueWords(cleaned) || hasAnyWord(cleaned, BALANCE_QUERY_WORDS)) {
      out.intent = 'customer_balance';
      return out;
    }
  } else if (ambiguousCustomer && (hasDueWords(cleaned) || hasAnyWord(cleaned, BALANCE_QUERY_WORDS))) {
    out.intent = 'customer_balance';
    return out;
  }

  // 8. All outstanding balances
  if (!customer && hasAllWords(cleaned) && (hasDueWords(cleaned) || hasQueryWords(cleaned) || hasAnyWord(cleaned, BALANCE_QUERY_WORDS))) {
    out.intent = 'all_balances';
    return out;
  }

  // 8b. "Kitna baaki hai?" with no name and no "sabka/total": ask whose account.
  if (!customer && hasDueWords(cleaned)) {
    out.intent = 'customer_balance';
    return out;
  }

  // 9. Daily cooking summary. (Ambiguous balance questions were already
  // routed to customer_balance above.)
  if (!customer && hasQueryWords(cleaned)) {
    out.intent = 'daily_summary';
    return out;
  }

  return out;
}

/** Suggest the intent names that indicate the user was asking for a write action. */
export function isWriteIntent(intent: IntentName): boolean {
  return ['skip', 'unskip', 'add_extra', 'remove_extra', 'payment', 'reverse_payment'].includes(intent);
}

export { classifyYesNo };
