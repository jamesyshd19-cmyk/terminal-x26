// Data for comparison slides. Every number shown on a slide comes from here.
// Rates are always computed from summed counts within a group, never by
// averaging row rates.

import { readFileSync } from "node:fs";
import { basename } from "node:path";

const HEADLINE_MAX = 70;

/** Lowercase and drop spaces, hyphens, underscores and apostrophes. */
function norm(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\s\-_'’`]/g, "");
}

function words(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .split(/[^a-z0-9%]+/)
    .filter(Boolean);
}

// ---------------------------------------------------------------- CSV

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  let i = 0;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  const endCell = () => {
    row.push(cell.trim());
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (row.some((c) => c !== "")) rows.push(row);
    row = [];
  };
  for (; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") endCell();
    else if (ch === "\n") endRow();
    else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      endRow();
    } else cell += ch;
  }
  if (cell !== "" || row.length) endRow();
  return rows;
}

const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const GROUPED_NUMBER = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/;

function toNumber(cell) {
  if (PLAIN_NUMBER.test(cell)) return Number(cell);
  if (GROUPED_NUMBER.test(cell)) return Number(cell.replace(/,/g, ""));
  return null;
}

export function loadDataset(path) {
  const table = parseCsv(readFileSync(path, "utf8"));
  const header = table[0] ?? [];
  const body = table.slice(1);
  const columns = header.map((name, c) => {
    const cells = body.map((r) => r[c] ?? "").filter((v) => v !== "");
    if (cells.length > 0 && cells.every((v) => toNumber(v) !== null)) return { name, type: "number" };
    return { name, type: "category", values: [...new Set(cells)] };
  });
  const rows = body.map((r) => {
    const out = {};
    columns.forEach((col, c) => {
      const raw = r[c] ?? "";
      out[col.name] = col.type === "number" ? (raw === "" ? null : toNumber(raw)) : raw;
    });
    return out;
  });
  const name = basename(path);
  return { name, sourceTitle: name, columns, rows };
}

// ---------------------------------------------------------------- fields

const METRICS = {
  registrations: {
    label: "Registrations", unit: "count", needs: ["registrations"],
    noun: ["registration", "registrations"], calc: "sum of registrations",
  },
  check_ins: {
    label: "Check-ins", unit: "count", needs: ["check_ins"],
    noun: ["check-in", "check-ins"], calc: "sum of check-ins",
  },
  no_shows: {
    label: "No-shows", unit: "count", needs: ["registrations", "check_ins"],
    noun: ["no-show", "no-shows"], calc: "registrations − check-ins",
  },
  no_show_rate: {
    label: "No-show rate", unit: "percent", needs: ["registrations", "check_ins"],
    noun: ["no-show rate", "no-show rate"], tieNoun: "no-shows", verb: "miss more",
    calc: "no-shows ÷ registrations",
  },
  check_in_rate: {
    label: "Check-in rate", unit: "percent", needs: ["registrations", "check_ins"],
    noun: ["check-in rate", "check-in rate"], tieNoun: "check-ins", verb: "show up more",
    calc: "check-ins ÷ registrations",
  },
};

const METRIC_ALIASES = {
  no_shows: [
    "noshows", "noshow", "missed", "absent", "absences", "didntshow", "didnotshow", "didntshowup", "didnotshowup",
    "noshowed", "nonattendance", "nonattendees", "skipped",
  ],
  no_show_rate: [
    "noshowrate", "noshowsrate", "missedrate", "absentrate", "percentnoshows", "percentnoshow",
    "noshowpercent", "noshowspercent", "noshowpercentage", "noshowspercentage", "percentageofnoshows",
    "percentofnoshows", "percentagenoshows", "percentmissed",
  ],
  check_ins: [
    "checkins", "checkin", "checkedin", "attendance", "attended", "attendees", "showedup", "showed",
    "attend", "showup", "showsup", "turnedup", "turnup",
  ],
  check_in_rate: [
    "attendancerate", "checkinrate", "checkinsrate", "checkedinrate", "turnout", "turnoutrate",
    "showuprate", "showrate", "percentcheckedin", "percentattended",
  ],
  registrations: ["registrations", "registration", "registered", "signups", "signup", "signedup", "regs"],
};

