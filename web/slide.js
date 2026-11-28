import { renderDiagram } from './diagram.js';
// OnCue slide renderer, shared by the audience and presenter windows.
// No dependencies. Slide text only ever reaches the DOM through textContent.

import { drawGraph, drawDiagram } from './series.mjs';

export const STAGE_W = 1280;
export const STAGE_H = 720;

const MARK_KINDS = ['highlight', 'bold'];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function clampRange(range, length) {
  if (!range) return null;
  const start = Math.max(0, Math.min(length, Math.trunc(Number(range.start))));
  const end = Math.max(0, Math.min(length, Math.trunc(Number(range.end))));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return { start, end };
}

/**
 * Split text at every mark boundary (and at the focus range boundaries).
 * Offsets are half-open UTF-16 offsets into `text`.
 * @returns {Array<{text: string, start: number, end: number, highlight: boolean, bold: boolean, dim: boolean}>}
 */
export function segmentText(text, marks = [], focus = null) {
  const source = typeof text === 'string' ? text : '';
  const length = source.length;
  const clean = [];
  for (const mark of Array.isArray(marks) ? marks : []) {
    const range = clampRange(mark, length);
    if (range && MARK_KINDS.includes(mark.kind)) clean.push({ ...range, kind: mark.kind });
  }
  const focusRange = clampRange(focus, length);
  const cuts = new Set([0, length]);
  for (const mark of clean) {
    cuts.add(mark.start);
    cuts.add(mark.end);
  }
  if (focusRange) {
    cuts.add(focusRange.start);
    cuts.add(focusRange.end);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const segments = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const start = points[i];
    const end = points[i + 1];
    if (end <= start) continue;
    const covered = (kind) => clean.some((m) => m.kind === kind && m.start <= start && m.end >= end);
    segments.push({
      text: source.slice(start, end),
      start,
      end,
      highlight: covered('highlight'),
      bold: covered('bold'),
      dim: focusRange ? !(start >= focusRange.start && end <= focusRange.end) : false,
    });
  }
  return segments;
}

