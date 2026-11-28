import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPhrase, applyMark, clearMark, splitSentences } from '../server/textmarks.js';

const SENT = 'In 1998, the ump made the call.';

// ---------- findPhrase ----------

test('findPhrase: whole word with exact offsets', () => {
  assert.deepEqual(findPhrase(SENT, 'ump'), [{ start: 13, end: 16 }]);
  assert.equal(SENT.slice(13, 16), 'ump');
});

test('findPhrase: digits', () => {
  assert.deepEqual(findPhrase(SENT, '1998'), [{ start: 3, end: 7 }]);
});

test('findPhrase: does not match inside other words', () => {
  assert.deepEqual(findPhrase('The jump and the umpire', 'ump'), []);
});

test('findPhrase: not adjacent to digits or non-ASCII letters', () => {
  assert.deepEqual(findPhrase('ump2 and 3ump and émp', 'ump'), []);
  assert.deepEqual(findPhrase('cafés café', 'café'), [{ start: 6, end: 10 }]);
  assert.deepEqual(findPhrase('éump', 'ump'), []);
});

test('findPhrase: curly-quoted phrase with trailing punctuation matches', () => {
  assert.deepEqual(findPhrase(SENT, '‘Ump.’'), [{ start: 13, end: 16 }]);
});

test('findPhrase: straight quotes, whitespace and punctuation stripped', () => {
  assert.deepEqual(findPhrase(SENT, ' "ump!" '), [{ start: 13, end: 16 }]);
  assert.deepEqual(findPhrase(SENT, "'the call.'"), [{ start: 22, end: 30 }]);
  assert.deepEqual(findPhrase(SENT, '“ump,”'), [{ start: 13, end: 16 }]);
});

test('findPhrase: case-insensitive', () => {
  assert.deepEqual(findPhrase(SENT, 'UMP'), [{ start: 13, end: 16 }]);
  assert.deepEqual(findPhrase('The UMP spoke', 'ump'), [{ start: 4, end: 7 }]);
});

test('findPhrase: two occurrences return two ranges in order', () => {
  assert.deepEqual(findPhrase('the ump saw the Ump', 'ump'), [
    { start: 4, end: 7 },
    { start: 16, end: 19 },
  ]);
});

test('findPhrase: two-word phrase across double spaces', () => {
  const text = 'made the  call today';
  assert.deepEqual(findPhrase(text, 'the call'), [{ start: 5, end: 14 }]);
  assert.equal(text.slice(5, 14), 'the  call');
});

test('findPhrase: phrase with extra whitespace matches single-spaced text, and newlines', () => {
  assert.deepEqual(findPhrase('made the call', 'the   call'), [{ start: 5, end: 13 }]);
  assert.deepEqual(findPhrase('made the\n call', 'the call'), [{ start: 5, end: 14 }]);
  assert.deepEqual(findPhrase('made the call', 'the\tcall'), [{ start: 5, end: 13 }]);
});

test('findPhrase: punctuation inside the phrase is kept', () => {
  const text = 'In 1998, the ump left.';
  assert.deepEqual(findPhrase(text, '1998, the'), [{ start: 3, end: 12 }]);
  assert.deepEqual(findPhrase('In 1998 the ump left.', '1998, the'), []);
});

test('findPhrase: regex special characters are literal', () => {
  const text = 'Compute (a+b) for $5 now.';
  assert.deepEqual(findPhrase(text, '(a+b)'), [{ start: 8, end: 13 }]);
  assert.deepEqual(findPhrase(text, '$5'), [{ start: 18, end: 20 }]);
  assert.deepEqual(findPhrase('aab and a.b', 'a+b'), []);
  assert.deepEqual(findPhrase('axb and a.b', 'a.b'), [{ start: 8, end: 11 }]);
  assert.deepEqual(findPhrase('it costs $50', '$5'), []);
  assert.deepEqual(findPhrase('a [x] b \\ c', '[x]'), [{ start: 2, end: 5 }]);
  assert.deepEqual(findPhrase('a well-known 50/50 fact', 'well-known'), [{ start: 2, end: 12 }]);
  assert.deepEqual(findPhrase('a well-known 50/50 fact', '50/50'), [{ start: 13, end: 18 }]);
  assert.deepEqual(findPhrase('x ^{a}|b* y', '^{a}|b*'), [{ start: 2, end: 9 }]);
});