const METRIC_LOOKUP = new Map();
for (const [metric, aliases] of Object.entries(METRIC_ALIASES)) {
  METRIC_LOOKUP.set(norm(metric), metric);
  for (const a of aliases) METRIC_LOOKUP.set(a, metric);
}

const GROUP_ALIASES = {
  ticket_type: ["tickettype", "tickettypes", "tickets", "ticket", "type", "types", "freeandpaid", "freevspaid", "freeversuspaid", "freeorpaid"],
  day: ["day", "days", "date", "dates", "weekday", "weekdays", "daily"],
};
const NO_GROUP = new Set([
  "none", "total", "overall", "all", "everything", "nogroup", "nogrouping", "nobreakdown", "overalltotal",
  "alltogether", "altogether", "together", "combined", "intotal",
]);
// Words that carry no meaning inside a group phrase such as "for each day of the week".
const GROUP_STOP = new Set([
  "by", "per", "each", "every", "for", "group", "grouped", "split", "broken", "down", "breakdown", "across",
  "the", "of", "a", "an", "and", "or", "vs", "versus", "v", "against", "compare", "compared", "comparing",
  "between", "to", "with", "week", "both", "two", "on", "in", "kind", "kinds", "holders", "people",
]);
// A group named inside a metric phrase follows one of these words.
const GROUP_MARKERS = new Set(["by", "per", "across", "each", "every"]);
const NO_FILTER = new Set(["", "all", "alldays", "everything", "bothdays", "none", "nofilter", "nofilters", "any", "everyone"]);
const COUNT_WORDS = new Set(["count", "counts", "number", "numbers", "total", "totals"]);
const FILLER_WORDS = new Set(["of", "the", "a", "an", "how", "many", "by", "per", "for", "in", "who", "people", "that", "were", "was"]);
const RATE_WORDS = new Set(["rate", "rates", "percent", "percentage", "percentages", "pct", "share", "proportion", "fraction", "ratio"]);
const NEGATIONS = new Set(["not", "didnt", "never", "dont", "doesnt", "wasnt", "werent", "havent", "hasnt", "failed"]);
const RATE_OF = { no_shows: "no_show_rate", check_ins: "check_in_rate" };
const NEGATED = { check_ins: "no_shows", check_in_rate: "no_show_rate" };
// When a phrase names several metrics, the others are usually context
// ("share of registrations that checked in"), so the first of these wins.
const METRIC_PRIORITY = ["no_show_rate", "no_shows", "check_in_rate", "check_ins", "registrations"];
const METRIC_WINDOW = 5;
// Words allowed around a metric in a longer phrase. Anything else left over
// ("revenue", "age", "price") means the question is about something absent.
const METRIC_STOP = new Set([
  ...FILLER_WORDS, ...COUNT_WORDS, ...RATE_WORDS,
  "on", "at", "to", "from", "with", "and", "or", "vs", "versus", "v", "than", "which", "what", "whats", "is", "are",
  "be", "been", "do", "does", "did", "has", "have", "had", "much", "person", "persons", "folks", "guests", "them",
  "they", "their", "we", "our", "us", "it", "its", "this", "these", "those", "there", "show", "me", "tell", "give",
  "get", "got", "see", "display", "chart", "graph", "plot", "compare", "compared", "comparing", "comparison",
  "between", "against", "each", "every", "across", "all", "both", "whole", "entire", "overall", "average", "avg",
  "out", "up", "actually", "event", "weekend", "data", "file", "figure", "figures", "breakdown", "split", "broken",
  "down", "grouped", "group", "as", "can", "you", "could", "please", "i", "want", "would", "like", "know", "about",
  "among", "only", "just", "during", "over", "holders", "holder", "bought", "buyers",
]);

