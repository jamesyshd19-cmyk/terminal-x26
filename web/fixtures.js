// Snapshots for `?fixture=<name>` on either window. No server needed.
// Shapes match docs/superpowers/plans/2026-11-28-oncue-mvp.md (Task 1).

const dataset = {
  name: 'attendance.csv',
  fields: ['day', 'ticket_type', 'registrations', 'check_ins', 'no_shows', 'no_show_rate', 'check_in_rate'],
};

const block = (id, text, marks = []) => ({ id, text, marks });

const lessonBody =
  'Marketing means learning what people want and helping them discover something they might like. It is how a good idea finds the people who need it.';
const lessonExample =
  'A sign by the soccer field that says “Cold lemonade by the field” tells thirsty players exactly where to go.';

const lessonSlide = {
  slideId: 's-1',
  kind: 'lesson',
  topic: 'marketing',
  audience: 'fourth graders',
  blocks: [block('headline', 'What is marketing?'), block('body', lessonBody), block('example', lessonExample)],
  spotlight: null,
  chart: null,
  source: null,
  query: null,
  writer: 'openai',
};

const secondSentence = lessonBody.indexOf('It is how');
const spotlightSlide = {
  ...lessonSlide,
  spotlight: { blockId: 'body', sentence: 1, range: { start: secondSentence, end: lessonBody.length } },
};

const marksSlide = {
  slideId: 's-2',
  kind: 'lesson',
  topic: 'the 1998 call',
  audience: 'baseball fans',
  blocks: [
    block('headline', 'The 1998 call'),
    block('body', 'In 1998, the ump made the call.', [
      { start: 13, end: 16, kind: 'highlight' },
      { start: 3, end: 7, kind: 'bold' },
    ]),
    block('example', 'One decision at the plate changed how the whole game was remembered.'),
  ],
  spotlight: null,
  chart: null,
  source: null,
  query: null,
  writer: 'offline',
};

const noShowChart = (bars) => ({
  metric: 'no_show_rate',
  metricLabel: 'No-show rate',
  unit: 'percent',
  domain: [0, 100],
  bars,
});

const comparisonSlide = {
  slideId: 's-3',
  kind: 'comparison',
  topic: 'no-shows by ticket type',
  audience: 'fourth graders',
  blocks: [block('headline', 'Free tickets miss more: 30% vs 10% for paid')],
  spotlight: null,
  chart: noShowChart([
    { label: 'Free', value: 30, numerator: 45, denominator: 150, display: '30%' },
    { label: 'Paid', value: 10, numerator: 10, denominator: 100, display: '10%' },
  ]),
  source: 'attendance.csv · all days · no-shows ÷ registrations',
  query: { metric: 'no_show_rate', groupBy: 'ticket_type', filters: [] },
  writer: null,
};

const tieSlide = {
  ...comparisonSlide,
  blocks: [block('headline', 'Free and paid tie at 10% no-shows')],
  chart: noShowChart([
    { label: 'Free', value: 10, numerator: 5, denominator: 50, display: '10%' },
    { label: 'Paid', value: 10, numerator: 2, denominator: 20, display: '10%' },
  ]),
  source: 'attendance.csv · Sunday only · no-shows ÷ registrations',
  query: { metric: 'no_show_rate', groupBy: 'ticket_type', filters: ['Sunday'] },
};

// 70-character headline, 260-character body, 160-character example.
const longSlide = {
  slideId: 's-4',
  kind: 'lesson',
  topic: 'why ideas spread',
  audience: 'new managers',
  blocks: [
    block('headline', 'Why do small ideas spread so quickly while bigger ones never catch on?'),
    block(
      'body',
      'An idea spreads when it is easy to explain, easy to remember and useful for the person who hears it. People pass along what makes them look helpful or smart. A bigger idea can still stall if nobody can repeat it in one breath to a friend the very next morning.',
    ),
    block(
      'example',
      'A teacher who says “wash your hands for as long as it takes to sing Happy Birthday twice” gives the class a rule they can repeat at home that very same evening.',
    ),
  ],
  spotlight: null,
  chart: null,
  source: null,
  query: null,
  writer: 'openai',
};