test('findPhrase: empty phrase after stripping returns []', () => {
  assert.deepEqual(findPhrase(SENT, ''), []);
  assert.deepEqual(findPhrase(SENT, '   '), []);
  assert.deepEqual(findPhrase(SENT, '"."'), []);
  assert.deepEqual(findPhrase(SENT, '‘?!’'), []);
});

test('findPhrase: empty or non-string text returns []', () => {
  assert.deepEqual(findPhrase('', 'ump'), []);
  assert.deepEqual(findPhrase(undefined, 'ump'), []);
  assert.deepEqual(findPhrase(SENT, undefined), []);
});

test('findPhrase: matches are non-overlapping', () => {
  assert.deepEqual(findPhrase('go go go', 'go go'), [{ start: 0, end: 5 }]);
});

test('findPhrase: phrase at start and end of text', () => {
  assert.deepEqual(findPhrase('ump', 'ump'), [{ start: 0, end: 3 }]);
  assert.deepEqual(findPhrase('In 1998', 'in'), [{ start: 0, end: 2 }]);
});

// ---------- applyMark ----------

test('applyMark: adds a mark and does not mutate input', () => {
  const marks = [];
  const out = applyMark(marks, { start: 13, end: 16 }, 'highlight');
  assert.deepEqual(out, [{ start: 13, end: 16, kind: 'highlight' }]);
  assert.deepEqual(marks, []);
  assert.notEqual(out, marks);
});

test('applyMark: apply twice equals apply once', () => {
  const once = applyMark([], { start: 13, end: 16 }, 'highlight');
  const frozen = Object.freeze(once.map((m) => Object.freeze({ ...m })));
  const twice = applyMark(frozen, { start: 13, end: 16 }, 'highlight');
  assert.deepEqual(twice, once);
  assert.notEqual(twice, frozen);
});

test('applyMark: highlight + bold on the same range keeps both', () => {
  let marks = applyMark([], { start: 13, end: 16 }, 'highlight');
  marks = applyMark(marks, { start: 13, end: 16 }, 'bold');
  assert.deepEqual(marks, [
    { start: 13, end: 16, kind: 'bold' },
    { start: 13, end: 16, kind: 'highlight' },
  ]);
});

test('applyMark: merges overlapping ranges of the same kind', () => {
  const marks = applyMark([{ start: 0, end: 5, kind: 'bold' }], { start: 3, end: 9 }, 'bold');
  assert.deepEqual(marks, [{ start: 0, end: 9, kind: 'bold' }]);
});

test('applyMark: merges touching ranges of the same kind', () => {
  const marks = applyMark([{ start: 0, end: 5, kind: 'bold' }], { start: 5, end: 9 }, 'bold');
  assert.deepEqual(marks, [{ start: 0, end: 9, kind: 'bold' }]);
});

test('applyMark: a range bridging two marks merges all three', () => {
  const marks = applyMark(
    [
      { start: 0, end: 3, kind: 'highlight' },
      { start: 8, end: 12, kind: 'highlight' },
    ],
    { start: 2, end: 9 },
    'highlight',
  );
  assert.deepEqual(marks, [{ start: 0, end: 12, kind: 'highlight' }]);
});

test('applyMark: contained range is absorbed', () => {
  const marks = applyMark([{ start: 0, end: 10, kind: 'bold' }], { start: 3, end: 5 }, 'bold');
  assert.deepEqual(marks, [{ start: 0, end: 10, kind: 'bold' }]);
});

