// The OnCue session: one presentation held in memory as a sequence of slide
// revisions. Every tool call goes through dispatch(); only an "applied"
// outcome changes what the audience sees.

import { randomUUID } from 'node:crypto';
import { validateArgs, STYLES, STYLE_IDS } from '../shared/contract.js';
import { findPhrase, applyMark, clearMark, splitSentences } from './textmarks.js';
import { queryData, describeFields } from './data.js';
import { largestIncrease } from './chart-spike.js';
import { illustrativeFooter } from '../shared/series.js';
import { fitText, LIMITS } from './content.js';
import { comparisonSubjects } from '../shared/image-positions.js';
import { parseColor } from '../shared/colors.js';
import { editIntent } from '../shared/edit-intent.js';

const MAX_POINTS = 4;

const isPoint = (b) => typeof b?.id === 'string' && b.id.startsWith('point-');

/** Where a spoken phrase is looked for: the paragraph, then the points, the example, the headline. */
function searchOrder(target) {
  const points = (target?.blocks ?? []).filter(isPoint).map((b) => b.id);
  return ['body', ...points, 'example', 'headline'];
}
const LOG_LIMIT = 200;

// adjust_slide: how one slide looks (slide.look) and the presentation background (backdrop).
const IMAGE_SIZES = ['small', 'medium', 'large'];
const TEXT_PARTS = ['all', 'headline', 'body', 'points', 'example'];

/** Drop empty parts of slide.look so an untouched slide has no `look` at all. */
function pruneLook(target) {
  const look = target?.look;
  if (!look) return;
  if (look.align && !Object.keys(look.align).length) delete look.align;
  if (look.image) {
    if (look.image.each && !Object.keys(look.image.each).length) delete look.image.each;
    if (!Object.keys(look.image).length) delete look.image;
  }
  if (!Object.keys(look).length) delete target.look;
}

function clone(value) {
  return value === null || value === undefined ? value : structuredClone(value);
}

function block(slide, id) {
  return slide.blocks.find((b) => b.id === id) ?? null;
}

function quote(phrase) {
  return `“${phrase}”`;
}

/**
 * @param {object} deps
 * @param {object} deps.dataset   result of loadDataset()
 * @param {Function} deps.writeSlide  async ({question, audience, focus, history}) => {headline, body, example, writer}
 * @param {Function} [deps.now]   () => number (ms), for tests
 */
const MAX_IMAGES = 3;