// Photos, callouts and the full-slide statistic. The pictures are inline SVG
// (landscape, portrait, square) so these fixtures need no network either.
const swatch = (width, height, colour) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${colour}"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="#fff" fill-opacity=".35"/></svg>`,
  )}`;

const photos = [
  { url: swatch(1200, 800, '#b5651d'), alt: 'A hamburger on a wooden board', credit: 'Photo: commons.wikimedia.org', sourceUrl: 'https://example.org/burger-1' },
  { url: swatch(800, 1200, '#3f7d58'), alt: 'Lettuce and tomato on a bun', credit: 'Photo: unsplash.com', sourceUrl: 'https://example.org/burger-2' },
  { url: swatch(900, 900, '#8a3b4a'), alt: 'A grill with beef patties', credit: 'Photo: pexels.com', sourceUrl: 'https://example.org/burger-3' },
];

const burgerStat = { value: '50', unit: 'billion', label: 'Burgers eaten in the United States each year', year: '2024' };
const burgerSource = 'Burger facts · example.org · looked up on the web';

const burgerSlide = {
  slideId: 's-5',
  kind: 'lesson',
  topic: 'hamburgers and cheeseburgers',
  audience: 'food lovers',
  blocks: [
    block('headline', 'Why hamburgers beat cheeseburgers'),
    block('body', 'Fans say a plain hamburger lets the beef flavour come through. It is simpler, lighter and cheaper to make.'),
    block('example', 'At a cookout, the plain burgers come off the grill first because nobody has to wait for the cheese to melt.'),
  ],
  spotlight: null,
  chart: null,
  source: null,
  query: null,
  writer: 'openai',
};

const withPhotos = (slide, count) => ({ ...slide, image: photos[0], images: photos.slice(0, count) });

const calloutSlide = { ...burgerSlide, slideId: 's-6', stat: burgerStat, source: burgerSource };

// The worst case: 70-character headline, 240-character body, a callout and three photos.
const calloutPhotosSlide = withPhotos(
  {
    ...calloutSlide,
    slideId: 's-7',
    blocks: [
      block('headline', 'Why do so many people still choose a plain hamburger over cheeseburger?'),
      block(
        'body',
        'Fans say a plain hamburger lets the beef flavour come through. It is simpler, lighter and cheaper to make, and it suits people who avoid dairy. A good bun, a hot grill and a pinch of salt are all it needs to taste great at any summer cookout.',
      ),
    ],
  },
  3,
);

const statSlide = {
  slideId: 's-8',
  kind: 'stat',
  topic: 'the CN Tower',
  audience: 'visitors',
  blocks: [block('headline', 'How tall is the CN Tower?')],
  spotlight: null,
  chart: null,
  stat: { value: '553.33', unit: 'metres', label: 'Height from the base to the tip of the antenna', year: '' },
  source: 'Common questions | CN Tower · cntower.ca · looked up on the web',
  query: null,
  writer: null,
};

const at = (minute, second) => `2026-11-28T14:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}.000Z`;

const fullLog = [
  {
    actionId: 'a-01', tool: 'show_slide', args: { topic: 'What is marketing?', audience: 'fourth graders' },
    via: 'voice', status: 'applied', message: 'Slide is up: “What is marketing?”', revision: 1, at: at(2, 11), ms: 1840,
  },
  {
    actionId: 'a-02', tool: 'format_text', args: { phrase: 'people', mark: 'highlight', operation: 'apply' },
    via: 'voice', status: 'needs_clarification',
    message: '“people” appears twice on the slide. Say more of the phrase, e.g. “what people want”.', revision: 1, at: at(2, 40), ms: 6,
  },
  {
    actionId: 'a-03', tool: 'format_text', args: { phrase: 'what people want', mark: 'highlight', operation: 'apply' },
    via: 'voice', status: 'applied', message: 'Highlighted “what people want”.', revision: 2, at: at(2, 52), ms: 5,
  },
  {
    actionId: 'a-04', tool: 'spotlight', args: { move: 'start' },
    via: 'typed', status: 'applied', message: 'Spotlight on sentence 1 of 2.', revision: 3, at: at(3, 20), ms: 3, text: 'spotlight the first sentence',
  },
  {
    actionId: 'a-05', tool: 'spotlight', args: { move: 'next' },
    via: 'voice', status: 'applied', message: 'Spotlight on sentence 2 of 2.', revision: 4, at: at(3, 41), ms: 3,
  },
  {
    actionId: 'a-06', tool: 'query_data', args: { metric: 'no_show_rate', groupBy: 'ticket_type', filters: ['Monday'] },
    via: 'voice', status: 'needs_clarification',
    message: 'No rows match “Monday”. Days in the data: Saturday, Sunday.', revision: 4, at: at(4, 15), ms: 4,
  },
  {
    actionId: 'a-07', tool: 'query_data', args: { metric: 'no_show_rate', groupBy: 'ticket_type' },
    via: 'voice', status: 'applied', message: 'Chart is up: free 30% (45 of 150), paid 10% (10 of 100).', revision: 5, at: at(4, 33), ms: 9,
  },
  {
    actionId: 'a-08', tool: 'show_slide', args: { topic: 'What is a no-show?' },
    via: 'typed', status: 'failed', message: 'The slide writer did not answer in time. Nothing changed.', revision: 5, at: at(5, 2), ms: 8003, text: 'what is a no-show?',
  },
  {
    actionId: 'a-09', tool: 'undo', args: {},
    via: 'voice', status: 'stale', message: 'The slide changed before this arrived. Nothing changed.', revision: 5, at: at(5, 30), ms: 2,
  },
];

const snapshot = (slide, { revision, log, canUndo = true, canResume = false, backdrop = null }) => ({
  sessionId: 'fixture',
  revision,
  backdrop,
  slide,
  topic: slide?.topic ?? null,
  audience: slide?.audience ?? null,
  canUndo,
  canResume,
  dataset,
  log,
});

const resumeEntry = {
  actionId: 'a-10', tool: 'resume', args: {},
  via: 'voice', status: 'applied', message: 'Back on “What is marketing?” with its highlights.', revision: 6, at: at(6, 4), ms: 2,
};

// adjust_slide: layout of one slide (slide.look) and the presentation background (backdrop).
const need = lessonBody.indexOf('people who need it');
const withLook = (slide, look, id) => ({ ...slide, slideId: id, look });
const marketingPhotos = (count) => withPhotos({ ...lessonSlide, blocks: [block('headline', 'What is marketing?'), block('body', lessonBody, [{ start: lessonBody.indexOf('discover'), end: lessonBody.indexOf('discover') + 8, kind: 'highlight' }]), block('example', lessonExample)] }, count);
const scene = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6b26b"/><stop offset=".55" stop-color="#e06666"/><stop offset="1" stop-color="#674ea7"/></linearGradient></defs><rect width="1600" height="900" fill="url(#s)"/><circle cx="1150" cy="330" r="110" fill="#fff2cc"/><path d="M0 900 L0 620 L260 360 L470 600 L700 300 L980 640 L1180 470 L1600 760 L1600 900 Z" fill="#20124d"/><path d="M700 300 L770 385 L720 380 L690 420 L650 365 Z" fill="#fff" fill-opacity=".85"/></svg>',
)}`;
const blue = { color: '#1d4ed8', ink: 'light' };
const yellow = { color: '#f6c343', ink: 'dark' };

