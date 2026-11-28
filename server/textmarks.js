// Text marks: phrase lookup, mark ranges and sentence ranges.
// All ranges are half-open UTF-16 offsets into the block's original text.

const QUOTES = new Set('"\'‘’‚‛“”„‟«»`');
const TRAILING_PUNCT = new Set('.,!?;:');
const APOSTROPHES = "'’‘ʼ";
const HYPHENS = '-‐‑';
const APOSTROPHE_CLASS = "['’‘ʼ]";
// A space in the phrase also matches a hyphen in the text, and vice versa.
const SEPARATOR = '(?:\\s+|[-‐‑])';
const isWordChar = (ch) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

// Unwrap the phrase only when it both starts and ends with a quote character;
// otherwise strip just trailing sentence punctuation. Inner apostrophes
// ("don't") and a trailing possessive ("players'") are kept.
function stripPhrase(phrase) {
  let s = (typeof phrase === 'string' ? phrase : '').trim();
  for (;;) {
    const n = s.length;
    if (n >= 2 && QUOTES.has(s[0]) && QUOTES.has(s[n - 1])) {
      s = s.slice(1, -1).trim();
    } else if (n > 0 && TRAILING_PUNCT.has(s[n - 1])) {
      s = s.slice(0, -1).trim();
    } else {
      return s;
    }
  }
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');

function phrasePattern(core) {
  const chars = [...core];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (/\s/.test(ch)) {
      while (i + 1 < chars.length && /\s/.test(chars[i + 1])) i++;
      out += SEPARATOR;
    } else if (HYPHENS.includes(ch) && isWordChar(chars[i - 1]) && isWordChar(chars[i + 1])) {
      out += SEPARATOR;
    } else if (APOSTROPHES.includes(ch)) {
      out += APOSTROPHE_CLASS;
    } else {
      out += escapeRegex(ch);
    }
  }
  return out;
}

/**
 * Find every whole-word, case-insensitive, whitespace-normalised occurrence of
 * `phrase` in `text`. Straight and curly apostrophes match each other, and
 * a space between words matches a hyphen (and vice versa).
 * @returns {Array<{start: number, end: number}>} offsets into the original text
 */
export function findPhrase(text, phrase) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const core = stripPhrase(phrase);
  if (core.length === 0) return [];
  const pattern = '(?<![\\p{L}\\p{N}])' + phrasePattern(core) + '(?![\\p{L}\\p{N}])';
  const re = new RegExp(pattern, 'giu');
  const out = [];
  for (const m of text.matchAll(re)) {
    out.push({ start: m.index, end: m.index + m[0].length });
  }
  return out;
}

function sortMarks(marks) {
  return marks.sort(
    (a, b) =>
      a.start - b.start ||
      (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) ||
      a.end - b.end,
  );
}

const validRange = (r) =>
  r != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start;

/**
 * Add a mark of `kind` over `range`. Idempotent; merges overlapping or touching
 * ranges of the same kind; other kinds untouched. Never mutates `marks`.
 * @returns {Array<{start: number, end: number, kind: string}>}
 */
export function applyMark(marks, range, kind) {
  const list = Array.isArray(marks) ? marks : [];
  const others = [];
  const same = [];
  for (const m of list) {
    (m.kind === kind ? same : others).push({ start: m.start, end: m.end, kind: m.kind });
  }
  if (validRange(range)) same.push({ start: range.start, end: range.end, kind });
  same.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const m of same) {
    const last = merged[merged.length - 1];
    if (last && m.start <= last.end) {
      if (m.end > last.end) last.end = m.end;
    } else {
      merged.push(m);
    }
  }
  return sortMarks([...others, ...merged]);
}

/**
 * Remove `kind` over `range`, splitting partially overlapping marks into the
 * remaining pieces. Other kinds untouched. Never mutates `marks`.
 * @returns {Array<{start: number, end: number, kind: string}>}
 */
export function clearMark(marks, range, kind) {
  const list = Array.isArray(marks) ? marks : [];
  const ok = validRange(range);
  const out = [];
  for (const m of list) {
    if (!ok || m.kind !== kind || m.end <= range.start || m.start >= range.end) {
      out.push({ start: m.start, end: m.end, kind: m.kind });
      continue;
    }
    if (m.start < range.start) out.push({ start: m.start, end: range.start, kind });
    if (m.end > range.end) out.push({ start: range.end, end: m.end, kind });
  }
  return sortMarks(out);
}