function countColumn(dataset, key) {
  return dataset.columns.find((c) => c.type === "number" && norm(c.name) === norm(key))?.name ?? null;
}

function categoryColumns(dataset) {
  return dataset.columns.filter((c) => c.type === "category");
}

function availableMetrics(dataset) {
  return Object.keys(METRICS).filter((m) => METRICS[m].needs.every((k) => countColumn(dataset, k)));
}

export function describeFields(dataset) {
  const values = {};
  for (const col of categoryColumns(dataset)) values[col.name] = [...col.values];
  return { metrics: availableMetrics(dataset), groups: Object.keys(values), values };
}

// ---------------------------------------------------------------- resolving

/** A token that is exactly one category value, or its plural ("Saturdays"). */
function valueToken(cats, token) {
  for (const col of cats) {
    for (const value of col.values) {
      const key = norm(value);
      if (key === token || `${key}s` === token) return { column: col.name, value };
    }
  }
  return null;
}

/**
 * Find a metric inside a longer phrase such as "share of registrations that
 * checked in by ticket type". Returns the metric (or null), plus any group and
 * filter values the phrase names.
 */
function scanMetric(dataset, text) {
  const cats = categoryColumns(dataset);
  const tokens = words(String(text).replace(/%/g, " percent "));
  const none = { metric: null, group: null, filters: [] };

  // "… by ticket type": take the group from the tail and leave the rest.
  let pool = tokens;
  let group = null;
  for (let i = 0; i < tokens.length && !group; i++) {
    if (!GROUP_MARKERS.has(tokens[i])) continue;
    const tail = tokens.slice(i + 1);
    const lengths = tail.map((_, k) => tail.length - k);
    // Prefer a tail that leaves values such as "on Saturday" free to act as filters.
    const plain = lengths.filter((len) => !tail.slice(0, len).some((t) => valueToken(cats, t)));
    for (const len of [...plain, ...lengths]) {
      const found = resolveGroup(dataset, tail.slice(0, len).join(" "));
      if (!found) continue;
      group = found;
      pool = [...tokens.slice(0, i), ...tail.slice(len)];
      break;
    }
  }

  // Every known alias that appears as whole words; drop ones inside a longer match.
  const all = [];
  for (let i = 0; i < pool.length; i++) {
    for (let len = Math.min(METRIC_WINDOW, pool.length - i); len >= 1; len--) {
      const metric = METRIC_LOOKUP.get(pool.slice(i, i + len).join(""));
      if (metric) all.push({ start: i, end: i + len, metric });
    }
  }
  const matches = all.filter(
    (a) => !all.some((b) => b !== a && b.start <= a.start && a.end <= b.end && b.end - b.start > a.end - a.start),
  );
  if (matches.length === 0) return none;

  // "did not attend", "never checked in", "failed to show up" are no-shows.
  const used = new Set();
  for (const m of matches) {
    if (!NEGATED[m.metric]) continue;
    let at = m.start - 1;
    if (at >= 1 && ["to", "actually", "really", "even"].includes(pool[at])) at--;
    if (at >= 0 && NEGATIONS.has(pool[at])) {
      m.metric = NEGATED[m.metric];
      used.add(at);
    }
  }

  const covered = new Set();
  for (const m of matches) for (let i = m.start; i < m.end; i++) covered.add(i);
  const filters = [];
  const rest = [];
  for (let i = 0; i < pool.length; i++) {
    if (covered.has(i) || used.has(i)) continue;
    const token = pool[i];
    // A negation that is not about attendance ("not on Saturday") cannot be answered.
    if (NEGATIONS.has(token)) return none;
    if (METRIC_STOP.has(token)) continue;
    const hit = valueToken(cats, token);
    if (hit) filters.push(hit);
    else rest.push(token);
  }
  if (rest.length) {
    const found = resolveGroup(dataset, rest.join(" "));
    if (!found) return none;
    group ??= found;
  }
  // "Saturday vs Sunday registrations" compares the days.
  if (!group) {
    for (const col of cats) {
      if (new Set(filters.filter((f) => f.column === col.name).map((f) => f.value)).size > 1) group = col.name;
    }
  }

  // "check-ins per registration" is a rate as much as "share of …" is.
  const wantsRate = pool.some(
    (t, i) => RATE_WORDS.has(t) || (t === "per" && METRIC_LOOKUP.get(pool[i + 1] ?? "") === "registrations"),
  );
  const found = new Set(matches.map((m) => (wantsRate ? RATE_OF[m.metric] ?? m.metric : m.metric)));
  const metric = METRIC_PRIORITY.find((m) => found.has(m)) ?? null;
  // A percentage of something that has no rate here ("share of registrations") is absent.
  if (wantsRate && metric && METRICS[metric].unit !== "percent") return none;
  return { metric, group, filters: filters.map((f) => f.value) };
}