test('applyMark: does not merge with other kinds, leaves them untouched', () => {
  const marks = applyMark([{ start: 0, end: 5, kind: 'bold' }], { start: 3, end: 9 }, 'highlight');
  assert.deepEqual(marks, [
    { start: 0, end: 5, kind: 'bold' },
    { start: 3, end: 9, kind: 'highlight' },
  ]);
});

test('applyMark: disjoint ranges stay separate and sorted by start', () => {
  let marks = applyMark([], { start: 20, end: 25 }, 'highlight');
  marks = applyMark(marks, { start: 3, end: 7 }, 'highlight');
  marks = applyMark(marks, { start: 10, end: 12 }, 'bold');
  assert.deepEqual(marks, [
    { start: 3, end: 7, kind: 'highlight' },
    { start: 10, end: 12, kind: 'bold' },
    { start: 20, end: 25, kind: 'highlight' },
  ]);
});

test('applyMark: empty range is a no-op copy', () => {
  const marks = [{ start: 0, end: 5, kind: 'bold' }];
  const out = applyMark(marks, { start: 4, end: 4 }, 'bold');
  assert.deepEqual(out, marks);
  assert.notEqual(out, marks);
});

// ---------- clearMark ----------

test('clearMark: clearing highlight keeps bold', () => {
  let marks = applyMark([], { start: 13, end: 16 }, 'highlight');
  marks = applyMark(marks, { start: 13, end: 16 }, 'bold');
  const before = structuredClone(marks);
  const out = clearMark(marks, { start: 13, end: 16 }, 'highlight');
  assert.deepEqual(out, [{ start: 13, end: 16, kind: 'bold' }]);
  assert.deepEqual(marks, before);
});

test('clearMark: clearing the middle of a range leaves two pieces', () => {
  const out = clearMark([{ start: 0, end: 10, kind: 'highlight' }], { start: 3, end: 6 }, 'highlight');
  assert.deepEqual(out, [
    { start: 0, end: 3, kind: 'highlight' },
    { start: 6, end: 10, kind: 'highlight' },
  ]);
});

test('clearMark: partial overlap at either edge trims the mark', () => {
  assert.deepEqual(clearMark([{ start: 5, end: 10, kind: 'bold' }], { start: 0, end: 7 }, 'bold'), [
    { start: 7, end: 10, kind: 'bold' },
  ]);
  assert.deepEqual(clearMark([{ start: 5, end: 10, kind: 'bold' }], { start: 8, end: 20 }, 'bold'), [
    { start: 5, end: 8, kind: 'bold' },
  ]);
});

test('clearMark: range covering several marks removes them all', () => {
  const out = clearMark(
    [
      { start: 0, end: 3, kind: 'highlight' },
      { start: 5, end: 8, kind: 'highlight' },
      { start: 5, end: 8, kind: 'bold' },
      { start: 20, end: 22, kind: 'highlight' },
    ],
    { start: 0, end: 10 },
    'highlight',
  );
  assert.deepEqual(out, [
    { start: 5, end: 8, kind: 'bold' },
    { start: 20, end: 22, kind: 'highlight' },
  ]);
});

test('clearMark: non-overlapping or touching range changes nothing, returns new array', () => {
  const marks = [{ start: 5, end: 10, kind: 'bold' }];
  const out = clearMark(marks, { start: 10, end: 15 }, 'bold');
  assert.deepEqual(out, marks);
  assert.notEqual(out, marks);
  assert.deepEqual(clearMark(marks, { start: 0, end: 5 }, 'bold'), marks);
});

test('clearMark then applyMark restores the original', () => {
  const orig = [{ start: 0, end: 10, kind: 'highlight' }];
  const cleared = clearMark(orig, { start: 3, end: 6 }, 'highlight');
  assert.deepEqual(applyMark(cleared, { start: 3, end: 6 }, 'highlight'), orig);
});

// ---------- splitSentences ----------