// Abbreviations (lower-case, without the final period) that never end a
// sentence unless they are the last thing in the text.
const ABBREVIATIONS = new Set([
  'e.g', 'i.e', 'eg', 'ie', 'dr', 'mr', 'mrs', 'ms', 'prof', 'sr', 'jr', 'st',
  'vs', 'v', 'cf', 'approx', 'inc', 'ltd', 'co', 'corp', 'fig', 'gen',
  'col', 'lt', 'sgt', 'capt', 'gov', 'sen', 'rep', 'rev', 'mt',
]);
// Dotted initialism: single letters separated by periods ("A.I", "U.S", "a.m").
const INITIALISM = /^\p{L}(?:\.\p{L})+$/u;

const CLOSERS = new Set([...'"\')]}’”»']);
const isSpace = (ch) => /\s/.test(ch);

// First letter/digit at or after `from` (skips spaces, opening quotes, brackets).
function nextWordChar(text, from) {
  for (let i = from; i < text.length; i++) {
    if (/[\p{L}\p{N}]/u.test(text[i])) return text[i];
  }
  return '';
}
const isUpper = (ch) => /\p{Lu}/u.test(ch);
const isLower = (ch) => /\p{Ll}/u.test(ch);

/**
 * Should the single period at `dot` (followed by whitespace) be kept inside the
 * current sentence, which began at `sentStart`? `next` is the first
 * letter/digit of the following word.
 */
function periodContinues(text, sentStart, dot, next) {
  // Word immediately before the period (letters and inner periods).
  let i = dot;
  while (i > 0 && /[\p{L}.]/u.test(text[i - 1])) i--;
  const word = text.slice(i, dot);
  if (word.length === 0) return false;
  const lower = word.toLowerCase();
  if (ABBREVIATIONS.has(lower)) return true;
  // "No. 5" is an abbreviation; "The answer is no. Next." is not.
  if (lower === 'no') return /\p{N}/u.test(next);
  // "A.I. is new" continues; "9 a.m. Then we rest" ends.
  if (INITIALISM.test(word) || lower === 'etc') return !isUpper(next);
  if (/^\p{Lu}$/u.test(word)) {
    if (!isUpper(next)) return true;
    // Capital letter + period before a capitalised word: a name initial
    // ("J. Smith") or the end of a sentence ("Plan B. Go.")?
    const before = text.slice(Math.max(sentStart, 0), i).trim();
    if (!/[\p{L}\p{N}]/u.test(before)) return true; // first token of the sentence
    const prev = before.split(/\s+/).pop();
    if (prev.endsWith('.')) {
      const core = prev.slice(0, -1);
      // "Dr. J. Smith", "J. K. Rowling"
      if (ABBREVIATIONS.has(core.toLowerCase()) || /^\p{Lu}$/u.test(core)) return true;
    }
    // "written by J. Smith" continues; "So did I. Then ..." ends.
    return word !== 'I' && isLower(prev[0]);
  }
  return false;
}

/**
 * Split text into sentence ranges with no leading/trailing whitespace.
 * @returns {Array<{start: number, end: number}>}
 */
export function splitSentences(text) {
  if (typeof text !== 'string') return [];
  const out = [];
  const n = text.length;
  let start = 0;
  const push = (from, to) => {
    let a = from;
    let b = to;
    while (a < b && isSpace(text[a])) a++;
    while (b > a && isSpace(text[b - 1])) b--;
    if (b > a) out.push({ start: a, end: b });
  };
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch !== '.' && ch !== '!' && ch !== '?') {
      i++;
      continue;
    }
    const first = i;
    let j = i;
    while (j < n && (text[j] === '.' || text[j] === '!' || text[j] === '?')) j++;
    const runEnd = j;
    while (j < n && CLOSERS.has(text[j])) j++;
    if (j < n && !isSpace(text[j])) {
      // Not a boundary (decimal, domain, inner punctuation).
      i = runEnd;
      continue;
    }
    if (j < n) {
      const next = nextWordChar(text, j);
      const closed = j > runEnd;
      const onlyDots = !/[!?]/.test(text.slice(first, runEnd));
      // 'He asked "why?" and left.' - a quoted/bracketed terminator followed
      // by a lower-case word stays inside the sentence.
      const quotedContinues = closed && isLower(next);
      // "Wait... what?" - an ellipsis only ends a sentence before a capital.
      const ellipsisContinues = !closed && onlyDots && runEnd - first > 1 && !isUpper(next);
      const abbrevContinues =
        !closed && onlyDots && runEnd - first === 1 && periodContinues(text, start, first, next);
      if (quotedContinues || ellipsisContinues || abbrevContinues) {
        i = j;
        continue;
      }
    }
    push(start, j);
    start = j;
    i = j;
  }
  push(start, n);
  return out;
}