/**
 * `exact` marks a canonical key, which is used as is. `group` and `filters`
 * are what a longer phrase said about grouping and filtering, if anything.
 */
function resolveMetric(dataset, text) {
  const out = { metric: null, explicitCount: false, exact: false, group: null, filters: [] };
  if (text == null || String(text).trim() === "") return { ...out, metric: "no_show_rate" };
  const raw = String(text).trim();
  if (Object.hasOwn(METRICS, raw)) return { ...out, metric: raw, exact: true };
  const direct = METRIC_LOOKUP.get(norm(raw));
  const tokens = words(raw);
  const explicitCount =
    tokens.some((t) => COUNT_WORDS.has(t)) || tokens.some((t, i) => t === "how" && tokens[i + 1] === "many");
  if (direct) return { ...out, metric: direct, explicitCount };
  const core = tokens.filter((t) => !COUNT_WORDS.has(t) && !FILLER_WORDS.has(t)).join("");
  const metric = METRIC_LOOKUP.get(core) ?? METRIC_LOOKUP.get(core.replace(/%/g, "percent")) ?? null;
  if (metric) return { ...out, metric, explicitCount };
  return { ...out, explicitCount, ...scanMetric(dataset, raw) };
}

function groupColumn(cats, key) {
  const exact = cats.find((c) => norm(c.name) === key);
  if (exact) return exact.name;
  for (const [column, aliases] of Object.entries(GROUP_ALIASES)) {
    if (aliases.includes(key) && cats.some((c) => c.name === column)) return column;
  }
  return null;
}

/** Returns a category column name, "none", or null when nothing matches. */
function resolveGroup(dataset, text) {
  const cats = categoryColumns(dataset);
  if (text == null || String(text).trim() === "") {
    return (cats.find((c) => c.name === "ticket_type") ?? cats[0])?.name ?? "none";
  }
  const tries = [norm(text), norm(String(text).replace(/^\s*(group(ed)?\s+)?(by|per)\s+/i, ""))];
  for (const key of tries) {
    if (NO_GROUP.has(key)) return "none";
    const column = groupColumn(cats, key);
    if (column) return column;
  }

  // A phrase: "each day", "free vs paid tickets", "Saturday and Sunday". Every
  // word must name the same column, by its name or by its values.
  const tokens = words(text).filter((t) => !GROUP_STOP.has(t));
  if (tokens.length === 0) return null;
  if (NO_GROUP.has(tokens.join(""))) return "none";
  const columns = new Set();
  const values = new Set();
  let named = false;
  for (let i = 0; i < tokens.length; ) {
    let step = 0;
    for (let len = Math.min(3, tokens.length - i); len >= 1 && !step; len--) {
      const slice = tokens.slice(i, i + len);
      const column = groupColumn(cats, slice.join(""));
      const hit = column ? null : len === 1 ? matchValue(cats, slice[0]) : valueToken(cats, slice.join(""));
      if (!column && !hit) continue;
      columns.add(column ?? hit.column);
      if (column) named = true;
      else values.add(hit.value);
      step = len;
    }
    if (!step) return null;
    i += step;
  }
  if (columns.size !== 1) return null;
  // One value alone ("Saturday") is a filter, not a group.
  if (!named && values.size < 2) return null;
  return [...columns][0];
}

