import { isDeepStrictEqual } from 'node:util';

const limits = { title: 100, body: 480, example: 260, audience: 80 };
const allowedArguments = new Map([
  ['show_slide', Object.keys(limits)],
  ['format_text', ['phrase', 'mark', 'occurrence']],
  ['undo', []],
]);

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function rangesFor(slide, phrase) {
  const literal = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const word = '[\\p{L}\\p{N}\\p{M}_]';
  // Look ahead so overlapping occurrences can also be selected by number.
  const pattern = new RegExp(`(?<!${word})(?=(${literal})(?!${word}))`, 'giu');
  const matches = [];
  for (const field of ['title', 'body', 'example']) {
    for (const match of slide[field].matchAll(pattern)) {
      matches.push({ field, start: match.index, end: match.index + match[1].length });
    }
  }
  return matches;
}

export class Session {
  #frame = { revision: 0, slide: null, source: null };
  #history = [];
  #receipts = new Map();

  snapshot() {
    return structuredClone(this.#frame);
  }

  #result(status, message) {
    return { ok: status === 'applied', status, ...(message && { message }), snapshot: this.snapshot() };
  }

  apply(envelope) {
    if (!record(envelope) || typeof envelope.actionId !== 'string' || !envelope.actionId.trim()) {
      return this.#result('failed', 'A nonempty actionId is required.');
    }
    const prior = this.#receipts.get(envelope.actionId);
    if (prior) {
      return isDeepStrictEqual(envelope, prior.envelope)
        ? structuredClone(prior.result)
        : this.#result('failed', 'This actionId belongs to a different request.');
    }
    const result = this.#applyNew(envelope);
    this.#receipts.set(envelope.actionId, { envelope: structuredClone(envelope), result: structuredClone(result) });
    return result;
  }

  #applyNew({ tool, arguments: args, expectedRevision, source }) {
    const keys = allowedArguments.get(tool);
    if (!keys || !record(args) || Object.keys(args).some(key => !keys.includes(key))) {
      return this.#result('failed', 'Unknown tool or invalid arguments.');
    }
    if (!['manual', 'voiceos'].includes(source)) {
      return this.#result('failed', 'Invalid action source.');
    }
    if (expectedRevision !== undefined) {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        return this.#result('failed', 'expectedRevision must be a nonnegative integer.');
      }
      if (expectedRevision !== this.#frame.revision) {
        return this.#result('stale', 'The slide changed. Check the current revision.');
      }
    }

    if (tool === 'undo') {
      if (!this.#history.length) return this.#result('held', 'There is no earlier edit to undo.');
      this.#frame = { revision: this.#frame.revision + 1, slide: this.#history.pop(), source };
      return this.#result('applied');
    }

    if (tool === 'show_slide') {
      for (const [field, limit] of Object.entries(limits)) {
        const value = args[field];
        if (field === 'example' && value === undefined) continue;
        if (typeof value !== 'string' || Array.from(value).length > limit || (field !== 'example' && !value.trim())) {
          return this.#result('failed', `Invalid ${field}. Maximum length is ${limit} characters.`);
        }
      }
      return this.#publish({ ...args, example: args.example ?? '', marks: [] }, source);
    }

    const { phrase, mark, occurrence } = args;
    if (typeof phrase !== 'string' || !phrase.trim() || !['highlight', 'bold'].includes(mark)) {
      return this.#result('failed', 'Provide a literal phrase and a highlight or bold mark.');
    }
    if (occurrence !== undefined && (!Number.isSafeInteger(occurrence) || occurrence < 1)) {
      return this.#result('failed', 'Occurrence must be a positive integer.');
    }
    const slide = this.#frame.slide;
    if (!slide) return this.#result('needs_clarification', 'Show a slide first.');
    // A phrase longer than every visible block cannot match.
    const matches = phrase.length > Math.max(slide.title.length, slide.body.length, slide.example.length)
      ? [] : rangesFor(slide, phrase);
    if (!matches.length) return this.#result('needs_clarification', 'That phrase does not appear on this slide.');
    if (occurrence === undefined && matches.length > 1) {
      return this.#result('needs_clarification', `Which of the ${matches.length} occurrences?`);
    }
    const selected = matches[(occurrence ?? 1) - 1];
    if (!selected) return this.#result('needs_clarification', `Choose an occurrence from 1 to ${matches.length}.`);
    const nextMark = { ...selected, mark };
    if (slide.marks.some(existing => isDeepStrictEqual(existing, nextMark))) {
      return this.#result('held', 'This phrase already has that mark.');
    }
    return this.#publish({ ...slide, marks: [...slide.marks, nextMark] }, source);
  }

  #publish(slide, source) {
    this.#history.push(this.#frame.slide);
    this.#frame = { revision: this.#frame.revision + 1, slide, source };
    return this.#result('applied');
  }
}
