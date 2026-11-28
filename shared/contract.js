// Shared contract for OnCue: tool names, argument schemas and validation.
// The VoiceOS manifest (integrations/voiceos/voiceos.integration.json) must
// declare the same tools; test/adapter.test.js checks that they match.

import { CONTROL_DECK, validateControlDeck } from './studio-control.js';
import { diagramTool, checkDiagram } from './diagram.js';
import { chartTool, checkSeries } from './series.js';

export const PORT_DEFAULT = 4717;

export const STATUSES = ['applied', 'needs_clarification', 'stale', 'failed', 'held'];

/** Looks for the whole live presentation. The first is the default. */
export const STYLES = [
  { id: 'paper', name: 'Paper', words: 'plain, classic, default, light, clean, original' },
  { id: 'midnight', name: 'Midnight', words: 'dark, night, black, dark mode, cinematic' },
  { id: 'bold', name: 'Bold', words: 'bold, loud, punchy, yellow, high energy, poster' },
  { id: 'editorial', name: 'Editorial', words: 'elegant, magazine, serif, classy, formal, newspaper' },
  { id: 'fresh', name: 'Fresh', words: 'fresh, green, modern, minimal, friendly, bright' },
  { id: 'sunset', name: 'Sunset', words: 'warm, sunset, colourful, playful, pink, orange, fun' },
];
export const STYLE_IDS = STYLES.map((style) => style.id);

const positionedImages = {
  type: 'array', minItems: 1, maxItems: 2,
  description: 'One photo search per position. Use both for a visual comparison. Name each exact subject, including its brand when requested.',
  items: {
    type: 'object', required: ['position', 'query'], additionalProperties: false,
    properties: {
      position: { type: 'string', enum: ['left', 'right'] },
      query: { type: 'string', minLength: 1, maxLength: 80, description: 'The exact subject to photograph.' },
    },
  },
};