const slices = (text) => splitSentences(text).map((r) => text.slice(r.start, r.end));

test('splitSentences: three sentences with exact offsets', () => {
  assert.deepEqual(splitSentences('One. Two! Three?'), [
    { start: 0, end: 4 },
    { start: 5, end: 9 },
    { start: 10, end: 16 },
  ]);
});

test('splitSentences: empty and whitespace-only text', () => {
  assert.deepEqual(splitSentences(''), []);
  assert.deepEqual(splitSentences('  \n\t '), []);
  assert.deepEqual(splitSentences(undefined), []);
});

test('splitSentences: no terminal punctuation is one trimmed sentence', () => {
  assert.deepEqual(splitSentences('  no punctuation here \n'), [{ start: 2, end: 21 }]);
});

test('splitSentences: ranges have no surrounding whitespace', () => {
  const text = '  First one.  \n Second one.   Third';
  assert.deepEqual(slices(text), ['First one.', 'Second one.', 'Third']);
});

test('splitSentences: does not split on e.g. / i.e.', () => {
  assert.deepEqual(slices('Use fruit, e.g. apples and pears. Then eat.'), [
    'Use fruit, e.g. apples and pears.',
    'Then eat.',
  ]);
  assert.deepEqual(slices('The ump, i.e. the umpire, called it. Done.'), [
    'The ump, i.e. the umpire, called it.',
    'Done.',
  ]);
});

test('splitSentences: does not split on Dr. / vs.', () => {
  assert.deepEqual(slices('Dr. Smith arrived. He sat.'), ['Dr. Smith arrived.', 'He sat.']);
  assert.deepEqual(slices('It was Reds vs. Blues today. Reds won.'), [
    'It was Reds vs. Blues today.',
    'Reds won.',
  ]);
});

test('splitSentences: does not split on decimals', () => {
  assert.deepEqual(slices('Sales rose 3.5 percent. Costs fell 0.25 points.'), [
    'Sales rose 3.5 percent.',
    'Costs fell 0.25 points.',
  ]);
  assert.deepEqual(splitSentences('It grew 3.5'), [{ start: 0, end: 11 }]);
});

test('splitSentences: closing quotes and brackets stay with the sentence', () => {
  assert.deepEqual(slices('He said “go.” Then left. (Really!) Yes.'), [
    'He said “go.”',
    'Then left.',
    '(Really!)',
    'Yes.',
  ]);
});

test('splitSentences: repeated terminators and ellipsis', () => {
  assert.deepEqual(slices('What?! No... Yes.'), ['What?!', 'No...', 'Yes.']);
});

test('splitSentences: punctuation without following whitespace does not split', () => {
  assert.deepEqual(slices('Visit example.com today. Bye.'), ['Visit example.com today.', 'Bye.']);
});

test('splitSentences: abbreviation at the very end still closes the sentence', () => {
  assert.deepEqual(slices('One. Ask the Dr.'), ['One.', 'Ask the Dr.']);
});

// ---------- reviewed defects: splitSentences ----------

test('splitSentences: dotted initialism mid-sentence does not split', () => {
  assert.deepEqual(slices('A.I. is new. It helps.'), ['A.I. is new.', 'It helps.']);
  assert.deepEqual(slices('U.S. policy changed. It matters.'), [
    'U.S. policy changed.',
    'It matters.',
  ]);
});

test('splitSentences: the word "no" ends a sentence', () => {
  assert.deepEqual(slices('The answer is no. Next.'), ['The answer is no.', 'Next.']);
  assert.deepEqual(slices('See No. 5 on the list. Done.'), ['See No. 5 on the list.', 'Done.']);
});

