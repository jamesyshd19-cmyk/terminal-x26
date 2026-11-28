import test from 'node:test';
import assert from 'node:assert/strict';
import {createDeck, createElement} from './model.mjs';
import {exportPowerPoint} from './powerpoint.mjs';

// Read the central directory independently, then verify each stored entry and its CRC.
function entries(data) {
  const end = data.length - 22;
  assert.equal(data.readUInt32LE(end), 0x06054b50);
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  const result = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(data.readUInt32LE(at), 0x02014b50);
    const length = data.readUInt16LE(at + 28), start = data.readUInt32LE(at + 42);
    const name = data.toString('utf8', at + 46, at + 46 + length);
    assert.equal(data.readUInt32LE(start), 0x04034b50);
    assert.equal(data.readUInt16LE(start + 8), 0);
    const begin = start + 30 + data.readUInt16LE(start + 26) + data.readUInt16LE(start + 28);
    const bytes = data.subarray(begin, begin + data.readUInt32LE(at + 24));
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    assert.equal((~crc) >>> 0, data.readUInt32LE(at + 16));
    result.set(name, bytes);
    at += 46 + length + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  assert.equal(at, end);
  return result;
}

test('exports the deck in editable slide order, preserving overlap marks, geometry and embedded images', async () => {
  const deck = createDeck();
  const title = deck.slides[0].elements[1];
  Object.assign(title, {text:'A <jump> &\n🎵', color:'#abc', marks:[{start:3,end:7,mark:'highlight'},{start:4,end:7,mark:'bold'}]});
  const image = createElement('image');
  deck.slides[0].elements.push(image);
  const file = await exportPowerPoint(deck);
  assert.equal(file.type, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  const parts = entries(Buffer.from(await file.arrayBuffer()));
  const slide = parts.get('ppt/slides/slide1.xml').toString();
  for (const token of ['<p:sp>', 'prst="ellipse"','<p:pic>', '🎵', '&lt;', '&amp;', 'AABBCC', '<a:highlight>', 'b="1"', 'x="514350" y="1200150"']) assert.ok(slide.includes(token), token);
  assert.equal(parts.get('ppt/media/image1.png').toString('base64'), image.src.split(',')[1]);
  assert.ok(slide.indexOf('FIELD NOTES') < slide.indexOf('prst="ellipse"'));
  assert.ok(slide.lastIndexOf('prst="ellipse"') < slide.indexOf('<p:pic>'));
  assert.ok(parts.has('ppt/slides/slide3.xml'));
  assert.match(parts.get('ppt/presentation.xml').toString(), /cx="9144000" cy="5143500"/);
});

test('keeps Unicode characters and CRLF intact when imported mark offsets divide them', async () => {
  const deck = createDeck();
  Object.assign(deck.slides[0].elements[0], {text:'🎵\r\nEnd', marks:[{start:1,end:3,mark:'highlight'}]});
  const parts = entries(Buffer.from(await (await exportPowerPoint(deck)).arrayBuffer()));
  const first = parts.get('ppt/slides/slide1.xml').toString().split('</p:sp>')[0];
  assert.ok(first.includes('🎵'));
  assert.equal(first.match(/<a:p>/g).length, 2);
});
