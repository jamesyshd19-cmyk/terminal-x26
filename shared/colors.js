// Spoken colours for the presentation background: "blue", "dark green",
// "light grey", "#102030". Pure functions, no dependencies.
//
// The named shades are chosen for a projector: rich and readable behind text,
// never the raw CSS primaries (a "blue" background is not #0000ff).

/** Base shades, keyed without spaces ("sky blue" -> skyblue). */
const NAMES = {
  black: '#0b0c10',
  white: '#ffffff',
  grey: '#6b7280',
  gray: '#6b7280',
  silver: '#c3c8d0',
  slate: '#475569',
  charcoal: '#2b2f36',
  red: '#c62828',
  crimson: '#b3122d',
  scarlet: '#d32f1e',
  maroon: '#7b1e2b',
  burgundy: '#6d1a2d',
  wine: '#641b30',
  rust: '#a4471c',
  orange: '#e8590c',
  coral: '#f0705a',
  salmon: '#f08c7a',
  peach: '#f9c4a0',
  yellow: '#f6c343',
  gold: '#d4a017',
  mustard: '#c99a1a',
  cream: '#fbf3dc',
  ivory: '#fbf7ee',
  beige: '#ead9bb',
  sand: '#e3cfa4',
  khaki: '#c8b77a',
  tan: '#c8a97e',
  brown: '#6f4e37',
  olive: '#6b7226',
  lime: '#84cc16',
  green: '#2e7d4f',
  emerald: '#0f9d6b',
  forestgreen: '#1f5132',
  mint: '#a7e8c8',
  teal: '#0f766e',
  turquoise: '#14b8a6',
  aqua: '#22b8cf',
  cyan: '#0891b2',
  skyblue: '#4aa8e8',
  babyblue: '#a9d3f5',
  blue: '#1d4ed8',
  royalblue: '#2447c9',
  navy: '#14213d',
  navyblue: '#14213d',
  midnightblue: '#111a3a',
  indigo: '#3730a3',
  violet: '#7c3aed',
  purple: '#6d28d9',
  plum: '#7a2e6e',
  lavender: '#c9b8f0',
  lilac: '#cdb4e8',
  magenta: '#c026d3',
  pink: '#e64980',
  hotpink: '#e8358c',
  rose: '#e05780',
};

/** Hand-picked answers for the combinations people actually say. */
const TUNED = {
  darkblue: '#12306b',
  lightblue: '#a9d0f5',
  darkgreen: '#1c4b2f',
  lightgreen: '#b4e3c0',
  darkred: '#7f1d1d',
  lightred: '#f2a3a3',
  darkgrey: '#374151',
  darkgray: '#374151',
  lightgrey: '#e3e5e8',
  lightgray: '#e3e5e8',
  lightyellow: '#fdeeb0',
  lightpink: '#f8c6d6',
  lightpurple: '#d6c6f5',
  darkpurple: '#3b1a78',
  lightorange: '#f9c48c',
  darkorange: '#b9470a',
  lightbrown: '#b08a66',
  darkbrown: '#3e2a1c',
  offwhite: '#f7f4ec',
};

const MODIFIERS = ['dark', 'deep', 'light', 'pale', 'bright'];

const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));

function toRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => clamp(v).toString(16).padStart(2, '0')).join('');
}

/** Blend `hex` toward `other` by `amount` (0 keeps hex, 1 gives other). */
export function mix(hex, other, amount) {
  const a = toRgb(hex);
  const b = toRgb(other);
  return toHex(a.map((v, i) => v + (b[i] - v) * amount));
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex) {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const DARK_INK = '#14161a';

/** Which text reads best on this background: 'light' (white text) or 'dark'. */
export function inkFor(hex) {
  const l = luminance(hex);
  const withWhite = 1.05 / (l + 0.05);
  const withDark = (l + 0.05) / (luminance(DARK_INK) + 0.05);
  return withWhite >= withDark ? 'light' : 'dark';
}

function saturate(hex, amount) {
  const [r, g, b] = toRgb(hex);
  const mean = (r + g + b) / 3;
  return toHex([r, g, b].map((v) => mean + (v - mean) * (1 + amount)));
}

function modify(hex, modifier) {
  switch (modifier) {
    case 'dark':
      return mix(hex, '#000000', 0.42);
    case 'deep':
      return saturate(mix(hex, '#000000', 0.3), 0.1);
    case 'light':
      return mix(hex, '#ffffff', 0.58);
    case 'pale':
      return mix(hex, '#ffffff', 0.74);
    case 'bright':
      return saturate(mix(hex, '#ffffff', 0.1), 0.3);
    default:
      return hex;
  }
}

const UNKNOWN = 'I do not know that colour. Try blue, dark green, black, or a hex code.';

/**
 * @param {string} input  "blue", "Dark Green", "light-grey", "#abc", "#102030", "rgb(16, 32, 48)"
 * @returns {{ok: true, color: string, ink: 'light'|'dark'} | {ok: false, message: string}}
 */
export function parseColor(input) {
  const raw = String(input ?? '').trim().toLowerCase();
  if (!raw) return { ok: false, message: UNKNOWN };
  const done = (color) => ({ ok: true, color, ink: inkFor(color) });

  const hex = /^#?([0-9a-f]{6})$/.exec(raw);
  if (hex && (raw.startsWith('#') || /\d/.test(hex[1]))) return done('#' + hex[1]);
  const short = /^#([0-9a-f]{3})$/.exec(raw);
  if (short) return done('#' + [...short[1]].map((c) => c + c).join(''));
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/.exec(raw);
  if (rgb && rgb.slice(1).every((v) => Number(v) <= 255)) return done(toHex(rgb.slice(1).map(Number)));

  // "a nice dark blue colour" -> "darkblue"
  let words = raw
    .replace(/[^a-z\s-]/g, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !['a', 'an', 'the', 'colour', 'color', 'coloured', 'colored', 'shade', 'of', 'nice', 'solid', 'plain', 'kind', 'sort', 'very', 'really', 'quite', 'background'].includes(word));
  if (!words.length) return { ok: false, message: UNKNOWN };
  words = words.map((word) => (word === 'darker' ? 'dark' : word === 'lighter' ? 'light' : word));
  let key = words.join('');

  if (TUNED[key]) return done(TUNED[key]);
  if (NAMES[key]) return done(NAMES[key]);
  const applied = [];
  for (let guard = 0; guard < 2; guard += 1) {
    const modifier = MODIFIERS.find((m) => key.startsWith(m) && key.length > m.length);
    if (!modifier) break;
    applied.push(modifier);
    key = key.slice(modifier.length);
    if (applied.length === 1 && TUNED[modifier + key]) return done(TUNED[modifier + key]);
    if (NAMES[key]) {
      let color = NAMES[key];
      for (const m of applied.reverse()) color = modify(color, m);
      return done(color);
    }
  }
  // "bluish", "greenish"
  const ish = /^(.+?)(?:ish|y)$/.exec(key);
  if (ish && NAMES[ish[1]]) return done(NAMES[ish[1]]);
  return { ok: false, message: UNKNOWN };
}

/** The colour names parseColor understands (for tests and help text). */
export const COLOR_NAMES = Object.keys(NAMES);