export const TOOLS = [
  {
    name: 'show_slide',
    title: 'Show a slide',
    description:
      'STAGE RULE: the user is presenting live and can only see the slide, so never answer in speech or text; every request ends with a slide tool call, and this is the one to use when no other fits. Put a new teaching slide on the audience screen. Use this for ANY question, topic, idea or point the presenter raises while presenting, in whatever words they use: "what is marketing?", "so what is the actual point of an MCP?", "give me an example of that", "explain it more simply", "now for experts". Do not answer out loud. If the request needs current facts you may look them up first, but the result goes on the slide: YOU write the slide and pass it in headline, body and example. Write for the stated audience (simple words and familiar things for children, precise terms for specialists; curious adults if none was stated). Be accurate and do not include statistics, dates or quotes you are not certain of. Use images to position photos. For a change to the current slide, use edit_current_slide. Requests to change the background, move or resize text or pictures, or blur/focus part of the slide are NOT topics and never a new slide: use adjust_slide. Plain text only, no markdown.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          description: 'The question, topic or point, in the presenter\'s own words as spoken.',
        },
        headline: {
          type: 'string',
          maxLength: 70,
          description: 'The slide title: the idea as a short title or question, at most 60 characters, no trailing period.',
        },
        body: {
          type: 'string',
          maxLength: 260,
          description:
            'The explanation you wrote: 2 or 3 short complete sentences, at most 240 characters in total, pitched at the audience.',
        },
        example: {
          type: 'string',
          maxLength: 160,
          description: 'One concrete everyday example or analogy, one sentence, at most 150 characters.',
        },
        images: positionedImages,
        image_queries: {
          type: 'array',
          maxItems: 3,
          items: { type: 'string', maxLength: 80 },
          description:
            'One photo by default, up to three if the presenter asks for several. Each entry is two to five plain words naming a real, photographable thing that illustrates the slide, e.g. "lemonade stand", "Golden Gate Bridge", "honeybee on flower". OnCue finds the photos. Omit for purely abstract ideas.',
        },
        audience: {
          type: 'string',
          description:
            'Who the slide is for, if the presenter said so (e.g. "fourth graders", "senior engineers"). Omit to keep the current audience.',
        },
        focus: {
          type: 'string',
          description:
            'Optional angle the presenter asked for: "example", "simpler", "more detail", "steps".',
        },
      },
      required: ['topic', 'headline', 'body'],
    },
  },
  {
    name: 'edit_current_slide',
    title: 'Edit the current slide',
    description: 'Update the teaching slide already on screen. Use for adding, replacing or positioning pictures and revising slide wording. Keep every unspecified field. For "add images on both sides", supply a left and right query if known or pass image_layout: "both_sides" to use the two subjects on screen. Do not create a new slide.',
    inputSchema: {
      type: 'object',
      properties: {
        images: positionedImages,
        image_layout: { type: 'string', enum: ['both_sides'], description: 'Derive two subjects from the current comparison when no explicit image queries were supplied.' },
        headline: { type: 'string', minLength: 1, maxLength: 70 },
        body: { type: 'string', minLength: 1, maxLength: 260 },
        example: { type: 'string', maxLength: 160, description: 'An empty string removes the example.' },
      },
    },
  },
  {
    name: 'format_text',
    title: 'Highlight or bold a phrase',
    description:
      'Highlight, bold, or clear the emphasis on an exact word or phrase that is visible on the current slide. Use when the presenter says things like "highlight ump", "bold 1998", "make customers stand out", "underline that word", "remove the highlight from ump". The phrase must be the exact words on the slide.',
    inputSchema: {
      type: 'object',
      properties: {
        phrase: { type: 'string', description: 'The exact word or phrase on the slide.' },
        mark: {
          type: 'string',
          enum: ['highlight', 'bold'],
          description: 'Which emphasis. Defaults to highlight.',
        },
        operation: {
          type: 'string',
          enum: ['apply', 'clear'],
          description: 'apply adds the emphasis, clear removes it. Defaults to apply.',
        },
        occurrence: {
          type: 'integer',
          minimum: 1,
          description:
            'Only when the phrase appears more than once and the presenter says which one ("the second one"): 1 for the first, 2 for the second.',
        },
      },
      required: ['phrase'],
    },
  },
  {
    name: 'spotlight',
    title: 'Reading spotlight',
    description:
      'Move a reading spotlight through the current slide one sentence at a time so the audience can follow along. Use for "spotlight the first sentence", "one sentence down", "next sentence", "go back a sentence", "clear the spotlight", "show the whole paragraph again".',
    inputSchema: {
      type: 'object',
      properties: {
        move: {
          type: 'string',
          enum: ['start', 'next', 'previous', 'clear'],
          description:
            'start focuses the first sentence, next and previous move by one sentence, clear shows the full text again.',
        },
      },
      required: ['move'],
    },
  },
  {
    name: 'query_data',
    title: 'Show a chart from the data',
    description:
      'Answer a question that needs numbers by showing a chart computed from the loaded attendance data (registrations, check-ins and no-shows by day and ticket type). Use for "compare no-shows for free and paid tickets", "how many people checked in?", "what about Saturday only?", "same chart for Sunday", "all days again". For a follow-up filter on the chart already showing, pass only filters. Never invent numbers yourself.',
    inputSchema: {
      type: 'object',
      properties: {
        metric: {
          type: 'string',
          description:
            'What to measure: registrations, check_ins, no_shows, no_show_rate or check_in_rate. Omit on a follow-up to keep the current one.',
        },
        groupBy: {
          type: 'string',
          description: 'What to compare across: ticket_type or day. Omit to keep the current one.',
        },
        filters: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Values to restrict to, e.g. ["Saturday"] or ["Paid"]. Use ["all"] to remove filters.',
        },
      },
    },
  },
  chartTool,
  // One diagram tool. shared/diagram.js defines the base (a titled list of steps, or a
  // question to research on the web); the shapes below (cycle, hub, versus, timeline,
  // pyramid, and items with detail) extend it.
  {
    ...diagramTool,
    title: 'Draw a diagram of the idea',
    description:
      'Visualise an idea as a diagram on the audience screen. Use when the presenter describes something with a shape: steps in order ("first you ask, then you build, then you sell") -> flow; a loop that repeats ("water evaporates, forms clouds, rains, and it starts again") -> cycle; one idea with several parts or factors around it ("marketing has four parts: product, price, place and promotion") -> hub; two things compared ("renting versus buying", "hamburgers on one side, cheeseburgers on the other") -> versus; events in time ("in 1998 …, then in 2007 …, and today …") -> timeline; levels or priorities from top to bottom ("at the top the few big customers, then …, at the base everyone else") -> pyramid. Also use for "draw that", "show how that works", "can we see that as a diagram". Write short labels yourself from what was said and from accurate general knowledge of the subject. To extend the diagram that is showing, call this again with ALL its items plus the new one. For a plain ordered process you may instead pass title and steps (a list of short strings). When asked to FIND or look up a diagram of a documented process, pass only question and OnCue searches the web for a source and draws it. For a Venn comparison use kind venn with two group names and label every item: 1 for left only, 2 for right only, 0 for both. Use show_chart for measured values.',
    inputSchema: {
      type: 'object',
      properties: {
        ...diagramTool.inputSchema.properties,
        kind: { type: 'string', enum: ['flow', 'cycle', 'hub', 'versus', 'timeline', 'pyramid', 'venn'] },
        items: {
          type: 'array',
          minItems: 2,
          maxItems: 6,
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', maxLength: 32, description: 'One to four words. For a timeline, the year or date.' },
              detail: { type: 'string', maxLength: 64, description: 'Optional few words of explanation. For a timeline, what happened.' },
              group: { type: 'integer', enum: [0, 1, 2], description: 'For versus or venn, 1 is left, 2 is right. For venn, 0 is the intersection.' },
            },
            required: ['label'],
          },
          description: 'Two to six parts, in order. For a pyramid, the top level first.',
        },
        center: { type: 'string', maxLength: 32, description: 'hub (and optionally cycle) only: the idea in the middle, one to three words.' },
        groups: {
          type: 'array',
          minItems: 2,
          maxItems: 2,
          items: { type: 'string', maxLength: 28 },
          description: 'versus or venn: the names of the two sides.',
        },
      },
    },
  },
  {
    name: 'set_style',
    title: 'Change the look of the presentation',
    description:
      'Change the visual style of the whole presentation (colours, type and layout) without changing any content. Use for "switch to the dark style", "make it look more elegant", "use the bold one", "something more playful", "go back to the plain look", "try a different style". Styles: paper (plain, light, the default), midnight (dark), bold (loud yellow poster), editorial (elegant serif magazine), fresh (green, modern, minimal), sunset (warm, colourful, playful). Use "next" when the presenter just wants a different one. This is for a NAMED overall look; for a specific background colour or a picture as the background ("make the background blue", "a picture of mountains behind it") use adjust_slide instead.',
    inputSchema: {
      type: 'object',
      properties: {
        style: {
          type: 'string',
          enum: ['paper', 'midnight', 'bold', 'editorial', 'fresh', 'sunset', 'next'],
          description: 'The style to switch to, or "next" for the next one in the list.',
        },
      },
      required: ['style'],
    },
  },
  {
    name: 'adjust_slide',
    title: 'Change how the slide looks',
    description:
      'For any request about the APPEARANCE or LAYOUT of what is already on screen: the background, where the text or the pictures sit, how big a picture is, or blurring everything except one phrase. Such a request must NEVER become a new slide and never changes the words: call this instead of show_slide. Use for "change the background to blue", "make the background a picture of mountains", "move the text to the center", "center the title", "put that sentence in the middle", "move the image to the center and make it bigger", "make the picture smaller and put it on the left", "blur everything except \'people who need it\'", "just focus on the word discover", "unblur it", "put the text back where it was". One call can change several things at once (image_position and image_size together). For "move the text to the center / the middle" pass both text_align "center" and text_position "middle". "Unblur", "stop focusing" -> focus "none". "Put it back", "back to normal" -> reset true. How it differs from the other tools: a named overall look ("dark style", "more elegant") -> set_style, but a specific colour or a picture for the background -> here; highlight or bold a word -> format_text; reading sentence by sentence -> spotlight, but "blur everything except ..." or "focus on just ..." -> focus here; adding a new picture to the slide -> add_image, moving or resizing the ones already there -> here.',
    inputSchema: {
      type: 'object',
      properties: {
        background: {
          type: 'string',
          description: 'A background colour for the whole presentation: "blue", "dark green", "navy", "light grey", "black", or a hex code such as "#102030". "default" goes back to the style\'s own background.',
        },
        background_image: {
          type: 'string',
          description: 'A photo to put behind the whole presentation: two to six plain words naming a real, photographable scene, e.g. "mountains at sunset". OnCue finds the photo.',
        },
        text_align: { type: 'string', enum: ['left', 'center', 'right'], description: 'Horizontal alignment of the text.' },
        text_position: { type: 'string', enum: ['top', 'middle', 'bottom'], description: 'Where the text sits vertically on the slide.' },
        text_part: {
          type: 'string',
          description: 'Which text text_align applies to: "all" (default), "headline" (the title), "body", "points", "example", or an exact phrase on the slide (its block is aligned).',
        },
        image_position: {
          type: 'string',
          enum: ['left', 'right', 'center', 'top', 'bottom'],
          description: 'Where the slide\'s photo or photos sit. center makes the photo the main visual with the title above it.',
        },
        image_size: {
          type: 'string',
          enum: ['small', 'medium', 'large', 'bigger', 'smaller'],
          description: 'How big the photos are. bigger and smaller move one step from the current size.',
        },
        image_which: { type: 'integer', minimum: 1, maximum: 3, description: 'Only to resize ONE photo when the slide has several: 1 is the first. Omit to change them all together.' },
        focus: {
          type: 'string',
          description: 'The exact word or phrase on the slide to keep sharp while everything else is blurred and dimmed. "none" removes the blur.',
        },
        arrow: {
          type: 'string',
          description: 'Draw an arrow on the slide pointing at this: an exact word or phrase on the slide, or "title", or "picture". "none" removes the arrow. Use for "add an arrow pointing at discover", "draw an arrow to the picture", "make an arrow at the title".',
        },
        reset: { type: 'boolean', description: 'true removes every adjustment on this slide and the background.' },
      },
    },
  },
  {
    name: 'add_point',
    title: 'Add a point to the slide',
    description:
      'Add one short line of text to the slide that is showing, capturing the point the presenter just made about it. Use while the presenter keeps talking about the current subject and says something worth seeing: a reason, a fact, a step, a takeaway ("and the big thing is that it is simpler", "it also costs less to make", "the first step is to ask people what they want"). Write the point in 3 to 10 plain words taken from what they said; do not add facts or numbers they did not say.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', maxLength: 90, description: 'The point as a short line, 3 to 10 words, no trailing period.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'add_image',
    title: 'Add photos to the slide',
    description:
      'Add one to three photos to the slide that is showing now, without changing its text. Use for "add a picture of a lemonade stand", "put a photo of the CN Tower on this", "add three images", "show me what that looks like". If the presenter does not name subjects ("add three random images"), choose concrete, photographable subjects that fit the current slide. For an explicit request to generate an original image, supply generate_prompt instead of queries.',
    inputSchema: {
      type: 'object',
      properties: {
        generate_prompt: {type:'string',maxLength:1000,description:'Generate one original illustration only when explicitly requested.'},
        queries: {
          type: 'array',
          minItems: 1,
          maxItems: 3,
          items: { type: 'string', maxLength: 80 },
          description: 'One entry per photo: two to five plain words naming a real, photographable thing.',
        },
      },
    },
  },
  {
    name: 'quick_stat',
    title: 'Look up a quick statistic',
    description:
      'Look up ONE real-world number on the web and put it on screen with its source. Use when the presenter asks for a fact or figure that is NOT in the attendance data: "add a statistic on teen screen time", "how many people live in Canada?", "what share of startups fail?", "how tall is the CN Tower?". Pass the question as spoken. Never supply the number yourself; OnCue looks it up and cites the source. The figure is added to the lesson slide that is showing; set placement to "new" only if the presenter asks for a separate slide.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The question to answer with one number, as the presenter asked it.' },
        placement: {
          type: 'string',
          enum: ['slide', 'new'],
          description: 'slide (default) adds the figure to the current lesson slide; new makes a separate big-figure slide.',
        },
      },
      required: ['question'],
    },
  },
  {
    name: 'undo',
    title: 'Undo the last slide change',
    description:
      'Undo the most recent change to the audience slide. Use for "undo", "undo that", "go back", "that was wrong, take it back".',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'resume',
    title: 'Back to the lesson',
    description:
      'Return to the lesson slide that was showing before a chart or data question, with its highlights intact. Use for "back to the lesson", "back to where we were", "return to my slide", "let\'s continue".',
    inputSchema: { type: 'object', properties: {} },
  },
  CONTROL_DECK,
];