export const fixtures = {
  lookcenter: snapshot(withLook(lessonSlide, { align: { all: 'center' }, vertical: 'middle' }, 'l-1'), { revision: 2, log: fullLog.slice(0, 1) }),
  lookheadline: snapshot(withLook(marketingPhotos(1), { align: { headline: 'center' } }, 'l-2'), { revision: 2, log: fullLog.slice(0, 1) }),
  lookimagecenter: snapshot(withLook(marketingPhotos(1), { image: { position: 'center', size: 'large' } }, 'l-3'), { revision: 2, log: fullLog.slice(0, 1) }),
  lookimagecenter3: snapshot(withLook(marketingPhotos(3), { image: { position: 'center' } }, 'l-4'), { revision: 2, log: fullLog.slice(0, 1) }),
  lookimageleft: snapshot(withLook(marketingPhotos(2), { image: { position: 'left', size: 'small' } }, 'l-5'), { revision: 2, log: fullLog.slice(0, 1) }),
  lookimagetop: snapshot(withLook(marketingPhotos(3), { image: { position: 'top' } }, 'l-6'), { revision: 2, log: fullLog.slice(0, 1) }),
  lookimagebottom: snapshot(withLook(marketingPhotos(1), { image: { position: 'bottom', size: 'large' } }, 'l-7'), { revision: 2, log: fullLog.slice(0, 1) }),
  lookimageeach: snapshot(withLook(marketingPhotos(3), { image: { size: 'large', each: { 2: 'large' } } }, 'l-8'), { revision: 2, log: fullLog.slice(0, 1) }),
  lookfocus: snapshot(withLook(marketingPhotos(1), { focus: { blockId: 'body', start: need, end: need + 'people who need it'.length } }, 'l-9'), { revision: 2, log: fullLog.slice(0, 1) }),
  backdropblue: snapshot(marketingPhotos(1), { revision: 2, log: fullLog.slice(0, 1), backdrop: blue }),
  backdropbluechart: snapshot(comparisonSlide, { revision: 2, log: fullLog.slice(0, 1), backdrop: blue }),
  backdropbluestat: snapshot(statSlide, { revision: 2, log: fullLog.slice(0, 1), backdrop: blue }),
  backdropyellow: snapshot(marketingPhotos(1), { revision: 2, log: fullLog.slice(0, 1), backdrop: yellow }),
  backdropyellowchart: snapshot(comparisonSlide, { revision: 2, log: fullLog.slice(0, 1), backdrop: yellow }),
  backdropimage: snapshot(marketingPhotos(1), {
    revision: 2,
    log: fullLog.slice(0, 1),
    backdrop: { image: { url: scene, alt: 'Mountains at sunset', credit: 'Photo: example.org', sourceUrl: 'https://example.org/mountains' }, ink: 'light' },
  }),

  lesson: snapshot(lessonSlide, { revision: 1, log: fullLog.slice(0, 1), canUndo: false }),
  marks: snapshot(marksSlide, {
    revision: 3,
    log: [
      {
        actionId: 'm-01', tool: 'show_slide', args: { topic: 'The 1998 call', audience: 'baseball fans' },
        via: 'typed', status: 'applied', message: 'Slide is up (offline template): “The 1998 call”', revision: 1, at: at(1, 5), ms: 12, text: 'new slide: the 1998 call, for baseball fans',
      },
      {
        actionId: 'm-02', tool: 'format_text', args: { phrase: 'ump', mark: 'highlight', operation: 'apply' },
        via: 'voice', status: 'applied', message: 'Highlighted “ump”.', revision: 2, at: at(1, 22), ms: 4,
      },
      {
        actionId: 'm-03', tool: 'format_text', args: { phrase: '1998', mark: 'bold', operation: 'apply' },
        via: 'voice', status: 'applied', message: 'Bolded “1998” in the sentence.', revision: 3, at: at(1, 31), ms: 4,
      },
      {
        actionId: 'm-04', tool: 'format_text', args: { phrase: 'the', mark: 'highlight', operation: 'apply' },
        via: 'voice', status: 'needs_clarification',
        message: '“the” appears twice on the slide. Say more of the phrase, e.g. “the ump”.', revision: 3, at: at(1, 48), ms: 5,
      },
    ],
  }),
  spotlight: snapshot(spotlightSlide, { revision: 4, log: fullLog.slice(0, 5) }),
  comparison: snapshot(comparisonSlide, { revision: 5, log: fullLog, canResume: true }),
  tie: snapshot(tieSlide, {
    revision: 6,
    canResume: true,
    log: [
      ...fullLog.slice(0, 7),
      {
        actionId: 't-08', tool: 'query_data', args: { filters: ['Sunday'] },
        via: 'voice', status: 'applied', message: 'Sunday only: free 10% (5 of 50), paid 10% (2 of 20).', revision: 6, at: at(4, 58), ms: 7,
      },
    ],
  }),
  long: snapshot(longSlide, { revision: 7, log: [...fullLog, resumeEntry] }),
  empty: snapshot(null, { revision: 0, log: [], canUndo: false }),
  photo1: snapshot(withPhotos(burgerSlide, 1), { revision: 2, log: fullLog.slice(0, 1) }),
  photo2: snapshot(withPhotos(burgerSlide, 2), { revision: 3, log: fullLog.slice(0, 1) }),
  photo3: snapshot(withPhotos(burgerSlide, 3), { revision: 4, log: fullLog.slice(0, 1) }),
  callout: snapshot(calloutSlide, { revision: 2, log: fullLog.slice(0, 1) }),
  calloutphotos: snapshot(calloutPhotosSlide, { revision: 5, log: fullLog.slice(0, 1) }),
  stat: snapshot(statSlide, { revision: 1, log: fullLog.slice(0, 1), canUndo: false }),
};

export default fixtures;