const FILTER_PREFIXES = ["only", "just", "on", "for", "the"];
const FILTER_SUFFIXES = ["only", "tickets", "ticket", "registrations", "attendees", "holders", "people", "s"];

function variants(key) {
  const seen = new Set([key]);
  const queue = [key];
  while (queue.length) {
    const k = queue.pop();
    const next = [];
    for (const p of FILTER_PREFIXES) if (k.startsWith(p) && k.length > p.length) next.push(k.slice(p.length));
    for (const s of FILTER_SUFFIXES) if (k.endsWith(s) && k.length > s.length) next.push(k.slice(0, -s.length));
    for (const n of next) {
      if (!seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return [...seen];
}

/** Match one filter word to a {column, value}, or null. */
function matchValue(columns, word) {
  const keys = variants(norm(word));
  const pairs = columns.flatMap((c) => c.values.map((value) => ({ column: c.name, value, key: norm(value) })));
  for (const k of keys) {
    const hit = pairs.find((p) => p.key === k);
    if (hit) return hit;
  }
  // Abbreviations such as "sat" and "sun": a unique prefix of at least three letters.
  for (const k of keys) {
    if (k.length < 3) continue;
    const hits = pairs.filter((p) => p.key.startsWith(k));
    if (hits.length === 1) return hits[0];
  }
  return null;
}

// Words that carry no meaning inside a filter phrase such as "only the paid ticket holders".
const FILTER_STOP = new Set([
  "only", "just", "and", "or", "on", "for", "the", "tickets", "ticket", "holders", "holder", "vs", "versus", "v",
  "with", "in", "of", "a", "an", "at", "during", "from", "to", "type", "types", "day", "days", "people",
  "attendees", "registrations", "registrants", "both", "all", "whole", "entire", "event", "every", "each", "either",
  "any", "is", "are", "was", "were", "equals", "who", "that", "those", "them", "data", "results", "numbers", "buyers",
]);
const WEEKEND_DAYS = new Set(["saturday", "sunday"]);

/**
 * Match a filter phrase against the given columns. Returns `{ hits }`, or
 * `{ unknown }` naming the first word that is neither a value nor filler.
 */
function matchPhrase(columns, text) {
  const whole = matchValue(columns, text);
  if (whole) return { hits: [whole] };
  const hits = [];
  for (const token of String(text).split(/[^A-Za-z0-9'’`%]+/).filter(Boolean)) {
    const key = norm(token);
    if (key === "" || FILTER_STOP.has(key)) continue;
    if (key === "weekend" || key === "weekends") {
      // "The weekend" narrows nothing, but only when the file holds nothing but weekend days.
      for (const col of columns.filter((c) => c.values.some((v) => WEEKEND_DAYS.has(norm(v))))) {
        if (!col.values.every((v) => WEEKEND_DAYS.has(norm(v)))) return { unknown: token };
      }
      continue;
    }
    const hit = matchValue(columns, token);
    if (!hit) return { unknown: token };
    hits.push(hit);
  }
  return { hits };
}

function resolveFilters(dataset, filters) {
  const cats = categoryColumns(dataset);
  const allValues = cats.flatMap((c) => c.values);
  const picked = new Map(); // column → Set of values
  const add = (hit) => {
    if (!picked.has(hit.column)) picked.set(hit.column, new Set());
    picked.get(hit.column).add(hit.value);
  };
  const unknown = (word, values) => ({
    ok: false,
    message: `"${word}" is not in this file. Available values: ${values.join(", ")}.`,
  });
  // Each of these returns a failure result, or null when the input was understood.
  const addPhrase = (col, text) => {
    const found = matchPhrase(col ? [col] : cats, text);
    if (found.unknown) return unknown(found.unknown, col ? col.values : allValues);
    found.hits.forEach(add);
    return null;
  };
  const addText = (raw) => {
    const text = String(raw ?? "").trim();
    if (NO_FILTER.has(norm(text))) return null;
    const hit = matchValue(cats, text);
    if (hit) {
      add(hit);
      return null;
    }
    // "Saturday, paid tickets" and "day: Saturday; ticket type: free".
    for (const piece of text.split(/[,;]/)) {
      const part = piece.trim();
      if (NO_FILTER.has(norm(part))) continue;
      const pair = part.match(/^([^:=]+)[:=](.+)$/);
      const column = pair ? resolveGroup(dataset, pair[1]) : null;
      const col = cats.find((c) => c.name === column);
      const failed = col ? addPhrase(col, pair[2]) : addPhrase(null, part);
      if (failed) return failed;
    }
    return null;
  };
  const addEntries = (object) => {
    for (const [key, raw] of Object.entries(object)) {
      const word = (Array.isArray(raw) ? raw.join(", ") : String(raw ?? "")).trim();
      if (NO_FILTER.has(norm(word))) continue;
      const column = resolveGroup(dataset, key);
      // An unrecognised key falls back to matching the value in any column.
      const failed = addPhrase(cats.find((c) => c.name === column), word);
      if (failed) return failed;
    }
    return null;
  };

  if (filters == null) return { ok: true, filters: {} };
  if (typeof filters === "string" || typeof filters === "number") filters = [filters];

  if (Array.isArray(filters)) {
    for (const raw of filters) {
      const failed = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? addEntries(raw) : addText(raw);
      if (failed) return failed;
    }
  } else if (typeof filters === "object") {
    const failed = addEntries(filters);
    if (failed) return failed;
  } else {
    return unknown(String(filters), allValues);
  }

  const out = {};
  for (const col of cats) {
    const set = picked.get(col.name);
    if (!set) continue;
    // Naming every value of a column ("Saturday" and "Sunday") is no filter at all.
    if (set.size >= col.values.length) continue;
    out[col.name] = [...set].at(-1);
  }
  return { ok: true, filters: out };
}

// ---------------------------------------------------------------- computing

function sums(dataset, rows) {
  const regCol = countColumn(dataset, "registrations");
  const chkCol = countColumn(dataset, "check_ins");
  let reg = 0;
  let chk = 0;
  for (const r of rows) {
    if (regCol) reg += r[regCol] ?? 0;
    if (chkCol) chk += r[chkCol] ?? 0;
  }
  return { reg, chk, rows: rows.length };
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function formatCount(n) {
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function makeBar(label, metric, s) {
  if (METRICS[metric].unit === "percent") {
    const numerator = metric === "no_show_rate" ? s.reg - s.chk : s.chk;
    if (!(s.reg > 0)) {
      return { label, value: null, numerator, denominator: s.reg, display: "No registrations" };
    }
    const value = round1((numerator / s.reg) * 100);
    return { label, value, numerator, denominator: s.reg, display: `${value}%` };
  }
  const value = metric === "registrations" ? s.reg : metric === "check_ins" ? s.chk : s.reg - s.chk;
  return { label, value, numerator: value, denominator: null, display: formatCount(value) };
}

/** One entry per group, in the dataset's first-appearance order. */
function computeBars(dataset, metric, groupBy, filters) {
  const rows = dataset.rows.filter((r) => Object.entries(filters).every(([c, v]) => r[c] === v));
  if (groupBy === "none") {
    const s = sums(dataset, rows);
    return [{ bar: makeBar("All", metric, s), sums: s }];
  }
  const col = dataset.columns.find((c) => c.name === groupBy);
  return col.values.map((label) => {
    const s = sums(dataset, rows.filter((r) => r[groupBy] === label));
    return { bar: makeBar(label, metric, s), sums: s };
  });
}

function niceMax(max) {
  if (!(max > 0)) return 1;
  const exp = Math.floor(Math.log10(max));
  for (const m of [1, 2, 2.5, 5, 10]) {
    const candidate = Number((m * 10 ** exp).toPrecision(12));
    if (candidate >= max) return candidate;
  }
  return 10 ** (exp + 1);
}

// ---------------------------------------------------------------- wording

function clamp(text) {
  return text.length <= HEADLINE_MAX ? text : `${text.slice(0, HEADLINE_MAX - 1).trimEnd()}…`;
}

function lowerFirst(text) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function filterLabel(filters, skipColumn) {
  return Object.entries(filters)
    .filter(([column]) => column !== skipColumn)
    .map(([column, value]) => (column === "ticket_type" ? `${value} tickets` : value))
    .join(", ");
}

function buildHeadline({ metric, groupBy, entries, filters }) {
  const def = METRICS[metric];
  const percent = def.unit === "percent";
  const tickets = groupBy === "ticket_type";
  const prefix = filterLabel(filters, groupBy);
  const noun = (bar) => (percent ? def.noun[1] : def.noun[bar.value === 1 ? 0 : 1]);
  const tieNoun = (bar) => def.tieNoun ?? noun(bar);
  // A label opens the sentence ("Saturday: 48 …"); a filter goes in front of it.
  const labelled = (text) => clamp(prefix ? `${prefix} · ${text}` : text);
  // A plain sentence takes the filter as "Saturday: free tickets miss more, …".
  const sentence = (text) => clamp(prefix ? `${prefix}: ${text}` : text);
  const nameOf = (bar) => (tickets ? bar.label.toLowerCase() : bar.label);

  // Groups the filter removed entirely are drawn as empty bars but not talked about.
  const live = entries.filter((e) => e.sums.rows > 0);
  const empty = live.filter((e) => e.bar.value === null);
  const full = live.filter((e) => e.bar.value !== null);

  const single = (e) => {
    const b = e.bar;
    let text;
    if (percent) text = `${b.display} ${noun(b)} (${formatCount(b.numerator)} of ${formatCount(b.denominator)})`;
    else if (metric === "registrations") text = `${b.display} ${noun(b)}`;
    else text = `${b.display} ${noun(b)} of ${formatCount(e.sums.reg)} registrations`;
    const lead = [prefix, b.label === "All" && groupBy === "none" ? "" : b.label].filter(Boolean).join(" · ");
    return clamp(lead ? `${lead}: ${text}` : text);
  };

  if (full.length === 0) return labelled("No registrations");
  if (empty.length > 0) {
    const who = empty.map((e) => e.bar.label).join(" or ");
    const rest = full.length === 1 ? ` · ${full[0].bar.label}: ${full[0].bar.display} ${noun(full[0].bar)}` : "";
    const long = labelled(`No registrations for ${who}${rest}`);
    return long.length <= HEADLINE_MAX && !long.endsWith("…") ? long : labelled(`No registrations for ${who}`);
  }
  if (full.length === 1) return single(full[0]);

  const bars = full.map((e) => e.bar);
  if (bars.length === 2) {
    const [a, b] = bars;
    if (a.value === b.value) {
      const names = `${a.label} and ${nameOf(b)}`;
      return sentence(`${prefix && tickets ? lowerFirst(names) : names} tie at ${a.display} ${tieNoun(a)}`);
    }
    const [big, small] = a.value > b.value ? [a, b] : [b, a];
    if (tickets && percent) {
      return prefix
        ? sentence(`${big.label.toLowerCase()} tickets ${def.verb}, ${big.display} vs ${small.display} for ${nameOf(small)}`)
        : sentence(`${big.label} tickets ${def.verb}: ${big.display} vs ${small.display} for ${nameOf(small)}`);
    }
    const prep = groupBy === "day" ? "on" : "for";
    return labelled(`${big.label}: ${big.display} ${noun(big)} vs ${small.display} ${prep} ${nameOf(small)}`);
  }

  if (bars.every((b) => b.value === bars[0].value)) {
    return sentence(`${prefix ? "all" : "All"} ${bars.length} tie at ${bars[0].display} ${tieNoun(bars[0])}`);
  }
  const top = bars.reduce((m, b) => (b.value > m.value ? b : m));
  return labelled(`${top.label} is highest: ${top.display} ${noun(top)}`);
}

function buildSource(dataset, metric, filters) {
  const picked = Object.values(filters);
  const scope = picked.length
    ? `${picked.join(", ")} only`
    : dataset.columns.some((c) => c.name === "day") ? "all days" : "all rows";
  return `${dataset.sourceTitle ?? dataset.name} · ${scope} · ${METRICS[metric].calc}`;
}

// ---------------------------------------------------------------- query

export function queryData(dataset, { metric: metricText, groupBy: groupText, filters: filterInput } = {}) {
  const fields = describeFields(dataset);
  const metricList = fields.metrics.join(", ");

  const asked = resolveMetric(dataset, metricText);
  let { metric } = asked;
  if (!metric || !fields.metrics.includes(metric)) {
    const wanted = metricText == null || String(metricText).trim() === "" ? metric : String(metricText).trim();
    return { ok: false, message: `"${wanted}" is not in this file. Available metrics: ${metricList}.` };
  }

  // A group or filter named inside the metric phrase applies only when none was given.
  const noGroupGiven = groupText == null || String(groupText).trim() === "";
  const groupBy = noGroupGiven && asked.group ? asked.group : resolveGroup(dataset, groupText);
  if (!groupBy) {
    const groups = [...fields.groups, "none"].join(", ");
    return { ok: false, message: `Can't group by "${String(groupText).trim()}". Available groups: ${groups}.` };
  }

  const noFiltersGiven =
    filterInput == null ||
    (typeof filterInput === "string" && filterInput.trim() === "") ||
    (typeof filterInput === "object" && Object.keys(filterInput).length === 0);
  const resolvedFilters = resolveFilters(dataset, noFiltersGiven && asked.filters.length ? asked.filters : filterInput);
  if (!resolvedFilters.ok) return resolvedFilters;
  const filters = resolvedFilters.filters;

  // Raw no-show counts across groups of different size mislead, so a bare
  // "no-shows" comparison becomes the rate unless a count was asked for. The
  // canonical key `no_shows` is taken as is, so a `resolved` object round-trips.
  if (
    metric === "no_shows" && !asked.exact && !asked.explicitCount && groupBy !== "none" && groupBy !== "day" &&
    fields.values[groupBy].length > 1 && fields.metrics.includes("no_show_rate")
  ) {
    metric = "no_show_rate";
  }

  const def = METRICS[metric];
  const entries = computeBars(dataset, metric, groupBy, filters);
  let domain = [0, 100];
  if (def.unit === "count") {
    // Scale from the unfiltered data so it stays put when a filter is applied.
    const unfiltered = computeBars(dataset, metric, groupBy, {}).map((e) => e.bar.value);
    domain = [0, niceMax(Math.max(0, ...unfiltered))];
  }

  return {
    ok: true,
    headline: buildHeadline({ metric, groupBy, entries, filters }),
    source: buildSource(dataset, metric, filters),
    chart: {
      metric,
      metricLabel: def.label,
      unit: def.unit,
      domain,
      bars: entries.map((e) => e.bar),
    },
    resolved: { metric, groupBy, filters },
  };
}
