import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseColor, luminance, inkFor, mix, COLOR_NAMES } from '../shared/colors.js';

const REQUIRED = ['black', 'white', 'grey', 'gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'brown', 'navy', 'teal', 'cyan', 'turquoise', 'maroon', 'olive', 'gold', 'beige', 'cream', 'ivory', 'lavender', 'magenta', 'indigo', 'violet', 'tan', 'coral', 'salmon', 'mint', 'sky blue', 'forest green', 'burgundy', 'charcoal'];

test('every required colour name gives a normalised hex and an ink', () => {
  for (const name of REQUIRED) {
    const parsed = parseColor(name);
    assert.equal(parsed.ok, true, name);
    assert.match(parsed.color, /^#[0-9a-f]{6}$/, name);
    assert.ok(['light', 'dark'].includes(parsed.ink), name);
  }
  assert.ok(COLOR_NAMES.includes('skyblue'));
});

test('names are presentation shades, not the raw primaries', () => {
  assert.equal(parseColor('blue').color, '#1d4ed8');
  assert.notEqual(parseColor('blue').color, '#0000ff');
  assert.notEqual(parseColor('yellow').color, '#ffff00');
  assert.notEqual(parseColor('red').color, '#ff0000');
  assert.notEqual(parseColor('green').color, '#00ff00');
  assert.equal(parseColor('grey').color, parseColor('gray').color);
});

test('case, spacing, hyphens and filler words do not matter', () => {
  const blue = parseColor('blue').color;
  for (const said of ['Blue', ' BLUE ', 'a blue colour', 'the color blue', 'blue.', 'a nice blue']) assert.equal(parseColor(said).color, blue, said);
  assert.equal(parseColor('sky-blue').color, parseColor('sky blue').color);
  assert.equal(parseColor('skyblue').color, parseColor('sky blue').color);
  assert.equal(parseColor('Forest Green').color, parseColor('forestgreen').color);
});

test('dark, deep, light, pale and bright change the shade in the right direction', () => {
  const base = luminance(parseColor('blue').color);
  assert.ok(luminance(parseColor('dark blue').color) < base);
  assert.ok(luminance(parseColor('deep blue').color) < base);
  assert.ok(luminance(parseColor('light blue').color) > base);
  assert.ok(luminance(parseColor('pale blue').color) > luminance(parseColor('light teal').color) || luminance(parseColor('pale blue').color) > base);
  assert.ok(luminance(parseColor('bright blue').color) > base);
  assert.ok(luminance(parseColor('dark green').color) < luminance(parseColor('green').color));
  assert.ok(luminance(parseColor('light grey').color) > luminance(parseColor('grey').color));
  assert.ok(luminance(parseColor('dark teal').color) < luminance(parseColor('teal').color));
  assert.ok(luminance(parseColor('pale pink').color) > luminance(parseColor('pink').color));
  assert.equal(parseColor('darkblue').color, parseColor('dark blue').color);
  assert.equal(parseColor('darker blue').color, parseColor('dark blue').color);
  assert.equal(parseColor('deep sky blue').ok, true);
});

test('hex and rgb are accepted and normalised', () => {
  assert.deepEqual(parseColor('#102030'), { ok: true, color: '#102030', ink: 'light' });
  assert.equal(parseColor('#ABC').color, '#aabbcc');
  assert.equal(parseColor('#FFFFFF').color, '#ffffff');
  assert.equal(parseColor('1d4ed8').color, '#1d4ed8');
  assert.equal(parseColor('rgb(16, 32, 48)').color, '#102030');
  assert.equal(parseColor('#12345').ok, false);
  assert.equal(parseColor('#gggggg').ok, false);
  assert.equal(parseColor('facade').ok, false); // six hex letters, but a word
  assert.equal(parseColor('rgb(300, 0, 0)').ok, false);
});

test('an unknown colour is refused with a helpful message', () => {
  for (const said of ['sparkly', '', '   ', 'mountains', 'dark', 'blurple', null, undefined, 42]) {
    const parsed = parseColor(said);
    assert.equal(parsed.ok, false, String(said));
    assert.equal(parsed.message, 'I do not know that colour. Try blue, dark green, black, or a hex code.');
  }
});

test('ink is light on dark backgrounds and dark on light ones', () => {
  for (const name of ['black', 'navy', 'blue', 'dark green', 'maroon', 'charcoal', 'purple', 'forest green', 'burgundy', 'indigo', 'brown', 'teal']) assert.equal(parseColor(name).ink, 'light', name);
  for (const name of ['white', 'yellow', 'cream', 'ivory', 'beige', 'light grey', 'mint', 'lavender', 'gold', 'light blue', 'salmon', 'tan']) assert.equal(parseColor(name).ink, 'dark', name);
  assert.equal(inkFor('#000000'), 'light');
  assert.equal(inkFor('#ffffff'), 'dark');
  assert.ok(Math.abs(luminance('#ffffff') - 1) < 1e-9);
  assert.equal(luminance('#000000'), 0);
  assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
});
