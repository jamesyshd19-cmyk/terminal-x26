import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, validateArgs, getTool, PORT_DEFAULT } from '../shared/contract.js';

test('tools with descriptions and object schemas', () => {
  assert.deepEqual(
    TOOLS.map((t) => t.name),
    ['show_slide', 'edit_current_slide', 'format_text', 'spotlight', 'query_data', 'show_chart', 'show_diagram', 'set_style', 'adjust_slide', 'add_point', 'add_image', 'quick_stat', 'undo', 'resume', 'control_deck'],
  );
  for (const t of TOOLS) {
    assert.ok(t.description.length > 20, t.name);
    assert.equal(t.inputSchema.type, 'object');
    assert.match(t.name, /^[a-z][a-z_]*$/);
  }
  assert.equal(PORT_DEFAULT, 4717);
  assert.equal(getTool('nope'), null);
});

test('format_text defaults and trimming', () => {
  assert.deepEqual(validateArgs('format_text', { phrase: ' ump ', mark: 'highlight' }), {
    ok: true,
    args: { phrase: 'ump', mark: 'highlight', operation: 'apply' },
  });
  assert.equal(validateArgs('format_text', { phrase: 'ump', mark: 'sparkle' }).ok, false);
  assert.equal(validateArgs('format_text', {}).ok, false);
  assert.equal(validateArgs('format_text', { phrase: 'x', mark: 'BOLD' }).args.mark, 'bold');
});

test('show_slide needs a topic and keeps optional fields only when given', () => {
  assert.equal(validateArgs('show_slide', {}).ok, false);
  assert.deepEqual(validateArgs('show_slide', { topic: 'What is  an MCP?' }).args, {
    topic: 'What is an MCP?',
  });
  assert.deepEqual(validateArgs('show_slide', { topic: 't', audience: 'kids', focus: 'example' }).args, {
    topic: 't',
    audience: 'kids',
    focus: 'example',
  });
});

test('query_data accepts string, array or object filters', () => {
  assert.deepEqual(validateArgs('query_data', { filters: 'Saturday' }).args, { filters: ['Saturday'] });
  assert.deepEqual(validateArgs('query_data', { filters: { day: 'Sunday' } }).args, { filters: ['Sunday'] });
  assert.deepEqual(validateArgs('query_data', { metric: 'no shows', group_by: 'day' }).args, {
    metric: 'no shows',
    groupBy: 'day',
  });
  assert.deepEqual(validateArgs('query_data', {}).args, {});
});

test('unknown tool and non-object args', () => {
  assert.equal(validateArgs('delete_everything', {}).ok, false);
  assert.deepEqual(validateArgs('undo', null), { ok: true, args: {} });
  assert.equal(validateArgs('spotlight', { move: 'sideways' }).ok, false);
});

test('show_slide asks the caller to write the wording', () => {
  const schema = getTool('show_slide').inputSchema;
  assert.deepEqual(schema.required, ['topic', 'headline', 'body']);
  assert.equal(schema.properties.body.maxLength, 260);
  const args = validateArgs('show_slide', { topic: 't', headline: 'H', body: 'B.', example: 'E.' }).args;
  assert.deepEqual(args, { topic: 't', headline: 'H', body: 'B.', example: 'E.' });
  // the older mvp/ field name still works
  assert.equal(validateArgs('show_slide', { title: 'T', body: 'B.' }).args.headline, 'T');
});