const byName = new Map(TOOLS.map((t) => [t.name, t]));

export function getTool(name) {
  return byName.get(name) ?? null;
}

function cleanString(value, max = 400) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Up to three photo subjects from a string, a comma list or an array. */
function cleanQueries(value) {
  let list = value;
  if (typeof list === 'string') list = list.split(/\s*[,;]\s*|\s+and\s+(?=\S+\s*$)/);
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const query = cleanString(typeof item === 'string' ? item : '', 80);
    if (!query || seen.has(query.toLowerCase())) continue;
    seen.add(query.toLowerCase());
    out.push(query);
    if (out.length === 3) break;
  }
  return out;
}

function parseImages(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 2) return {ok:false, message:'Supply one or two positioned photo searches.'};
  const positions = new Set();
  const images = [];
  for (const entry of raw) {
    const query = cleanString(entry?.query, 80);
    const position = entry?.position;
    if (!query || !['left', 'right'].includes(position) || positions.has(position)) {
      return {ok:false, message:'Each image needs a search query and a distinct left or right position.'};
    }
    images.push({position, query});
    positions.add(position);
  }
  return {ok:true, images};
}

function pickEnum(value, allowed, fallback) {
  const v = cleanString(value, 40).toLowerCase();
  if (!v) return { ok: true, value: fallback };
  if (allowed.includes(v)) return { ok: true, value: v };
  return { ok: false };
}