export function createSession({
  dataset,
  writeSlide,
  findStat = null,
  findGraph = null,
  makeDiagram = null,
  findPhoto = null,
  makeVenn = null,
  generateImage = null,
  explainSpike = null,
  onLessonSlide = null,
  now = () => Date.now(),
}) {
  const sessionId = randomUUID();
  let revision = 0;
  let slide = null;
  let bookmark = null; // lesson slide saved before a data detour
  let topic = '';
  let audience = '';
  let style = STYLE_IDS[0];
  let backdrop = null; // adjust_slide: a background colour or photo for the whole presentation
  let pending = null; // what is being looked up right now, shown on screen straight away
  let slideCounter = 0;
  const undoStack = []; // previous {slide, bookmark, topic, audience}
  const results = new Map(); // actionId -> outcome
  const log = [];
  const subscribers = new Set();
  const lessonHistory = []; // headlines of lesson slides shown, for the writer
  let queue = Promise.resolve();

  function snapshot() {
    return {
      sessionId,
      revision,
      style,
      backdrop: clone(backdrop),
      pending: clone(pending),
      slide: clone(slide),
      topic,
      audience,
      canUndo: undoStack.length > 0,
      canResume: bookmark !== null,
      dataset: { name: dataset.name, fields: describeFields(dataset) },
      log: clone(log),
    };
  }

  function notify() {
    const snap = snapshot();
    for (const fn of subscribers) {
      try {
        fn(snap);
      } catch {
        // a broken subscriber must not break the session
      }
    }
  }

  function subscribe(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  /** Publish a new state as the next revision. */
  function commit(next) {
    undoStack.push({ slide, bookmark, topic, audience, style, backdrop, historyLength: lessonHistory.length });
    if (next.style !== undefined) style = next.style;
    if (next.backdrop !== undefined) backdrop = next.backdrop;
    slide = next.slide;
    bookmark = next.bookmark !== undefined ? next.bookmark : bookmark;
    if (next.topic !== undefined) topic = next.topic;
    if (next.audience !== undefined) audience = next.audience;
    revision += 1;
  }

  const applied = (message) => ({ status: 'applied', message });
  const clarify = (message) => ({ status: 'needs_clarification', message });
  const failed = (message) => ({ status: 'failed', message });

  // ---- tool handlers: each returns {status, message} and may call commit() ----

  function requestPhotos(next, requests) {
    if (!onLessonSlide) return;
    for (const request of requests) {
      try {
        onLessonSlide({slideId:next.slideId, topic:next.topic, headline:block(next,'headline').text, ...request});
      } catch {
        if (request.position) void attachImage(next.slideId, null, request);
      }
    }
  }

  function stageImages(next, images) {
    const slots = new Map((next.images || []).filter(entry => entry.position).map(entry => [entry.position, entry]));
    // Older lesson slides displayed their one existing photo on the right.
    // Preserve it when an edit adds only a new left-side photo.
    if (!slots.size && next.image?.url && !images.some(item => item.position === 'right')) {
      slots.set('right', {...next.image, position:'right', query:next.image.alt || next.topic, status:'ready'});
    }
    const requests = [];
    for (const {position, query} of images) {
      const current = slots.get(position);
      if (current?.query === query && current.status !== 'unavailable') continue;
      const request = {position, query, requestId:randomUUID()};
      slots.set(position, {...request, status:onLessonSlide ? 'pending' : 'unavailable'});
      requests.push(request);
    }
    next.image = null;
    next.images = ['left','right'].map(position => slots.get(position)).filter(Boolean);
    return requests;
  }

  function editCurrentSlide(args) {
    if (!slide) return clarify('Show a slide first, then ask for the edit.');
    if (slide.kind !== 'lesson') return clarify('This command edits teaching slides. Return to the lesson to change its wording or photos.');
    const images = args.images ?? (args.image_layout ? comparisonSubjects(slide) : null);
    if (args.image_layout && !images) return clarify('Which subject should go on the left, and which on the right?');
    const next = clone(slide);
    for (const id of ['headline','body','example']) {
      if (args[id] === undefined) continue;
      const field = block(next,id);
      if ((field?.text ?? '') === args[id]) continue;
      if (!args[id]) next.blocks = next.blocks.filter(item => item.id !== id);
      else if (field) {
        field.text = args[id];
        field.marks = [];
      } else next.blocks.push({id,text:args[id],marks:[]});
      if (next.spotlight?.blockId === id) next.spotlight = null;
      if (next.look?.focus?.blockId === id) { delete next.look.focus; pruneLook(next); } // its offsets pointed into the old wording
    }
    const requests = images ? stageImages(next,images) : [];
    if (JSON.stringify(slide) === JSON.stringify(next)) return applied('That edit is already on the slide.');
    commit({slide:next});
    requestPhotos(next,requests);
    return applied('Updated the current slide.');
  }

  async function showSlide(args) {
    const forAudience = args.audience || audience;
    let written;
    if (args.body) {
      // the caller supplied the wording (for example VoiceOS wrote it)
      written = {
        headline: fitText(args.headline, LIMITS.headline).replace(/\.$/, ''),
        body: fitText(args.body, LIMITS.body),
        example: fitText(args.example ?? '', LIMITS.example),
        writer: 'caller',
      };
    } else try {
      written = await writeSlide({
        question: args.topic,
        audience: forAudience,
        focus: args.focus || '',
        history: lessonHistory.slice(-6),
      });
    } catch (error) {
      return failed(`Could not write the slide: ${error.message}`);
    }
    const headline = String(written?.headline ?? '').trim();
    const body = String(written?.body ?? '').trim();
    const example = String(written?.example ?? '').trim();
    if (!headline || !body) return failed('The slide writer returned nothing usable.');

    slideCounter += 1;
    const blocks = [
      { id: 'headline', text: headline, marks: [] },
      { id: 'body', text: body, marks: [] },
    ];
    if (example) blocks.push({ id: 'example', text: example, marks: [] });
    const next = {
      slideId: `s-${slideCounter}`,
      kind: 'lesson',
      topic: args.topic,
      audience: forAudience,
      blocks,
      spotlight: null,
      chart: null,
      stat: null,
      image: null,
      images: [],
      source: null,
      query: null,
      writer: ['openai', 'caller'].includes(written.writer) ? written.writer : 'offline',
    };
    const requests = args.images ? stageImages(next,args.images) : [{queries:args.image_queries ?? []}];
    commit({ slide: next, bookmark: null, topic: args.topic, audience: forAudience });
    lessonHistory.push(headline);
    // The slide is published first; a photo, if one is found, joins it afterwards.
    requestPhotos(next,requests);
    const note = next.writer === 'offline' ? ' (offline template — no AI wording)' : '';
    return applied(`New slide: ${quote(headline)}${note}`);
  }

  function formatText(args) {
    if (!slide) return clarify('There is no slide yet. Ask for a slide first.');
    const { phrase, mark, operation, occurrence } = args;

    const order = searchOrder(slide);
    const matchesByBlock = order.map((id) => {
      const b = block(slide, id);
      return { id, ranges: b ? findPhrase(b.text, phrase) : [] };
    }).filter((m) => m.ranges.length > 0);

    if (matchesByBlock.length === 0) {
      return clarify(`${quote(phrase)} is not on this slide. Say the exact words shown.`);
    }

    const next = clone(slide);

    if (operation === 'clear') {
      let changed = false;
      const kinds = mark === 'any' ? ['highlight', 'bold'] : [mark];
      const what = mark === 'any' ? 'emphasis' : mark;
      for (const { id, ranges } of matchesByBlock) {
        const b = block(next, id);
        for (const range of ranges) {
          for (const kind of kinds) {
            const after = clearMark(b.marks, range, kind);
            if (JSON.stringify(after) !== JSON.stringify(b.marks)) changed = true;
            b.marks = after;
          }
        }
      }
      if (!changed) return clarify(`${quote(phrase)} has no ${what} to clear.`);
      commit({ slide: next });
      return applied(`Cleared ${what} from ${quote(phrase)}.`);
    }

    let first = matchesByBlock[0];
    let range = first.ranges[0];
    if (occurrence !== undefined) {
      // "the second one": count matches in the same order used without a number
      // (body, then example, then headline), so 1 always means the default match
      const all = order.flatMap((id) =>
        (matchesByBlock.find((m) => m.id === id)?.ranges ?? []).map((r) => ({ id, range: r })),
      );
      const picked = all[occurrence - 1];
      if (!picked) {
        return clarify(`${quote(phrase)} appears ${all.length} time${all.length === 1 ? '' : 's'}. Choose 1 to ${all.length}.`);
      }
      first = { id: picked.id, ranges: [picked.range] };
      range = picked.range;
    } else if (first.ranges.length > 1) {
      return clarify(
        `${quote(phrase)} appears ${first.ranges.length} times. Say more of the phrase, or say which one (first, second…).`,
      );
    }
    const b = block(next, first.id);
    const after = applyMark(b.marks, range, mark);
    if (JSON.stringify(after) === JSON.stringify(b.marks)) {
      return applied(`${quote(phrase)} is already ${mark === 'bold' ? 'bold' : 'highlighted'}.`);
    }
    b.marks = after;
    commit({ slide: next });
    return applied(`${mark === 'bold' ? 'Bolded' : 'Highlighted'} ${quote(phrase)}.`);
  }

  function spotlight(args) {
    if (!slide) return clarify('There is no slide yet. Ask for a slide first.');
    const body = block(slide, 'body');
    if (!body) return clarify('This slide has no paragraph to spotlight.');
    const sentences = splitSentences(body.text);
    if (sentences.length === 0) return clarify('This slide has no sentences to spotlight.');
    const current = slide.spotlight ? slide.spotlight.sentence : null;

    let target;
    switch (args.move) {
      case 'clear':
        if (current === null) return clarify('The spotlight is already off.');
        target = null;
        break;
      case 'start':
        target = 0;
        break;
      case 'previous':
        if (current === null) target = 0;
        else if (current === 0) return clarify('Already on the first sentence.');
        else target = current - 1;
        break;
      default: // next
        if (current === null) target = 0;
        else if (current >= sentences.length - 1) {
          return clarify('Already on the last sentence. Say “clear the spotlight” to show everything.');
        } else target = current + 1;
    }
    if (target === current) return applied(`Spotlight is on sentence ${target + 1}.`);

    const next = clone(slide);
    next.spotlight =
      target === null ? null : { blockId: 'body', sentence: target, range: sentences[target] };
    commit({ slide: next });
    return target === null
      ? applied('Spotlight cleared.')
      : applied(`Spotlight on sentence ${target + 1} of ${sentences.length}.`);
  }

  function queryDataTool(args) {
    const onChart = slide?.kind === 'comparison' && slide.query;
    // A caller that names the bare key "no_shows" means the everyday comparison
    // (a rate across groups of different size); only a query being re-run from
    // the slide keeps its exact key.
    const askedMetric = args.metric === 'no_shows' ? 'no-shows' : args.metric;
    const request = {
      metric: askedMetric ?? (onChart ? slide.query.metric : undefined),
      groupBy: args.groupBy ?? (onChart ? slide.query.groupBy : undefined),
      // A follow-up replaces the filters; omitting them on a follow-up that
      // changes the metric or grouping keeps the current ones.
      filters: args.filters ?? (onChart ? slide.query.filters : undefined),
    };
    const result = queryData(dataset, request);
    if (!result.ok) return clarify(result.message);

    const revising = Boolean(onChart);
    if (!revising) slideCounter += 1;
    const next = {
      slideId: revising ? slide.slideId : `s-${slideCounter}`,
      kind: 'comparison',
      topic: result.chart.metricLabel,
      audience,
      blocks: [{ id: 'headline', text: result.headline, marks: [] }],
      spotlight: null,
      chart: result.chart,
      stat: null,
      image: null,
      images: [],
      source: result.source,
      query: result.resolved,
      writer: null,
    };
    if (revising && slide.look) next.look = clone(slide.look);
    if (revising && JSON.stringify(next) === JSON.stringify(slide)) {
      return applied('That chart is already showing.');
    }
    const keepBookmark = slide?.kind === 'lesson' ? clone(slide) : bookmark;
    commit({ slide: next, bookmark: keepBookmark });
    return applied(`${revising ? 'Chart revised' : 'Chart'}: ${result.headline}`);
  }

  async function showDiagram(args) {
    if (args.kind === 'venn') {
      const draft = makeVenn && await makeVenn(args.question);
      const parsed = draft && validateArgs('show_diagram',draft);
      if (!parsed?.ok || parsed.args.kind !== 'venn' || !parsed.args.items) {
        return clarify('Supply the two sets and their left, right and shared items for a Venn diagram.');
      }
      return showShapedDiagram(parsed.args);
    }
    let flow = args;
    if (!args.steps) {
      if (!makeDiagram) return clarify('Supply a title and two to six steps, or configure OpenAI for diagram generation.');
      try { flow = await makeDiagram(args.question); }
      catch (error) {
        if (error?.message?.includes('API project credits exhausted')) return clarify('OpenAI project credits are exhausted. Say the process steps to draw the diagram now.');
        return clarify('Diagram research is unavailable. Say the steps to draw it directly.');
      }
      if (!flow) return clarify('Please supply the process steps so the diagram can be drawn accurately.');
    }
    const next = {
      slideId:'s-'+(++slideCounter), kind:'diagram', topic:flow.title, audience,
      blocks:[{id:'headline',text:flow.title,marks:[]}],
      diagram:{steps:flow.steps,...(flow.sourceUrl ? {sourceUrl:flow.sourceUrl,sourceTitle:flow.sourceTitle} : {})},
      source:flow.sourceTitle || null, sourceUrl:flow.sourceUrl || null,
      spotlight:null, chart:null, stat:null, image:null, images:[], query:null, writer:args.steps?'caller':'openai'
    };
    commit({slide:next,bookmark:slide?.kind==='lesson' ? clone(slide) : bookmark});
    return applied('Diagram: '+flow.title);
  }

  // Publish the numeric annotation immediately. Only the same annotation may receive the later citation.
  function markSpike(graph, series) {
    const spike = largestIncrease(series);
    if (!spike) return false;
    const requestId = randomUUID();
    graph.annotation = {...spike,requestId};
    if (explainSpike && !series.illustrative) {
      Promise.resolve().then(() => explainSpike(series)).then(result => {
        if (!result?.sourceUrl || !result.explanation || result.index !== spike.index) return;
        const task = queue.then(() => {
          function enrich(target) {
            if (target?.graph?.annotation?.requestId === requestId) Object.assign(target.graph.annotation,result);
          }
          enrich(slide);
          enrich(bookmark);
          for (const entry of undoStack) { enrich(entry.slide); enrich(entry.bookmark); }
          if (slide?.graph?.annotation?.requestId === requestId) { revision++; notify(); }
        });
        queue = task.catch(() => {});
      }).catch(() => {});
    }
    return true;
  }

  async function showChart(args) {
    const previous = slide?.kind === 'graph' ? slide : null;
    if (!args.values && !args.question) {
      if (!previous) return clarify('Which series should the graph show?');
      if (args.annotate_spike) {
        const graph = {...previous.graph,type:args.chart_type || previous.graph.type};
        if (graph.annotation && graph.type === previous.graph.type) return applied('The largest increase is already marked.');
        if (!graph.annotation && !markSpike(graph,{...graph,title:previous.topic,source_url:previous.sourceUrl,
              illustrative:previous.source === illustrativeFooter})) return clarify('No positive change between consecutive observations.');
        commit({slide:{...previous,graph}});
        return applied('Marked the largest increase.');
      }
      if (previous.graph.type === args.chart_type) return applied('That graph style is already showing.');
      commit({slide:{...previous,graph:{...previous.graph,type:args.chart_type}}});
      return applied('Changed the graph style.');
    }
    let series = args;
    if (!series.values) {
      if (!findGraph) return clarify('Supply labeled values and their source, or configure OpenAI for web research.');
      let result;
      try {
        result = await findGraph(args.question);
      } catch (error) {
        if (error?.message?.includes('API project credits exhausted')) return clarify('OpenAI project credits are exhausted. Supply the graph values and source to draw it now.');
        // Provider diagnostics can include account details. Expose only the status.
        const status = /OpenAI returned (\d{3})/.exec(String(error?.message))?.[1];
        return clarify(status ? 'OpenAI graph research is unavailable (HTTP '+status+'). Supply the values and source or retry later.' :
          'The graph lookup could not complete. Supply the values and source or retry later.');
      }
      if (!result) return clarify('No matching sourced series was found. Supply the values and source.');
      series = {...result, chart_type:args.chart_type || result.chart_type};
    }
    const sourceUrl = series.illustrative ? null : (series.source_url || null);
    const sourceTitle = series.source_title || (sourceUrl ? new URL(sourceUrl).hostname : null);
    const source = series.illustrative
      ? illustrativeFooter
      : [sourceTitle, series.disclaimer].filter(Boolean).join(' · ') || null;
    const next = {
      slideId:'s-'+(++slideCounter),kind:'graph',topic:series.title,audience,
      blocks:[{id:'headline',text:series.title,marks:[]}],graph:{type:series.chart_type || 'bar',labels:series.labels,values:series.values,unit:series.unit || ''},
      source,sourceUrl,spotlight:null,chart:null,stat:null,image:null,query:null,writer:null,
    };
    const marked = args.annotate_spike && markSpike(next.graph,series);
    commit({slide:next, bookmark:slide?.kind === 'lesson' ? clone(slide) : bookmark});
    return applied('Graph: '+series.title+(args.annotate_spike && !marked ? '. No positive change between consecutive observations.' : ''));
  }

  async function quickStat(args) {
    if (!findStat) {
      return clarify('Looking up statistics needs the API key. Add OPENAI_API_KEY to .env and restart OnCue.');
    }
    let found;
    try {
      found = await findStat(args.question);
    } catch (error) {
      return clarify(`I could not look that up: ${error.message}`);
    }
    const value = String(found?.value ?? '').trim();
    const sourceUrl = String(found?.sourceUrl ?? '').trim();
    if (!value) return clarify(found?.message || 'I could not find a reliable number for that.');
    // A figure without a source never reaches the audience.
    if (!/^https?:\/\//.test(sourceUrl)) return clarify('I found a number but no source for it, so I did not show it.');

    let host = '';
    try {
      host = new URL(sourceUrl).hostname.replace(/^www\./, '');
    } catch {
      return clarify('I found a number but its source link was not valid, so I did not show it.');
    }
    const figure = {
      value: value.slice(0, 16),
      unit: String(found.unit ?? '').trim().slice(0, 28),
      label: fitText(found.label ?? '', 120),
      year: String(found.year ?? '').trim().slice(0, 12),
    };
    const sourceLine = `${fitText(found.sourceTitle || host, 70)} · ${host} · looked up on the web`;
    const spoken = `${value}${figure.unit ? ` ${figure.unit}` : ''} — ${figure.label || args.question} (source: ${host})`;

    // "Add a statistic on ..." while a lesson slide is showing: the figure joins that slide.
    if (slide?.kind === 'lesson' && args.placement !== 'new') {
      const next = clone(slide);
      next.stat = figure;
      next.source = sourceLine;
      next.sourceUrl = sourceUrl;
      commit({ slide: next });
      return applied(`Added to the slide: ${spoken}`);
    }

    const headline = fitText(found.headline || args.question, LIMITS.headline).replace(/\.$/, '');
    slideCounter += 1;
    const next = {
      slideId: `s-${slideCounter}`,
      kind: 'stat',
      topic: args.question,
      audience,
      blocks: [{ id: 'headline', text: headline, marks: [] }],
      spotlight: null,
      chart: null,
      stat: figure,
      image: null,
      images: [],
      source: sourceLine,
      sourceUrl,
      query: null,
      writer: 'web',
    };
    const keepBookmark = slide?.kind === 'lesson' ? clone(slide) : bookmark;
    commit({ slide: next, bookmark: keepBookmark });
    return applied(spoken);
  }

  function cleanPicture(image) {
    return {
      url: image.url,
      alt: String(image.alt ?? '').slice(0, 160),
      credit: String(image.credit ?? '').slice(0, 120),
      sourceUrl: String(image.sourceUrl ?? '').slice(0, 400),
    };
  }

  /** Put pictures on a slide object (max three, no duplicates). Returns how many were added. */
  function addPictures(target, pictures) {
    const have = Array.isArray(target.images) ? target.images.slice() : target.image ? [target.image] : [];
    let added = 0;
    for (const picture of pictures) {
      if (have.length >= MAX_IMAGES) break;
      if (have.some((existing) => existing.url === picture.url)) continue;
      have.push({ ...picture });
      added += 1;
    }
    target.images = have;
    target.image = have[0] ?? null;
    return added;
  }

  /** A diagram of the idea. Calling it again while a diagram is showing redraws that same slide. */
  function showShapedDiagram(args) {
    const revising = slide?.kind === 'diagram';
    if (!revising) slideCounter += 1;
    // steps mirrors the labels so views that only know the base flow shape still draw it
    const diagram = { kind: args.kind, items: clone(args.items), steps: args.items.map((item) => item.label) };
    if (args.center) diagram.center = args.center;
    if (args.groups) diagram.groups = clone(args.groups);
    const next = {
      slideId: revising ? slide.slideId : `s-${slideCounter}`,
      kind: 'diagram',
      topic: args.title,
      audience,
      blocks: [{ id: 'headline', text: fitText(args.title, LIMITS.headline).replace(/\.$/, ''), marks: [] }],
      spotlight: null,
      chart: null,
      stat: null,
      diagram,
      image: null,
      images: [],
      source: null,
      query: null,
      writer: 'caller',
    };
    if (revising && slide.look) next.look = clone(slide.look);
    if (revising && JSON.stringify(next) === JSON.stringify(slide)) return applied('That diagram is already showing.');
    commit({ slide: next, bookmark: revising ? bookmark : null, topic: args.title });
    if (!revising) lessonHistory.push(next.blocks[0].text);
    return applied(`${revising ? 'Diagram updated' : 'Diagram'}: ${quote(next.blocks[0].text)} (${args.kind}, ${args.items.length} parts)`);
  }

  /** Change the look of the whole presentation. Content is untouched; undo restores the previous look. */
  function setStyle(args) {
    const target = args.style === 'next' ? STYLE_IDS[(STYLE_IDS.indexOf(style) + 1) % STYLE_IDS.length] : args.style;
    const name = STYLES.find((entry) => entry.id === target)?.name ?? target;
    if (target === style) return applied(`Already using the ${name} style.`);
    commit({ slide, style: target });
    return applied(`Style: ${name}.`);
  }

  /**
   * Change how the slide on screen looks without changing its words. The background
   * belongs to the whole presentation (like the style); alignment, picture placement
   * and focus belong to the current slide (slide.look). One call is one undo step,
   * and a call that cannot be carried out completely changes nothing.
   */
  const NOT_A_TOPIC = 'That sounds like a change to the slide, not a new topic, and I cannot do that one yet.';
  /** A show_slide request that is really an instruction about the slide itself, or null. */
  function editCommand(args) {
    const fromTopic = editIntent(args.topic);
    if (fromTopic) return fromTopic;
    const headline = String(args.headline ?? '');
    // a headline alone counts only when it names part of the slide ("Make it bigger" could be a real title)
    return /background|arrow|\btext\b|title|headline|image|picture|photo|blur/i.test(headline) ? editIntent(headline) : null;
  }

  /** What a spoken arrow request points at: a phrase, "title", "picture", "none", or null when it does not say. */
  function arrowTarget(text) {
    const said = String(text).replace(/[.!?]+$/, '').trim();
    if (/\b(?:remove|delete|hide|clear|erase|get rid of|take (?:away|off|out))\b.*\barrows?\b/i.test(said)) return 'none';
    const match = /\barrows?\b.*?\b(?:pointing|points|point|aimed|aiming)?\s*(?:at|to|towards?|on|next to|beside|under|above|by)\s+(.+)$/i.exec(said);
    const target = match?.[1]?.replace(/^["“'‘]+|["”'’]+$/g, '').trim();
    return target && !/^(?:the |this |that )?(?:slide|screen|it)$/i.test(target) ? target : null;
  }

  async function adjustSlide(args) {
    const needsSlide = ['text_align', 'text_position', 'image_position', 'image_size', 'focus', 'arrow'].some((key) => args[key] !== undefined);
    if (needsSlide && !slide) return clarify('There is no slide yet. Ask for a slide first.');

    const next = slide ? clone(slide) : null;
    let nextBackdrop = backdrop;
    const done = [];
    const asides = [];
    const lesson = next?.kind === 'lesson';

    if (args.reset) {
      nextBackdrop = null;
      if (next) delete next.look;
      done.push('back to the normal layout');
    }

    if (args.text_position) {
      if (!lesson) return clarify('The text on this slide cannot be moved up or down. I can change the background or centre the title.');
      const look = (next.look ??= {});
      if (args.text_position === 'top') delete look.vertical;
      else look.vertical = args.text_position;
      done.push(`text at the ${args.text_position}`);
    }

    if (args.text_align) {
      let part = args.text_part ?? 'all';
      if (!TEXT_PARTS.includes(part)) {
        // a phrase on the slide: its block is the part to align
        const hit = searchOrder(next).find((id) => {
          const b = block(next, id);
          return b && findPhrase(b.text, part).length > 0;
        });
        if (!hit) return clarify(`${quote(part)} is not on this slide. Say the exact words shown.`);
        part = isPoint({ id: hit }) ? 'points' : hit;
      }
      const has = part === 'all' || (part === 'points' ? next.blocks.some(isPoint) : Boolean(block(next, part)));
      if (!has) return clarify(`This slide has no ${part === 'points' ? 'points' : part} to align.`);
      const look = (next.look ??= {});
      const align = (look.align ??= {});
      if (part === 'all') {
        for (const key of Object.keys(align)) delete align[key];
        if (args.text_align !== 'left') align.all = args.text_align;
      } else if (args.text_align === (align.all ?? 'left')) delete align[part];
      else align[part] = args.text_align;
      const name = part === 'all' ? 'text' : part === 'headline' ? 'title' : part;
      done.push(`${name} ${args.text_align === 'center' ? 'centred' : `aligned ${args.text_align}`}`);
    }

    if (args.image_position || args.image_size) {
      const listed = lesson ? (Array.isArray(next.images) && next.images.length ? next.images : next.image ? [next.image] : []) : [];
      const pinned = listed.some((picture) => picture?.position);
      const photos = listed.filter((picture) => picture && typeof picture.url === 'string');
      if (!photos.length) {
        return clarify(lesson
          ? 'There is no picture on this slide yet. Say “add a picture of …” first.'
          : 'This slide has no picture to move. Say “back to the lesson” first.');
      }
      if (pinned && args.image_position) {
        return clarify('This slide’s pictures are pinned left and right, so they cannot be moved. I can make them bigger or smaller.');
      }
      const many = photos.length > 1;
      const look = (next.look ??= {});
      const image = (look.image ??= {});
      if (args.image_position) {
        image.position = args.image_position;
        done.push(`picture${many ? 's' : ''} ${{ left: 'on the left', right: 'on the right', center: 'in the center', top: 'across the top', bottom: 'along the bottom' }[args.image_position]}`);
      }
      if (args.image_size) {
        const one = many && !pinned && args.image_which ? args.image_which : null;
        if (one && one > photos.length) return clarify(`This slide has ${photos.length} pictures. Say which one, 1 to ${photos.length}.`);
        const current = (one ? image.each?.[one] : image.size) ?? 'medium';
        let size = args.image_size;
        if (size === 'bigger' || size === 'smaller') {
          const at = IMAGE_SIZES.indexOf(current) + (size === 'bigger' ? 1 : -1);
          if (at < 0 || at >= IMAGE_SIZES.length) asides.push(`The picture is already as ${size === 'bigger' ? 'large' : 'small'} as it goes.`);
          size = IMAGE_SIZES[Math.max(0, Math.min(IMAGE_SIZES.length - 1, at))];
        }
        if (one) {
          const each = (image.each ??= {});
          if (size === 'medium') delete each[one];
          else each[one] = size;
        } else if (size === 'medium') delete image.size;
        else image.size = size;
        if (size !== current) done.push(`${one ? `picture ${one}` : `picture${many ? 's' : ''}`} ${size}`);
      }
    }

    if (args.focus !== undefined) {
      if (args.focus === 'none') {
        if (next.look?.focus) {
          delete next.look.focus;
          done.push('blur removed');
        }
      } else {
        const phrase = args.focus;
        const found = searchOrder(next)
          .map((id) => ({ id, ranges: block(next, id) ? findPhrase(block(next, id).text, phrase) : [] }))
          .filter((match) => match.ranges.length > 0);
        if (found.length === 0) return clarify(`${quote(phrase)} is not on this slide. Say the exact words shown.`);
        if (found[0].ranges.length > 1) {
          return clarify(`${quote(phrase)} appears ${found[0].ranges.length} times. Say more of the phrase.`);
        }
        const { start, end } = found[0].ranges[0];
        (next.look ??= {}).focus = { blockId: found[0].id, start, end };
        done.push(`focus on ${quote(phrase)}`);
      }
    }
    if (args.arrow !== undefined) {
      if (args.arrow === 'none') {
        if (next.look?.arrow) {
          delete next.look.arrow;
          done.push('arrow removed');
        }
      } else {
        const what = args.arrow.replace(/^(?:the|that|this|my)\s+/i, '').replace(/^(?:word|words|phrase)\s+/i, '').trim();
        let target = null;
        if (/^(?:title|headline|heading)$/i.test(what) && block(next, 'headline')) target = { element: 'headline' };
        else if (/^(?:image|picture|photo|pic|graphic)s?$/i.test(what)) {
          if (!(next.images?.length > 0)) return clarify('There is no picture on this slide for the arrow to point at.');
          target = { element: 'image' };
        }
        if (!target) {
          const found = ['headline', ...searchOrder(next).filter((id) => id !== 'headline')]
            .map((id) => ({ id, ranges: block(next, id) ? findPhrase(block(next, id).text, what) : [] }))
            .filter((match) => match.ranges.length > 0);
          const inText = found.find((match) => match.id !== 'headline') ?? found[0];
          if (!inText) return clarify(`${quote(what)} is not on this slide. Say the exact words the arrow should point at.`);
          const { start, end } = inText.ranges[0];
          target = { blockId: inText.id, start, end };
        }
        (next.look ??= {}).arrow = target;
        done.push(`arrow pointing at ${target.element === 'headline' ? 'the title' : target.element === 'image' ? 'the picture' : quote(what)}`);
      }
    }
    if (next) pruneLook(next);

    // The background last: a photo has to be found, and every refusal above is instant.
    if (args.background_image) {
      if (!findPhoto) return clarify('Photo search is not available, so the background picture could not be found.');
      let photo = null;
      try {
        photo = await findPhoto(args.background_image);
      } catch {
        photo = null;
      }
      if (!photo || typeof photo.url !== 'string') {
        return clarify(`I could not find a photo of ${quote(args.background_image)} for the background.`);
      }
      nextBackdrop = { image: cleanPicture(photo), ink: 'light' };
      done.push(`background photo of ${args.background_image}`);
    } else if (args.background === 'default') {
      nextBackdrop = null;
      if (backdrop) done.push('background back to the style’s own');
    } else if (args.background) {
      const parsed = parseColor(args.background);
      if (!parsed.ok) return clarify(parsed.message);
      nextBackdrop = { color: parsed.color, ink: parsed.ink };
      done.push(`background ${args.background}`);
    }

    if (JSON.stringify(next) === JSON.stringify(slide) && JSON.stringify(nextBackdrop) === JSON.stringify(backdrop)) {
      return applied(asides[0] ?? 'That is already how the slide looks.');
    }
    commit({ slide: next, backdrop: nextBackdrop });
    const summary = done.length ? done.join(', ') : 'layout updated';
    return applied(`Adjusted: ${summary}.${asides.length ? ` ${asides.join(' ')}` : ''}`);
  }

  /** A point the presenter just made joins the slide as a short line of text. */
  function addPoint(args) {
    if (!slide) return clarify('There is no slide yet. Ask for a slide first.');
    const key = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    // On a diagram, a new point becomes the next part of the diagram.
    if (slide.kind === 'diagram' && slide.diagram) {
      if (slide.diagram.kind === 'venn') return clarify('Specify which Venn region this point belongs to and update the diagram.');
      const labels = slide.diagram.items ? slide.diagram.items.map((item) => item.label) : (slide.diagram.steps ?? []);
      if (labels.some((label) => key(label) === key(args.text))) return applied('That is already in the diagram.');
      if (labels.length >= 6) return clarify('This diagram already has six parts.');
      const next = clone(slide);
      const label = fitText(args.text, 32).replace(/[.;,…]+$/, '');
      if (next.diagram.items) next.diagram.items.push({ label });
      next.diagram.steps = [...(next.diagram.steps ?? []), label];
      commit({ slide: next });
      return applied(`Added to the diagram: ${quote(args.text)}`);
    }
    if (slide.kind !== 'lesson') return clarify('Points can be added to a lesson slide.');
    const points = slide.blocks.filter(isPoint);
    if (points.some((p) => key(p.text) === key(args.text))) return applied('That point is already on the slide.');
    if (points.length >= MAX_POINTS) {
      return clarify('This slide already has four points. Move to a new subject for a new slide, or say “undo”.');
    }
    const next = clone(slide);
    const used = next.blocks.filter(isPoint).map((b) => Number(b.id.slice('point-'.length)) || 0);
    const block_ = { id: `point-${Math.max(0, ...used) + 1}`, text: fitText(args.text, 90).replace(/[.;,]+$/, ''), marks: [] };
    // points sit after the paragraph and before the example
    const exampleAt = next.blocks.findIndex((b) => b.id === 'example');
    if (exampleAt === -1) next.blocks.push(block_);
    else next.blocks.splice(exampleAt, 0, block_);
    commit({ slide: next });
    return applied(`Added to the slide: ${quote(block_.text)}`);
  }

  async function addImage(args) {
    if (!slide) return clarify('There is no slide yet. Ask for a slide first.');
    if (slide.kind !== 'lesson') return clarify('Photos can be added to a lesson slide. Say “back to the lesson” first.');
    const current = Array.isArray(slide.images) ? slide.images.length : 0;
    const positioned = slide.images?.some(item => item.position);
    const openPositions = positioned ? ['left','right'].filter(position => !slide.images.some(item => item.position === position)) : [];
    if (positioned && !openPositions.length) return clarify('Both sides already have a photo. Say which side to replace.');
    const room = positioned ? openPositions.length : MAX_IMAGES - current;
    if (room <= 0) return clarify('This slide already has three photos. Say “undo” to remove the last change.');
    if (args.generate_prompt) {
      if (!generateImage) return clarify('Generating an original image needs OPENAI_API_KEY on the presenting computer.');
      const targetId = slide.slideId;
      const next = clone(slide);
      const slot = {query:args.generate_prompt,requestId:randomUUID(),status:'pending'};
      if (positioned) slot.position = openPositions[0];
      next.images = [...(next.images || []),slot];
      commit({slide:next});
      Promise.resolve().then(() => generateImage(args.generate_prompt))
        .then(picture => attachImage(targetId,picture,slot), async () => {
          if (await attachImage(targetId,null,slot) && slide?.slideId === targetId) {
            note({text:'Generate image',message:'Image generation failed. Check image-model access and project credits, then retry.'});
          }
        }).catch(() => {});
      return applied('Generating an original image for this slide.');
    }
    if (!findPhoto) return clarify('Photo search is not available.');
    const wanted = args.queries.slice(0, room);
    const targetId = slide.slideId;
    let found;
    try {
      found = await Promise.all(wanted.map((query) => Promise.resolve(findPhoto(query)).catch(() => null)));
    } catch {
      found = [];
    }
    const pictures = found.flatMap((photo, i) => {
      if (!photo || typeof photo.url !== 'string') return [];
      const picture = cleanPicture(photo);
      if (positioned) Object.assign(picture, {position:openPositions[i],query:wanted[i],status:'ready'});
      return [picture];
    });
    if (pictures.length === 0) {
      return clarify(`I could not find a photo of ${wanted.map(quote).join(', ')}.`);
    }
    if (slide?.slideId !== targetId) return clarify('The slide changed before the photo arrived, so it was not added.');
    const next = clone(slide);
    const added = addPictures(next, pictures);
    if (added === 0) return applied('Those photos are already on the slide.');
    commit({ slide: next });
    const missing = wanted.length - pictures.length;
    return applied(
      `Added ${added} photo${added === 1 ? '' : 's'} to the slide${missing > 0 ? ` (${missing} could not be found)` : ''}.`,
    );
  }

  function undo() {
    if (undoStack.length === 0) return clarify('Nothing to undo.');
    const previous = undoStack.pop();
    // an undone lesson slide was not delivered, so the writer should not treat it as shown
    lessonHistory.length = Math.min(lessonHistory.length, previous.historyLength);
    slide = previous.slide;
    bookmark = previous.bookmark;
    topic = previous.topic;
    audience = previous.audience;
    if (previous.style) style = previous.style;
    if ('backdrop' in previous) backdrop = previous.backdrop;
    revision += 1; // undo is published as a new revision so every window converges
    return applied('Undone.');
  }

  function resume() {
    if (!bookmark) {
      return slide?.kind === 'lesson'
        ? clarify('You are already on the lesson slide.')
        : clarify('There is no lesson slide to go back to.');
    }
    const back = clone(bookmark);
    commit({ slide: back, bookmark: null, topic: back.topic, audience: back.audience });
    const headline = block(back, 'headline')?.text ?? 'the lesson';
    return applied(`Back to ${quote(headline)}.`);
  }

  /**
   * A tool that has to go and find something (a figure, photos, a researched
   * diagram or chart) says so before it starts, so the audience window can show
   * the title or a placeholder immediately instead of nothing.
   * target "new": a new slide is on its way; "slide": something is joining the current one.
   */
  function lookupFor(tool, args) {
    const label = (text) => fitText(String(text ?? '').replace(/^(?:add|show|give|get|find|look up)\b[^a-z]*(?:me\s+)?(?:a\s+|an\s+|the\s+)?(?:quick\s+)?(?:statistic|stat|number|figure|diagram|chart|graph)?\s*(?:on|of|for|about|showing)?\s*/i, '').trim() || String(text ?? ''), LIMITS.headline).replace(/[.?!]+$/, '');
    const cap = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
    switch (tool) {
      case 'quick_stat':
        return slide?.kind === 'lesson' && args.placement !== 'new'
          ? { tool, target: 'slide', what: 'stat', label: cap(label(args.question)) }
          : { tool, target: 'new', what: 'stat', label: cap(label(args.question)) };
      case 'add_image': {
        if (slide?.kind !== 'lesson') return null;
        const have = Array.isArray(slide.images) ? slide.images.length : 0;
        const count = Math.min(args.queries?.length ?? 0, Math.max(0, 3 - have));
        return count > 0 ? { tool, target: 'slide', what: 'photos', count, label: '' } : null;
      }
      case 'adjust_slide':
        // a background photo joins the slide that is showing; nothing extra is drawn meanwhile
        return args.background_image && slide && findPhoto ? { tool, target: 'slide', what: 'backdrop', label: '' } : null;
      case 'show_diagram':
        return args.question && !args.steps && !args.items ? { tool, target: 'new', what: 'diagram', label: cap(label(args.question)) } : null;
      case 'show_chart':
        return args.question && !args.values && !args.labels ? { tool, target: 'new', what: 'chart', label: cap(label(args.title || args.question)) } : null;
      default:
        return null;
    }
  }

  /** Announce a lookup that starts before the action reaches the queue (used by the server for redraws). */
  function setPending(info) {
    pending = info ? { tool: String(info.tool ?? ''), target: info.target === 'slide' ? 'slide' : 'new', what: String(info.what ?? ''), label: String(info.label ?? '').slice(0, 80), ...(info.count ? { count: info.count } : {}) } : null;
    notify();
  }

  async function run(action) {
    const actionId = String(action?.actionId ?? '').trim() || randomUUID();
    if (results.has(actionId)) return results.get(actionId);

    const started = now();
    const tool = String(action?.tool ?? '');
    const via = ['voice', 'mic', 'typed', 'test'].includes(action?.via) ? action.via : 'typed';
    let result;
    let args = action?.args ?? {};

    const checked = validateArgs(tool, args);
    if (!checked.ok) {
      result = failed(checked.message);
    } else if (
      Number.isInteger(action?.expectedRevision) &&
      action.expectedRevision < revision
    ) {
      args = checked.args;
      result = {
        status: 'stale',
        message: 'The slide changed since that request, so it was not applied.',
      };
    } else {
      args = checked.args;
      try {
        const lookup = lookupFor(tool, args);
        if (lookup) setPending(lookup);
        switch (tool) {
          case 'show_slide': {
            // "Change the background to white" or "make an arrow" is a change to the slide
            // on screen, not a topic: apply it there, or decline. It never becomes a slide.
            const edit = editCommand(args);
            if (edit?.args) {
              const ready = validateArgs('adjust_slide', edit.args);
              result = ready.ok ? await adjustSlide(ready.args) : clarify(NOT_A_TOPIC);
            } else if (edit?.about === 'arrow') {
              const said = `${args.topic ?? ''}`.trim() || `${args.headline ?? ''}`;
              const target = arrowTarget(said);
              result = target
                ? await adjustSlide({ arrow: target })
                : clarify('That sounds like a change to the slide, not a new topic. Say what the arrow should point at, for example “add an arrow pointing at discover”.');
            } else if (edit) {
              result = clarify(NOT_A_TOPIC);
            } else {
              result = await showSlide(args);
            }
            break;
          }
          case 'edit_current_slide':
            result = editCurrentSlide(args);
            break;
          case 'format_text':
            result = formatText(args);
            break;
          case 'spotlight':
            result = spotlight(args);
            break;
          case 'query_data':
            result = queryDataTool(args);
            break;
          case 'show_diagram':
            // items (with a kind) draw a shaped diagram; steps or a question use the base flow
            result = args.items ? showShapedDiagram(args) : await showDiagram(args);
            break;
          case 'show_chart':
            result = await showChart(args);
            break;
          case 'quick_stat':
            result = await quickStat(args);
            break;
          case 'add_image':
            result = await addImage(args);
            break;
          case 'add_point':
            result = addPoint(args);
            break;
          case 'set_style':
            result = setStyle(args);
            break;
          case 'adjust_slide':
            result = await adjustSlide(args);
            break;
          case 'undo':
            result = undo();
            break;
          case 'resume':
            result = resume();
            break;
          default:
            result = failed(`Unknown tool "${tool}".`);
        }
      } catch (error) {
        result = failed(`Something went wrong: ${error.message}`);
      }
    }

    pending = null; // whatever happened, the lookup is over; the snapshot below carries the result
    const outcome = {
      status: result.status,
      revision,
      message: result.message,
      slideId: slide?.slideId ?? null,
    };
    results.set(actionId, outcome);
    log.push({
      actionId,
      tool,
      args,
      via,
      status: outcome.status,
      message: outcome.message,
      revision,
      at: new Date(started).toISOString(),
      ms: Math.max(0, now() - started),
      ...(typeof action?.text === 'string' && action.text ? { text: action.text.slice(0, 300) } : {}),
    });
    if (log.length > LOG_LIMIT) log.splice(0, log.length - LOG_LIMIT);
    notify();
    return outcome;
  }

  /** Actions run strictly one at a time, in arrival order. */
  function dispatch(action) {
    const result = queue.then(() => run(action));
    queue = result.catch(() => {});
    return result;
  }

  /** Record a cue that could not be routed to any tool (private message only). */
  function note({ text, message, via = 'typed', status = 'needs_clarification' }) {
    const at = now();
    log.push({
      actionId: randomUUID(),
      tool: '',
      args: {},
      via,
      status,
      message,
      revision,
      at: new Date(at).toISOString(),
      ms: 0,
      ...(text ? { text: String(text).slice(0, 300) } : {}),
    });
    if (log.length > LOG_LIMIT) log.splice(0, log.length - LOG_LIMIT);
    notify();
    return { status, revision, message, slideId: slide?.slideId ?? null };
  }

  /**
   * Add a photo to a lesson slide that is already published. This is part of
   * that slide, not a new edit: it does not add an undo step, and it also
   * reaches the copies held for undo and for "back to the lesson".
   */
  function attachImage(slideId, image, request = null) {
    const task = queue.then(() => {
      if ((!image || typeof image.url !== 'string') && !request?.requestId) return false;
      const picture = image && typeof image.url === 'string' ? cleanPicture(image) : null;
      let touched = false;
      const apply = (target) => {
        if (!target || target.slideId !== slideId || target.kind !== 'lesson') return false;
        if (request?.requestId) {
          const slot = target.images?.find(item => item.position === request.position && item.requestId === request.requestId);
          if (!slot || slot.status !== 'pending') return false;
          if (!picture && !slot.position) target.images = target.images.filter(item => item !== slot);
          else Object.assign(slot, picture, {status:picture ? 'ready' : 'unavailable'});
          if (!slot.position && !target.image && picture) target.image = slot;
        } else {
          // A legacy single-photo lookup may still be in flight after a
          // positioned edit. Only its original layout can accept that result.
          if (target.images?.some(slot => slot.position)) return false;
          if (!addPictures(target,[picture])) return false;
        }
        touched = true;
        return true;
      };
      const live = apply(slide);
      apply(bookmark);
      for (const entry of undoStack) {
        apply(entry.slide);
        apply(entry.bookmark);
      }
      if (live) {
        revision += 1;
        notify();
      }
      return touched;
    });
    queue = task.catch(() => {});
    return task;
  }

  return { dispatch, snapshot, subscribe, note, setPending, attachImage };
}