// Used only when a snapshot carries a spotlight sentence index without a range.
function sentenceRange(text, index) {
  const ranges = [];
  const re = /[^.!?]*[.!?]+["'”’)\]]*(\s+|$)|[^.!?]+$/g;
  let match;
  while ((match = re.exec(text)) && match[0].length) {
    const raw = match[0];
    const lead = raw.length - raw.trimStart().length;
    const body = raw.trim();
    if (body) ranges.push({ start: match.index + lead, end: match.index + lead + body.length });
  }
  return ranges[index] ?? null;
}

function renderText(target, block, focus, blur = false) {
  const segments = segmentText(block.text, block.marks, focus);
  // spotlight dims the rest of the paragraph; adjust_slide focus blurs it and marks the phrase
  const away = blur ? 'is-blur' : 'is-dim';
  const kept = blur && clampRange(focus, String(block.text ?? '').length) ? 'is-focus' : '';
  let run = null; // an open highlight element, so one highlight reads as one stroke
  let runDim = false;
  for (const seg of segments) {
    const state = seg.dim ? away : kept;
    if (seg.highlight) {
      if (!run || runDim !== seg.dim) {
        run = el('mark', state ? `mark-highlight ${state}` : 'mark-highlight');
        runDim = seg.dim;
        target.append(run);
      }
      if (seg.bold) run.append(el('span', 'mark-bold', seg.text));
      else run.append(document.createTextNode(seg.text));
      continue;
    }
    run = null;
    const classes = [];
    if (seg.bold) classes.push('mark-bold');
    if (state) classes.push(state);
    if (classes.length) target.append(el('span', classes.join(' '), seg.text));
    else target.append(document.createTextNode(seg.text));
  }
}

const ALIGNS = ['left', 'center', 'right'];
const SIZES = ['small', 'large'];

/**
 * Put the presentation background (snapshot.backdrop) on a page or a stage:
 * {color, ink} recolours every style; {image, ink} puts a photo behind the slides.
 * null goes back to the style's own background. web/look.css does the rest.
 */
export function applyBackdrop(host, backdrop) {
  if (!host) return;
  const clear = () => {
    for (const key of ['backdropInk', 'backdropKind', 'backdropMarker']) delete host.dataset[key];
    for (const name of ['--backdrop', '--backdrop-image', '--backdrop-credit']) host.style.removeProperty(name);
  };
  const image = backdrop && typeof backdrop === 'object' ? backdrop.image : null;
  if (image && typeof image.url === 'string' && /^(?:\/media\/[\w.\-]+|data:image\/[^"\\\s]+)$/.test(image.url)) {
    clear();
    host.dataset.backdropKind = 'image';
    host.dataset.backdropInk = 'light';
    host.style.setProperty('--backdrop-image', `url("${image.url}")`);
    const credit = String(image.credit ?? '').replace(/["\\\n\r]/g, '').trim().slice(0, 80);
    if (credit) host.style.setProperty('--backdrop-credit', `"Background ${credit.replace(/^Photo:/i, 'photo:')}"`);
    return;
  }
  const color = backdrop && typeof backdrop === 'object' && typeof backdrop.color === 'string' ? backdrop.color : '';
  if (!/^#[0-9a-f]{6}$/i.test(color)) return clear();
  clear();
  host.dataset.backdropKind = 'color';
  host.dataset.backdropInk = backdrop.ink === 'light' ? 'light' : 'dark';
  host.style.setProperty('--backdrop', color);
  // A yellow marker vanishes on yellow, gold, beige or tan: there the highlight is inverted instead.
  const n = parseInt(color.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const nearMarker = Math.hypot(r - 255, g - 224, b - 138) < 82;
  const yellowFamily = b < r * 0.5 && g > r * 0.55;
  if (host.dataset.backdropInk === 'dark' && (nearMarker || yellowFamily)) host.dataset.backdropMarker = 'invert';
}

function formatValue(value, unit) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  const rounded = Math.round(value * 10) / 10;
  return unit === 'percent' ? `${rounded}%` : rounded.toLocaleString('en-US');
}

function renderChart(chart, previousWidths) {
  const bars = Array.isArray(chart.bars) ? chart.bars.slice(0, 4) : [];
  const numeric = bars.map((b) => b.value).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const peak = numeric.length ? Math.max(...numeric) : null;
  const domainMax =
    Array.isArray(chart.domain) && Number(chart.domain[1]) > 0 ? Number(chart.domain[1]) : Math.max(peak ?? 0, 1);

  const root = el('div', 'chart');
  root.dataset.count = String(Math.max(bars.length, 1));
  if (chart.metricLabel) root.append(el('div', 'chart-label', chart.metricLabel));

  const rows = el('div', 'chart-rows');
  const animate = [];
  for (const bar of bars) {
    const row = el('div', 'bar-row');
    row.append(el('div', 'bar-name', bar.label ?? ''));
    const track = el('div', 'bar-track');
    const hasValue = typeof bar.value === 'number' && Number.isFinite(bar.value);
    if (hasValue) {
      const fraction = Math.max(0, Math.min(1, bar.value / domainMax));
      const fill = el('div', bar.value === peak ? 'bar is-lead' : 'bar');
      const width = `calc((100% - var(--value-reserve)) * ${fraction.toFixed(5)})`;
      const before = previousWidths?.get(String(bar.label));
      if (before != null && before !== width) {
        fill.style.width = before;
        animate.push([fill, width]);
      } else {
        fill.style.width = width;
      }
      fill.dataset.width = width;
      fill.dataset.label = String(bar.label);
      track.append(fill);
      const value = el('div', 'bar-value');
      value.append(el('span', 'bar-display', bar.display ?? formatValue(bar.value, chart.unit)));
      if (typeof bar.numerator === 'number' && typeof bar.denominator === 'number') {
        value.append(
          el('span', 'bar-detail', `${bar.numerator.toLocaleString('en-US')} of ${bar.denominator.toLocaleString('en-US')}`),
        );
      }
      track.append(value);
    } else {
      track.append(el('div', 'bar-empty', bar.display ?? 'No data'));
    }
    row.append(track);
    rows.append(row);
  }
  root.append(rows);

  const axis = el('div', 'chart-axis');
  const ticks = chart.unit === 'percent' && domainMax === 100 ? [0, 50, 100] : [0, domainMax];
  for (const tick of ticks) {
    const mark = el('span', 'chart-tick', formatValue(tick, chart.unit));
    mark.style.left = `${(tick / domainMax) * 100}%`;
    axis.append(mark);
  }
  root.append(axis);
  return { root, animate };
}

const FIT_STEPS = [1, 0.94, 0.88, 0.82, 0.77, 0.72, 0.67, 0.62, 0.58, 0.54, 0.5, 0.46, 0.42];

function headlineStart(length) {
  if (length <= 44) return 60;
  if (length <= 58) return 54;
  return 50;
}

/** Step type sizes down until the slide's content fits its 1280×720 frame. */
export function fitSlide(slideEl) {
  if (!slideEl || !slideEl.isConnected) return;
  const main = slideEl.querySelector('.slide-main');
  if (!main) return;
  const base = Number(slideEl.dataset.headlineSize) || 60;
  for (const step of FIT_STEPS) {
    slideEl.style.setProperty('--fit', String(step));
    slideEl.style.setProperty('--fs-headline', `${Math.max(30, Math.round(base * step))}px`);
    if (main.scrollHeight <= main.clientHeight + 1 && main.scrollWidth <= main.clientWidth + 1) break;
  }
  drawArrow(slideEl);
}

// adjust_slide arrow: one arrow drawn over the slide, aimed at a phrase, the title or a photo.
// It is measured from the laid-out slide, so it is redrawn whenever the slide is fitted.
const SVG_NS = 'http://www.w3.org/2000/svg';

function phraseRect(host, start, end) {
  const range = document.createRange();
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let at = 0;
  let open = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.data.length;
    if (!open && start < at + length) {
      range.setStart(node, Math.max(0, start - at));
      open = true;
    }
    if (open && end <= at + length) {
      range.setEnd(node, Math.max(0, end - at));
      const rects = [...range.getClientRects()].filter((r) => r.width > 0);
      if (!rects.length) return range.getBoundingClientRect();
      const line = rects.filter((r) => Math.abs(r.top - rects[0].top) < 4); // its first line
      const left = Math.min(...line.map((r) => r.left));
      const right = Math.max(...line.map((r) => r.right));
      return { left, right, top: rects[0].top, bottom: rects[0].bottom, width: right - left, height: rects[0].height };
    }
    at += length;
  }
  return null;
}

function arrowRect(slideEl, target) {
  if (target.element === 'image') {
    const img = slideEl.querySelector('.slide-figures img, .slide-gallery img, figure img');
    return img ? img.getBoundingClientRect() : null;
  }
  const id = target.element === 'headline' ? 'headline' : target.blockId;
  const host = [...slideEl.querySelectorAll('[data-block]')].find((node) => node.dataset.block === id);
  if (!host) return null;
  if (target.element === 'headline') return phraseRect(host, 0, host.textContent.length);
  return phraseRect(host, target.start, target.end);
}

export function drawArrow(slideEl) {
  if (!slideEl) return;
  slideEl.querySelector(':scope > .slide-arrow')?.remove();
  let target = null;
  try { target = JSON.parse(slideEl.dataset.arrow || 'null'); } catch { target = null; }
  if (!target || !slideEl.isConnected) return;
  const frame = slideEl.getBoundingClientRect();
  const hit = arrowRect(slideEl, target);
  if (!hit || !frame.width || !slideEl.offsetWidth) return;
  const scale = frame.width / slideEl.offsetWidth;
  const box = {
    left: (hit.left - frame.left) / scale,
    right: (hit.right - frame.left) / scale,
    top: (hit.top - frame.top) / scale,
    bottom: (hit.bottom - frame.top) / scale,
  };
  const W = slideEl.offsetWidth;
  const H = slideEl.offsetHeight;
  const midX = (box.left + box.right) / 2;
  const midY = (box.top + box.bottom) / 2;
  let tip;
  let tail;
  let bend;
  if (target.element === 'image') {
    // from the side that has room, aimed at the middle of the photo's edge
    const fromLeft = box.left > W - box.right;
    tip = { x: fromLeft ? box.left - 12 : box.right + 12, y: midY };
    tail = { x: tip.x + (fromLeft ? -120 : 120), y: tip.y - 70 };
    bend = { x: tip.x + (fromLeft ? -90 : 90), y: tip.y + 6 };
  } else if (target.element === 'headline' && W - box.right > 170) {
    tip = { x: box.right + 16, y: midY };
    tail = { x: tip.x + 120, y: tip.y - 46 };
    bend = { x: tip.x + 90, y: tip.y + 6 };
  } else {
    // from underneath when there is room below the words, otherwise from above
    const below = box.bottom + 96 < H - 84;
    const lean = midX > W / 2 ? -1 : 1; // the tail leans toward the middle of the slide
    tip = { x: midX, y: below ? box.bottom + 8 : box.top - 8 };
    tail = { x: midX + lean * 78, y: tip.y + (below ? 84 : -84) };
    bend = { x: midX + lean * 8, y: tip.y + (below ? 62 : -62) };
  }
  const angle = Math.atan2(tip.y - bend.y, tip.x - bend.x);
  const head = 22;
  const wing = (turn) => `${(tip.x - head * Math.cos(angle + turn)).toFixed(1)},${(tip.y - head * Math.sin(angle + turn)).toFixed(1)}`;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'slide-arrow');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('aria-hidden', 'true');
  const shaft = `M ${tail.x.toFixed(1)} ${tail.y.toFixed(1)} Q ${bend.x.toFixed(1)} ${bend.y.toFixed(1)} ${tip.x.toFixed(1)} ${tip.y.toFixed(1)}`;
  const headPath = `M ${wing(0.5)} L ${tip.x.toFixed(1)},${tip.y.toFixed(1)} L ${wing(-0.5)}`;
  for (const kind of ['halo', 'ink']) {
    for (const d of [shaft, headPath]) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', `slide-arrow-${kind}`);
      svg.append(path);
    }
  }
  slideEl.append(svg);
}

/**
 * Replace the container's content with one slide (a blank ivory frame for null).
 * A revision of the slide already showing animates its bars to the new widths.
 */
export function renderSlide(container, slide, options = {}) {
  const previous = container.querySelector(':scope > .slide');
  const root = el('div', 'slide');

  if (!slide || typeof slide !== 'object') {
    root.classList.add('slide-empty');
    container.replaceChildren(root);
    return root;
  }

  root.classList.add(
    slide.kind === 'comparison'
      ? 'slide-comparison'
      : slide.kind === 'stat'
        ? 'slide-stat'
        : slide.kind === 'diagram'
          ? 'slide-diagram'
          : slide.kind === 'pending'
            ? 'slide-pending'
            : 'slide-lesson',
  );
  root.dataset.slideId = String(slide.slideId ?? '');
  root.dataset.kind = String(slide.kind ?? '');

  const blocks = Array.isArray(slide.blocks) ? slide.blocks : [];
  const block = (id) => blocks.find((b) => b && b.id === id && typeof b.text === 'string' && b.text.trim());
  const headline = block('headline');
  const body = block('body');
  const example = block('example');

  // adjust_slide: how this slide is laid out (alignment, where the text and photos sit, focus).
  const look = slide.look && typeof slide.look === 'object' ? slide.look : {};
  const alignOf = (part) => {
    const value = look.align?.[part] ?? look.align?.all;
    return ALIGNS.includes(value) ? value : null;
  };
  const setAlign = (node, part) => {
    const value = alignOf(part);
    if (value) node.dataset.align = value;
  };
  // Focus: everything is blurred except one phrase. It wins over the reading spotlight.
  const focusBlock = look.focus && blocks.find((b) => b && b.id === look.focus.blockId && typeof b.text === 'string');
  const focusRange = focusBlock ? clampRange(look.focus, focusBlock.text.length) : null;
  const focusOn = (id) => (focusRange && focusBlock.id === id ? focusRange : null);
  if (focusRange) {
    root.classList.add('has-focus');
    // only a focus that has just been asked for animates in; later redraws of the slide do not
    const before = previous && previous.dataset.slideId === String(slide.slideId ?? '') ? previous.dataset.focus : null;
    root.dataset.focus = `${focusBlock.id}:${focusRange.start}:${focusRange.end}`;
    if (before !== root.dataset.focus) root.classList.add('focus-enter');
  }
  if (look.vertical === 'middle' || look.vertical === 'bottom') root.dataset.vertical = look.vertical;

  const main = el('div', 'slide-main');
  const rule = el('div', 'slide-rule');
  setAlign(rule, 'headline');
  main.append(rule);

  if (headline) {
    const h = el('h1', 'slide-headline');
    setAlign(h, 'headline');
    if (focusOn('headline')) h.classList.add('focus-host');
    h.dataset.block = 'headline';
    renderText(h, headline, focusOn('headline'), Boolean(focusOn('headline')));
    main.append(h);
    root.dataset.headlineSize = String(headlineStart(headline.text.length));
  }

  if (body) {
    const p = el('p', 'slide-body');
    setAlign(p, 'body');
    let focus = null;
    if (focusOn('body')) {
      focus = focusOn('body');
      p.classList.add('focus-host');
    } else if (!focusRange && slide.spotlight && (slide.spotlight.blockId ?? 'body') === 'body') {
      focus = slide.spotlight.range ?? sentenceRange(body.text, Number(slide.spotlight.sentence) || 0);
      if (focus) root.classList.add('has-spotlight');
    }
    p.dataset.block = 'body';
    renderText(p, body, focus, Boolean(focusOn('body')));
    main.append(p);
  }

  // Points pulled from what the presenter is saying, one short line each.
  const points = blocks.filter((b) => b && typeof b.id === 'string' && b.id.startsWith('point-') && typeof b.text === 'string' && b.text.trim());
  if (points.length) {
    const seenBefore = new Set([...(previous?.querySelectorAll('.slide-point') ?? [])].map((node) => node.dataset.id));
    const list = el('ul', 'slide-points');
    setAlign(list, 'points');
    for (const point of points) {
      const item = el('li', 'slide-point');
      item.dataset.id = point.id;
      if (previous && previous.dataset.slideId === root.dataset.slideId && !seenBefore.has(point.id)) item.classList.add('is-new');
      if (focusOn(point.id)) {
        item.classList.add('focus-host');
        list.classList.add('focus-host');
      }
      item.dataset.block = point.id;
      renderText(item, point, focusOn(point.id), Boolean(focusOn(point.id)));
      list.append(item);
    }
    main.append(list);
    root.classList.add('has-points');
  }

  if (example) {
    const panel = el('div', 'slide-example');
    setAlign(panel, 'example');
    panel.append(el('div', 'example-label', 'Example'));
    const text = el('p', 'example-text');
    if (focusOn('example')) {
      panel.classList.add('focus-host');
      text.classList.add('focus-host');
    }
    text.dataset.block = 'example';
    renderText(text, example, focusOn('example'), Boolean(focusOn('example')));
    panel.append(text);
    main.append(panel);
  }

  // A quick statistic: one large figure with what it measures underneath.
  if (slide.stat && typeof slide.stat === 'object' && String(slide.stat.value ?? '').trim()) {
    const hero = el('div', 'stat-hero');
    hero.append(el('span', 'stat-value', String(slide.stat.value).trim()));
    const unit = String(slide.stat.unit ?? '').trim();
    if (unit) hero.append(el('span', 'stat-unit', unit));
    main.append(hero);
    const label = [String(slide.stat.label ?? '').trim(), String(slide.stat.year ?? '').trim()]
      .filter(Boolean)
      .join(' · ');
    if (label) main.append(el('p', 'stat-label', label));
    // On a lesson slide the figure is a callout under the text, not the whole slide.
    if (slide.kind !== 'stat') root.classList.add('has-callout');
  }

  // Slot names fix the column even when a fetch completes later than its neighbour.
  // An absent legacy array leaves the original single-image layout intact.
  const positioned = Array.isArray(slide.images) ? slide.images : [];
  let gallery = null;
  if (positioned.length) {
    gallery = el('div', 'slide-gallery');
    for (const side of ['left', 'right']) {
      const slot = positioned.find(image => image?.position === side);
      if (!slot) continue;
      const figure = el('figure', 'gallery-figure');
      figure.dataset.position = side;
      const label = slot.label || slot.query || slot.alt || '';
      const frame = el('div', 'gallery-frame');
      if (typeof slot.url === 'string' && /^(\/media\/|\/fixtures\/|data:image\/(?:png|jpeg|webp);base64,)/.test(slot.url)) {
        const img = el('img');
        img.alt = slot.alt || label;
        img.decoding = 'async';
        img.addEventListener('error', () => { frame.textContent = 'Photo unavailable'; });
        img.src = slot.url;
        frame.append(img);
      } else if (slot.status === 'unavailable') frame.textContent = 'Photo unavailable';
      const caption = el('figcaption', 'gallery-caption');
      caption.append(el('span', 'gallery-subject', label));
      if (slot.credit) caption.append(el('span', 'gallery-credit', slot.credit));
      figure.append(frame, caption);
      gallery.append(figure);
    }
    if (gallery.childElementCount) {
      root.classList.add('has-positioned-images');
      if (SIZES.includes(look.image?.size)) root.dataset.gallerySize = look.image.size;
    } else gallery = null;
  }

  // A photo beside the lesson text. It is served by the local OnCue server, and
  // appears only once it has loaded, so a slow or broken image never shows.
  const pictures = (Array.isArray(slide.images) && slide.images.length ? slide.images : slide.image ? [slide.image] : [])
    .filter((picture) => picture && typeof picture.url === 'string' && /^(\/media\/|data:image\/|https?:\/\/)/.test(picture.url))
    .slice(0, 3);
  if (!gallery && pictures.length) {
    const column = el('div', `slide-figures count-${pictures.length}`);
    const shownBefore = new Set(
      [...(previous?.querySelectorAll('.slide-figure.is-shown') ?? [])].map((node) => node.dataset.url),
    );
    const hosts = [];
    for (const [index, picture] of pictures.entries()) {
      const figure = el('figure', 'slide-figure');
      const own = look.image?.each?.[index + 1];
      if (pictures.length > 1 && SIZES.includes(own)) figure.dataset.size = own;
      const img = document.createElement('img');
      img.alt = String(picture.alt ?? '');
      img.decoding = 'async';
      figure.append(img);
      figure.dataset.url = picture.url;
      if (shownBefore.has(picture.url)) figure.classList.add('is-shown', 'no-fade');
      img.addEventListener('load', () => figure.classList.add('is-shown'));
      img.addEventListener('error', () => {
        figure.remove();
        const left = column.querySelectorAll('.slide-figure').length;
        column.className = `slide-figures count-${left}`;
        if (left === 0) {
          column.remove();
          root.classList.remove('has-image');
        }
        fitSlide(root);
      });
      img.src = picture.url;
      column.append(figure);
      const host = String(picture.credit ?? '').replace(/^Photo:\s*/i, '').trim();
      if (host && !hosts.includes(host)) hosts.push(host);
    }
    if (hosts.length) column.append(el('div', 'figure-credit', `Photo${hosts.length > 1 ? 's' : ''}: ${hosts.join(', ')}`));
    root.classList.add('has-image');
    // An explicit placement or size (adjust_slide) switches to the layouts in web/look.css;
    // "auto" keeps the style's own side. In the center the photos sit in the text flow,
    // under the title.
    const place = look.image && typeof look.image === 'object' ? look.image : null;
    if (place && (place.position || place.size || place.each)) {
      root.dataset.imgpos = ['left', 'right', 'center', 'top', 'bottom'].includes(place.position) ? place.position : 'auto';
      if (SIZES.includes(place.size)) root.dataset.imgsize = place.size;
    }
    if (root.dataset.imgpos === 'center') {
      const title = main.querySelector('.slide-headline') ?? main.querySelector('.slide-rule');
      title.after(column);
    } else root.append(column);
  }

  // A base flow (steps only, e.g. researched from the web) uses the series drawing;
  // a diagram with a kind and items uses the shaped renderer below.
  const shaped = Boolean(slide.diagram && slide.diagram.kind && Array.isArray(slide.diagram.items));
  if (slide.graph || (slide.diagram && !shaped)) {
    const graph = slide.diagram ? drawDiagram(slide.diagram) : drawGraph(slide.graph);
    graph.className = 'series-plot';
    main.append(graph);
  }

  let animate = [];
  // A diagram of the idea: steps, a cycle, a hub, two sides, a timeline or a pyramid.
  if (shaped) {
    const same = previous && previous.dataset.slideId === root.dataset.slideId;
    const shown = same ? new Set([...previous.querySelectorAll('[data-label]')].map((part) => part.dataset.label)) : null;
    main.append(renderDiagram(slide.diagram, shown));
  }

  if (slide.chart && typeof slide.chart === 'object') {
    let previousWidths = null;
    if (previous && previous.dataset.slideId === root.dataset.slideId) {
      previousWidths = new Map();
      for (const bar of previous.querySelectorAll('.bar')) previousWidths.set(bar.dataset.label, bar.dataset.width);
    }
    const built = renderChart(slide.chart, previousWidths);
    animate = built.animate;
    main.append(built.root);
  }

  // While something is being looked up nothing grey or half-made is drawn. A slide
  // that is on its way shows only its title; a figure or photos joining the current
  // slide simply appear when they are ready. The status dot shows that work is going on.
  const foot = el('div', 'slide-foot');
  const source = typeof slide.source === 'string' ? slide.source.trim() : '';
  foot.append(el('div', 'slide-source', !source || slide.kind === 'graph' || /^source\b/i.test(source) ? source : `Source: ${source}`));
  const brand = el('div', 'slide-brand');
  brand.append(el('span', 'slide-brand-dot'), document.createTextNode('OnCue'));
  foot.append(brand);

  root.append(main);
  if (gallery) root.append(gallery);
  root.append(foot);
  // A brand-new slide builds up in order: the title first, then the text, then
  // anything else (points, example, figure, diagram, chart), then photos.
  if (options.reveal) root.classList.add('is-revealing');
  if (look.arrow && typeof look.arrow === 'object') {
    root.dataset.arrow = JSON.stringify(look.arrow);
    root.addEventListener('load', () => drawArrow(root), true); // a photo arriving moves things
  }
  container.replaceChildren(root);
  fitSlide(root);

  if (animate.length) {
    void root.offsetWidth; // commit the starting widths so the change transitions
    for (const [fill, width] of animate) fill.style.width = width;
  }
  return root;
}

function refitAll() {
  for (const node of document.querySelectorAll('.slide')) fitSlide(node);
}
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.addEventListener?.('loadingdone', refitAll);
  document.fonts.ready?.then(refitAll);
}

/**
 * Scale a fixed 1280×720 stage to fit its parent: centred, letterboxed.
 * Re-runs when the parent or the window resizes. Returns a stop function.
 */
export function fitStage(stage) {
  const parent = stage.parentElement;
  const apply = () => {
    const width = parent.clientWidth;
    const height = parent.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(width / STAGE_W, height / STAGE_H);
    const x = (width - STAGE_W * scale) / 2;
    const y = (height - STAGE_H * scale) / 2;
    stage.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${scale.toFixed(5)})`;
  };
  apply();
  window.addEventListener('resize', apply);
  let observer = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(apply);
    observer.observe(parent);
  }
  return () => {
    window.removeEventListener('resize', apply);
    observer?.disconnect();
  };
}

function fontsReady() {
  if (!document.fonts?.load) return Promise.resolve();
  const loads = Promise.all([document.fonts.load('400 34px Inter'), document.fonts.load('700 60px Inter')]);
  const timeout = new Promise((resolve) => setTimeout(resolve, 1200));
  return Promise.race([loads, timeout]).catch(() => {});
}

/**
 * A stage that keeps the last complete frame until the next one is ready.
 * A new slide (different slideId or kind) cross-fades in 150 ms; a revision of
 * the same slide is updated in place.
 */
export function createSlideView(stage) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let current = null;
  let currentKey = null;

  function show(slide) {
    const key = slide ? `${slide.slideId}|${slide.kind}` : 'empty';
    if (current && key === currentKey) {
      renderSlide(current, slide);
      return;
    }
    const layer = el('div', 'oncue-layer');
    layer.style.opacity = '0';
    stage.append(layer);
    // Stagger the parts of a new slide, except on first load and when it replaces
    // a title that was already showing while its content was being looked up.
    const reveal = Boolean(current) && Boolean(slide) && slide.kind !== 'pending' && !String(currentKey).startsWith('pending:');
    renderSlide(layer, slide, { reveal });
    const hadFrame = Boolean(current);
    current = layer;
    currentKey = key;

    fontsReady().then(() => {
      if (!layer.isConnected) return;
      fitSlide(layer.querySelector('.slide'));
      const dropOlder = () => {
        while (layer.previousElementSibling) layer.previousElementSibling.remove();
      };
      if (!hadFrame || reduced.matches) {
        layer.style.opacity = '1';
        dropOlder();
        return;
      }
      layer.classList.add('is-fading');
      void layer.offsetWidth;
      layer.style.opacity = '1';
      setTimeout(dropOlder, 190);
    });
  }

  return { show };
}

/** The fixture name from `?fixture=…`, or null when talking to the server. */
export function fixtureName() {
  return new URLSearchParams(window.location.search).get('fixture');
}

/**
 * Deliver snapshots to `onSnapshot`: from web/fixtures.js in fixture mode (no
 * network at all), otherwise from /api/snapshot and the /api/events stream.
 * Out-of-date snapshots are dropped. `onStatus` gets "fixture" | "live" | "offline".
 */
export function connectSnapshots({ onSnapshot, onStatus = () => {} }) {
  const fixture = fixtureName();
  if (fixture != null) {
    onStatus('fixture');
    import('/web/fixtures.js')
      .then((mod) => {
        const all = mod.fixtures ?? mod.default ?? {};
        onSnapshot(all[fixture] ?? all.lesson);
      })
      .catch(() => {});
    return;
  }

  let sessionId = null;
  let revision = -1;
  const accept = (snapshot) => {
    if (!snapshot || typeof snapshot !== 'object' || typeof snapshot.revision !== 'number') return;
    if (snapshot.sessionId === sessionId && snapshot.revision < revision) return;
    sessionId = snapshot.sessionId;
    revision = snapshot.revision;
    try {
      onSnapshot(snapshot);
    } catch (error) {
      // a rendering fault is not a connection fault: report it, keep the link "live"
      console.error('OnCue could not render a snapshot:', error);
    }
  };

  const refetch = () =>
    fetch('/api/snapshot', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((snapshot) => {
        if (snapshot) {
          accept(snapshot);
          onStatus('live');
        }
      })
      .catch(() => onStatus('offline'));

  let source = null;
  let retry = null;
  const open = () => {
    source = new EventSource('/api/events');
    source.addEventListener('open', () => {
      onStatus('live');
      refetch();
    });
    source.addEventListener('snapshot', (event) => {
      try {
        accept(JSON.parse(event.data));
        onStatus('live');
      } catch {
        // a malformed frame is ignored; the last complete frame stays up
      }
    });
    source.addEventListener('error', () => {
      onStatus('offline');
      if (source.readyState === EventSource.CLOSED) {
        source.close();
        clearTimeout(retry);
        retry = setTimeout(open, 1500);
      }
    });
  };

  refetch();
  open();
}