/**
 * Validate and normalise tool arguments.
 * @returns {{ok: true, args: object} | {ok: false, message: string}}
 */
export function validateArgs(tool, rawArgs) {
  if (!byName.has(tool)) {
    return { ok: false, message: `Unknown tool "${tool}".` };
  }
  const a = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
  switch (tool) {
    case 'show_slide': {
      // The caller normally writes the wording (VoiceOS's own agent does, so no
      // API usage is spent on slide text). Without it OnCue writes from the topic.
      const headline = cleanString(a.headline ?? a.title, 100);
      const body = cleanString(a.body, 480);
      const example = cleanString(a.example, 260);
      const topic = cleanString(a.topic ?? a.question) || headline;
      if (!topic) return { ok: false, message: 'Say what the slide should be about.' };
      const args = { topic };
      const audience = cleanString(a.audience, 120);
      const focus = cleanString(a.focus, 160);
      if (audience) args.audience = audience;
      if (focus) args.focus = focus;
      if (body) {
        args.headline = headline || topic.slice(0, 100);
        args.body = body;
        if (example) args.example = example;
      }
      if (a.images !== undefined) {
        const parsed = parseImages(a.images);
        if (!parsed.ok) return parsed;
        args.images = parsed.images;
      }
      const queries = cleanQueries(a.image_queries ?? a.imageQueries ?? a.image_query ?? a.imageQuery);
      if (queries.length) args.image_queries = queries;
      return { ok: true, args };
    }
    case 'show_diagram': {
      // A titled list of steps, or a question to research, is the base tool's shape.
      if (a.kind === 'venn' && a.question && a.items === undefined) {
        const checked = checkDiagram({question:a.question});
        if (checked.ok) checked.args.kind = 'venn';
        return checked;
      }
      const shaped = a.items !== undefined || (a.kind !== undefined && String(a.kind).toLowerCase() !== 'flow');
      if (!shaped) return checkDiagram(a);
      const title = cleanString(a.title ?? a.headline ?? a.topic, 70).replace(/\.$/, '');
      if (!title) return { ok: false, message: 'Say what the diagram is about.' };
      const kind = pickEnum(a.kind ?? a.type, ['flow', 'cycle', 'hub', 'versus', 'timeline', 'pyramid', 'venn'], 'flow');
      if (!kind.ok) return { ok: false, message: 'A diagram can be a flow, cycle, hub, versus, timeline, pyramid or Venn.' };
      const raw = Array.isArray(a.items) ? a.items : Array.isArray(a.steps) ? a.steps : [];
      const items = [];
      for (const entry of raw) {
        const source = typeof entry === 'string' ? { label: entry } : entry && typeof entry === 'object' ? entry : {};
        const label = cleanString(source.label ?? source.title ?? source.name, 32).replace(/[.;,]+$/, '');
        if (!label) continue;
        const item = { label };
        const detail = cleanString(source.detail ?? source.description ?? source.text, 64);
        if (detail && detail.toLowerCase() !== label.toLowerCase()) item.detail = detail;
        const group = Number(source.group);
        if (kind.value === 'venn' && ![0,1,2].includes(source.group)) return {ok:false,message:'Assign each Venn item to the left, right or overlap.'};
        if (group === 1 || group === 2 || (kind.value === 'venn' && group === 0)) item.group = group;
        items.push(item);
        if (items.length === 6) break;
      }
      if (items.length < 2) return { ok: false, message: 'A diagram needs at least two parts.' };
      const args = { title, kind: kind.value, items };
      const center = cleanString(a.center ?? a.centre, 32);
      if (center && (kind.value === 'hub' || kind.value === 'cycle')) args.center = center;
      if (kind.value === 'hub' && !args.center) args.center = title.length <= 32 ? title : '';
      if (kind.value === 'versus' || kind.value === 'venn') {
        const groups = (Array.isArray(a.groups) ? a.groups : []).map((g) => cleanString(String(g), 28)).filter(Boolean).slice(0, 2);
        if (kind.value === 'venn' && (groups.length !== 2 || groups[0].toLowerCase() === groups[1].toLowerCase() ||
            [0,1,2].some(region => items.filter(item => item.group === region).length > 3))) {
          return {ok:false,message:'Name two distinct sets and supply at most three items per region.'};
        }
        if (groups.length === 2) args.groups = groups;
      }
      return { ok: true, args };
    }
    case 'set_style': {
      const wanted = cleanString(a.style ?? a.theme ?? a.name, 40).toLowerCase();
      if (!wanted) return { ok: false, message: 'Say which style: paper, midnight, bold, editorial, fresh or sunset.' };
      if (wanted === 'next' || STYLE_IDS.includes(wanted)) return { ok: true, args: { style: wanted } };
      // accept a describing word such as "dark" or "elegant"
      const match = STYLES.find((style) => style.name.toLowerCase() === wanted || style.words.split(', ').includes(wanted));
      if (match) return { ok: true, args: { style: match.id } };
      return { ok: false, message: 'The styles are paper, midnight, bold, editorial, fresh and sunset.' };
    }
    case 'adjust_slide': {
      // Empty values are ignored; a value that cannot be understood fails the whole call.
      const given = (value) => value !== undefined && value !== null && cleanString(String(value), 200) !== '';
      const word = (value) => cleanString(String(value), 60).toLowerCase().replace(/[.!?]+$/, '');
      const pick = (value, table, message) => {
        const key = word(value).replace(/^(?:the|to the|on the|at the|in the)\s+/, '');
        return Object.hasOwn(table, key) ? { ok: true, value: table[key] } : { ok: false, message };
      };
      const args = {};
      if (a.reset === true || /^(?:true|yes|all|everything)$/.test(word(a.reset ?? ''))) args.reset = true;
      let background = given(a.background ?? a.background_color ?? a.color ?? a.colour)
        ? cleanString(String(a.background ?? a.background_color ?? a.color ?? a.colour), 60) : '';
      let picture = given(a.background_image ?? a.backgroundImage) ? cleanString(String(a.background_image ?? a.backgroundImage), 80) : '';
      // "a picture of mountains" given as the colour is a picture request
      const asPicture = /^(?:an?\s+|the\s+)?(?:picture|photo|photograph|image)s?\s+of\s+(.+)$/i.exec(background);
      if (asPicture && !picture) picture = asPicture[1];
      if (picture) {
        picture = picture.replace(/^(?:an?\s+|the\s+)?(?:picture|photo|photograph|image)s?\s+of\b\s*/i, '').replace(/[.!?]+$/, '').trim();
        if (!picture) return { ok: false, message: 'Say what the background picture should show.' };
        args.background_image = picture;
      } else if (background) {
        args.background = /^(?:default|none|reset|normal|original|clear|off|remove|no colou?r|the default)$/i.test(background) ? 'default' : background;
      }
      const CENTER = { center: 'center', centre: 'center', centered: 'center', centred: 'center', middle: 'center' };
      if (given(a.text_align ?? a.textAlign)) {
        const align = pick(a.text_align ?? a.textAlign, { left: 'left', right: 'right', ...CENTER }, 'Text can be aligned left, center or right.');
        if (!align.ok) return align;
        args.text_align = align.value;
      }
      if (given(a.text_position ?? a.textPosition)) {
        const position = pick(a.text_position ?? a.textPosition, { top: 'top', up: 'top', bottom: 'bottom', down: 'bottom', middle: 'middle', center: 'middle', centre: 'middle', centered: 'middle', centred: 'middle' }, 'Text can sit at the top, middle or bottom.');
        if (!position.ok) return position;
        args.text_position = position.value;
      }
      if (given(a.text_part ?? a.textPart)) {
        const part = cleanString(String(a.text_part ?? a.textPart), 200);
        const known = { all: 'all', everything: 'all', text: 'all', 'all text': 'all', 'all the text': 'all', headline: 'headline', title: 'headline', heading: 'headline', header: 'headline', body: 'body', paragraph: 'body', points: 'points', bullets: 'points', point: 'points', example: 'example' };
        const key = word(part).replace(/^the\s+/, '');
        if (args.text_align) args.text_part = Object.hasOwn(known, key) ? known[key] : part;
      }
      if (given(a.image_position ?? a.imagePosition)) {
        const position = pick(a.image_position ?? a.imagePosition, { left: 'left', right: 'right', top: 'top', bottom: 'bottom', above: 'top', below: 'bottom', ...CENTER }, 'A picture can go left, right, center, top or bottom.');
        if (!position.ok) return position;
        args.image_position = position.value;
      }
      if (given(a.image_size ?? a.imageSize)) {
        const size = pick(a.image_size ?? a.imageSize, { small: 'small', tiny: 'small', medium: 'medium', normal: 'medium', default: 'medium', large: 'large', big: 'large', huge: 'large', bigger: 'bigger', larger: 'bigger', smaller: 'smaller' }, 'A picture can be small, medium or large, or bigger or smaller.');
        if (!size.ok) return size;
        args.image_size = size.value;
      }
      if (given(a.image_which ?? a.imageWhich)) {
        const raw = a.image_which ?? a.imageWhich;
        const n = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
        if (!Number.isInteger(n) || n < 1 || n > 3) return { ok: false, message: 'Say which picture: 1, 2 or 3.' };
        if (args.image_position || args.image_size) args.image_which = n;
      }
      if (given(a.focus)) {
        const focus = cleanString(String(a.focus), 200);
        args.focus = /^(?:none|clear|off|no|remove|unblur|nothing|reset|stop)$/i.test(focus) ? 'none' : focus;
      }
      if (given(a.arrow)) {
        const arrow = cleanString(String(a.arrow), 200);
        if (arrow) args.arrow = /^(?:none|clear|off|no|remove|nothing|delete|hide)$/i.test(arrow) ? 'none' : arrow;
      }
      if (!Object.keys(args).length) {
        return { ok: false, message: 'Say what to change: the background, where the text or picture goes, its size, or what to focus on.' };
      }
      return { ok: true, args };
    }
    case 'add_point': {
      const text = cleanString(a.text ?? a.point, 90).replace(/^[-•*\s]+/, '').replace(/[.;,]+$/, '');
      if (!text) return { ok: false, message: 'Say the point to add.' };
      return { ok: true, args: { text } };
    }
    case 'add_image': {
      if (a.generate_prompt !== undefined) {
        if (a.queries !== undefined || typeof a.generate_prompt !== 'string' || !a.generate_prompt.trim() || a.generate_prompt.length > 1000) {
          return {ok:false,message:'Supply one original image prompt or a list of photo searches.'};
        }
        return {ok:true,args:{generate_prompt:a.generate_prompt.trim()}};
      }
      const queries = cleanQueries(a.queries ?? a.query ?? a.image_queries ?? a.subject);
      if (!queries.length) return { ok: false, message: 'Say what the photo should show.' };
      return { ok: true, args: { queries } };
    }
    case 'edit_current_slide': {
      const args = {};
      if (a.images !== undefined) {
        const parsed = parseImages(a.images);
        if (!parsed.ok) return parsed;
        args.images = parsed.images;
      }
      if (a.image_layout !== undefined) {
        if (a.image_layout !== 'both_sides') return {ok:false, message:'The supported image layout is both_sides.'};
        args.image_layout = a.image_layout;
      }
      for (const [name,max] of [['headline',70],['body',260],['example',160]]) {
        if (a[name] === undefined) continue;
        if (typeof a[name] !== 'string') return {ok:false, message:`Supply text for ${name}.`};
        const value = cleanString(a[name],max);
        if (!value && name !== 'example') return {ok:false, message:`The ${name} must contain text.`};
        args[name] = value;
      }
      if (!Object.keys(args).length) return {ok:false, message:'Say which text or photos to change.'};
      return {ok:true, args};
    }
    case 'control_deck': return validateControlDeck(rawArgs);
    case 'show_chart': return checkSeries(a);
    case 'quick_stat': {
      const question = cleanString(a.question ?? a.topic ?? a.query, 300);
      if (!question) return { ok: false, message: 'Say what number to look up.' };
      const placement = pickEnum(a.placement, ['slide', 'new'], 'slide');
      return { ok: true, args: { question, placement: placement.ok ? placement.value : 'slide' } };
    }
    case 'format_text': {
      const phrase = cleanString(a.phrase, 200);
      if (!phrase) return { ok: false, message: 'Say which word or phrase to mark.' };
      const operation = pickEnum(a.operation, ['apply', 'clear'], 'apply');
      if (!operation.ok) return { ok: false, message: 'Operation must be apply or clear.' };
      // "clear" with no mark named removes both kinds of emphasis
      const mark = pickEnum(a.mark, ['highlight', 'bold'], operation.value === 'clear' ? 'any' : 'highlight');
      if (!mark.ok) return { ok: false, message: 'Mark must be highlight or bold.' };
      const args = { phrase, mark: mark.value, operation: operation.value };
      if (a.occurrence !== undefined && a.occurrence !== null && a.occurrence !== '') {
        const n = typeof a.occurrence === 'string' && /^\d+$/.test(a.occurrence.trim()) ? Number(a.occurrence) : a.occurrence;
        if (!Number.isSafeInteger(n) || n < 1) return { ok: false, message: 'Occurrence must be 1, 2, 3 and so on.' };
        args.occurrence = n;
      }
      return { ok: true, args };
    }
    case 'spotlight': {
      const move = pickEnum(a.move, ['start', 'next', 'previous', 'clear'], 'next');
      if (!move.ok) return { ok: false, message: 'Move must be start, next, previous or clear.' };
      return { ok: true, args: { move: move.value } };
    }
    case 'query_data': {
      const args = {};
      const metric = cleanString(a.metric, 80);
      const groupBy = cleanString(a.groupBy ?? a.group_by, 80);
      if (metric) args.metric = metric;
      if (groupBy) args.groupBy = groupBy;
      if (a.filters !== undefined && a.filters !== null) {
        let filters = a.filters;
        if (typeof filters === 'string') filters = [filters];
        if (!Array.isArray(filters) && typeof filters === 'object') filters = Object.values(filters);
        if (!Array.isArray(filters)) return { ok: false, message: 'Filters must be a list of words.' };
        args.filters = filters.map((f) => cleanString(String(f), 80)).filter(Boolean);
      }
      return { ok: true, args };
    }
    default:
      return { ok: true, args: {} };
  }
}