test('splitSentences: single capital letter - label vs initial', () => {
  assert.deepEqual(slices('Plan B. Go.'), ['Plan B.', 'Go.']);
  assert.deepEqual(slices('J. Smith wrote it. Done.'), ['J. Smith wrote it.', 'Done.']);
  assert.deepEqual(slices('Dr. J. Smith wrote it. Done.'), ['Dr. J. Smith wrote it.', 'Done.']);
  assert.deepEqual(slices('J. K. Rowling wrote it. Done.'), ['J. K. Rowling wrote it.', 'Done.']);
  assert.deepEqual(slices('So did I. Then we left.'), ['So did I.', 'Then we left.']);
});

test('splitSentences: a.m. / p.m. split only before a capitalised word', () => {
  assert.deepEqual(slices('We start at 9 a.m. Then we rest.'), [
    'We start at 9 a.m.',
    'Then we rest.',
  ]);
  assert.deepEqual(slices('We start at 9 a.m. and rest.'), ['We start at 9 a.m. and rest.']);
  assert.deepEqual(slices('We end at 5 p.m. sharp.'), ['We end at 5 p.m. sharp.']);
});

test('splitSentences: quoted question or statement inside a sentence', () => {
  assert.deepEqual(slices('He asked "why?" and left.'), ['He asked "why?" and left.']);
  assert.deepEqual(slices('He yelled “stop!” and ran.'), ['He yelled “stop!” and ran.']);
  assert.deepEqual(slices('She said "go." Then she left.'), ['She said "go."', 'Then she left.']);
});

test('splitSentences: ellipsis continues before a lower-case word', () => {
  assert.deepEqual(slices('Wait... what? Yes.'), ['Wait... what?', 'Yes.']);
});

test('splitSentences: 3.5% does not split', () => {
  assert.deepEqual(slices('Sales rose 3.5%. Costs fell.'), ['Sales rose 3.5%.', 'Costs fell.']);
  assert.deepEqual(slices('Sales rose 3.5% today. Costs fell.'), [
    'Sales rose 3.5% today.',
    'Costs fell.',
  ]);
});

// ---------- reviewed defects: findPhrase ----------

test('findPhrase: straight and curly apostrophes match each other', () => {
  const curly = 'Please. Don’t panic now.';
  assert.deepEqual(findPhrase(curly, "don't"), [{ start: 8, end: 13 }]);
  assert.equal(curly.slice(8, 13), 'Don’t');
  assert.deepEqual(findPhrase("Please. Don't panic now.", 'don’t'), [{ start: 8, end: 13 }]);
  assert.deepEqual(findPhrase(curly, 'don’t'), [{ start: 8, end: 13 }]);
  assert.deepEqual(findPhrase(curly, "'don't'"), [{ start: 8, end: 13 }]);
  assert.deepEqual(findPhrase(curly, "don't panic."), [{ start: 8, end: 19 }]);
});

test('findPhrase: spaces and hyphens match each other', () => {
  assert.deepEqual(findPhrase('a well-known fact', 'well known'), [{ start: 2, end: 12 }]);
  assert.deepEqual(findPhrase('a no show today', 'no-show'), [{ start: 2, end: 9 }]);
  assert.deepEqual(findPhrase('a no-show today', 'no-show'), [{ start: 2, end: 9 }]);
  assert.deepEqual(findPhrase('a wellknown fact', 'well known'), []);
  assert.deepEqual(findPhrase('a swell-known fact', 'well known'), []);
});

test('findPhrase: wrapped phrases are unwrapped, inner and trailing apostrophes kept', () => {
  assert.deepEqual(findPhrase(SENT, "'ump'"), [{ start: 13, end: 16 }]);
  assert.deepEqual(findPhrase(SENT, '‘Ump.’'), [{ start: 13, end: 16 }]);
  assert.deepEqual(findPhrase(SENT, '"\'ump.\'"'), [{ start: 13, end: 16 }]);
  const text = "The players' union met.";
  assert.deepEqual(findPhrase(text, "players'"), [{ start: 4, end: 12 }]);
  assert.deepEqual(findPhrase(text, 'players’ union'), [{ start: 4, end: 18 }]);
});
