// Tell a command about the slide itself ("change the background to white", "make an
// arrow") apart from a subject to teach ("why do leaves change colour"). A presenter's
// agent sometimes sends such a command to show_slide; the session uses this to refuse
// to turn it into a new slide. Pure and dependency-free.
//
// editIntent(text) returns
//   null                                   a real topic (or anything not clearly a command)
//   { args: {...} }                        adjust_slide arguments for the command
//   { unclear: true, about: 'arrow' | 'background' | 'text' | 'image' | 'slide' }
//                                          clearly a command, but not one that maps cleanly
//
// It only ever matches an imperative at the very start of the sentence (after a polite
// lead-in) whose object is slide furniture, so questions and noun phrases never match.

const LEAD_IN = /^(?:(?:please|can you|could you|would you|will you|can we|could we|let's|lets|let us|now|okay|ok|so|and|then|also|hey|i want you to|i would like you to|i'd like you to|i need you to|go ahead and|just)\b[,\s]*)+/;
const TRAIL = /(?:[\s,]+(?:please|for me|thanks|thank you|now))+$/;

const DET = '(?:the|this|that|my|our|its|all the|all of the)';
const TEXT_NOUN = '(?:text|title|headline|heading|header|body|paragraph|words|writing)';
const IMAGE_NOUN = '(?:image|picture|photo|photograph|pic)s?';
const SHAPE = '(?:arrow|box|line|circle|rectangle|square)s?';
const NOT_A_SHAPE = '(?!\\s+(?:graph|chart|plot|diagram|office|of\\b|in the sand))';

const COLOR_WORD = '(?:white|black|red|blue|green|yellow|orange|purple|pink|grey|gray|brown|navy|teal|gold|beige|cream|cyan|magenta|violet|maroon|turquoise|silver)';
const COLOR = new RegExp(`^(?:(?:dark|light|bright|pale|deep|very|really)\\s+){0,2}${COLOR_WORD}$|^#[0-9a-f]{3,8}$`);

const re = (source) => new RegExp(source);

const UNBLUR = re(`^(?:un-?blur\\b|(?:remove|clear|delete|hide|turn off|take off|take away|get rid of|stop) ${DET}? ?(?:blur|blurring|focus)\\b)`);
const BLUR_EXCEPT = /^blur (?:out )?(?:everything|every thing|all|it all|the rest|the slide|the text)? ?(?:except|but|apart from|other than)(?: for)? (.+)$/;
const FOCUS_ON = /^focus (?:only |just )?on (?:only |just )?(.+)$/;
const BLUR_ANY = /^blur\b/;

const BG_VERB = '(?:change|make|set|turn|switch|put)';
const BACKGROUND = re(`^${BG_VERB} ${DET}? ?(?:slide'?s? |whole |entire )*background(?: colou?r| image| picture| photo)?(?:\\s+(.+))?$`);
const COLOR_OF_BG = re(`^${BG_VERB} the colou?r of ${DET} (?:background|slide)(?:\\s+(.+))?$`);
const GIVE_BG = /^give (?:it|this|that|the slide|this slide) (?:an? )?(.+?) background$/;
const SLIDE_COLOR = re(`^(?:change|make|turn|set) (?:the|this) (?:whole |entire )?slide (?:to |into )?(.+)$`);
const AS_PICTURE = /^(?:(?:to|into|as|be|with|of)\s+)?(?:an?\s+|the\s+)?(?:picture|photo|photograph|image)s?\s+of\s+(.+)$/;

const SHAPE_ADD = re(`^(?:make|draw|add|insert|put|give|create)(?: me| us| it| in| on)? (?:an?|another|the|some|two|three|a few)? ?(?:\\w+ )?(${SHAPE})\\b${NOT_A_SHAPE}`);
const SHAPE_CHANGE = re(`^(?:remove|delete|hide|move|change|shift|make|turn) ${DET} (${SHAPE})\\b${NOT_A_SHAPE}`);
const FONT = re(`^(?:change|make|set|switch|turn) ${DET}? ?(?:font|typeface|text colou?r|font size|text size|colou?r of ${DET} ${TEXT_NOUN})\\b`);

const TEXT_MOVE = re(`^(move|put|shift|bring|place|set|align|center|centre|make) ${DET}? ?(${TEXT_NOUN})\\b(?!\\s+of\\b)(.*)$`);
const IMAGE_CHANGE = re(`^(move|put|shift|bring|place|set|center|centre|make|resize|enlarge|shrink) ${DET}? ?${IMAGE_NOUN}(?!\\s+of\\b)(.*)$`);
const IMAGE_ADD = re(`^(?:add|insert|put) (?:an?|another|some) (?:\\w+ )?${IMAGE_NOUN}\\b`);
const IT_CHANGE = /^(?:make|move|put|shift|bring|turn|set|center|centre|resize|enlarge|shrink) (?:it|this|that|them|these|those)\b(.*)$/;
const NEW_SLIDE = /^(?:make|add|create|give|insert|put)(?: me| us)? (?:an?|another|the next|a new|one more) (?:new )?slide\b/;
const FURNITURE = re(`^(?:change|make|set|turn|switch|move|put|shift|bring|center|centre|align|resize|enlarge|shrink|blur|focus|remove|delete|hide|give) ${DET} (background|${TEXT_NOUN}|${IMAGE_NOUN}|font|slide)(?!\\s+(?:of|about|on|for|explaining|showing|that)\\b)(?=\\s|$)`);

const POSITION = /\b(left|right|cent(?:er|re)(?:ed|d)?|middle|top|bottom)\b/;
const SIZE = /\b(bigger|larger|smaller|big|large|huge|small|tiny|enlarge|shrink)\b/;
const SIZES = { bigger: 'bigger', larger: 'bigger', enlarge: 'bigger', smaller: 'smaller', shrink: 'smaller', big: 'large', large: 'large', huge: 'large', small: 'small', tiny: 'small' };

const position = (text) => {
  const found = POSITION.exec(text)?.[1];
  if (!found) return '';
  return /^cent|^middle/.test(found) ? 'center' : found;
};
const size = (text) => SIZES[SIZE.exec(text)?.[1]] ?? '';
const unclear = (about) => ({ unclear: true, about });
const aboutNoun = (noun) => {
  if (/^background/.test(noun)) return 'background';
  if (/^(?:image|picture|photo|pic)/.test(noun)) return 'image';
  if (/^slide/.test(noun)) return 'slide';
  return 'text';
};
const phrase = (text) => text
  .replace(/^(?:for\s+)?(?:just\s+|only\s+)?(?:the\s+)?(?:words?|phrase|part|bit|sentence|line)\s+(?:that\s+says\s+|saying\s+|where\s+it\s+says\s+)?/, '')
  .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
  .trim();

/** The spoken words of a colour: "to dark green" -> "dark green". */
function colourWords(rest) {
  return rest
    .replace(/^(?:(?:to|into|in|as|be|with)\s+)?(?:(?:an?|the)\s+)?(?:colou?r\s+)?/, '')
    .replace(/\s+(?:colou?r|one|instead)$/, '')
    .trim();
}

function background(rest) {
  if (!rest) return unclear('background');
  const picture = AS_PICTURE.exec(rest);
  if (picture) return { args: { background_image: picture[1].trim() } };
  const colour = colourWords(rest);
  if (!colour || colour.split(' ').length > 3) return unclear('background');
  return { args: { background: colour } };
}

function textMove(verb, noun, rest) {
  const part = /^(?:title|headline|heading|header)$/.test(noun) ? 'headline' : /^(?:body|paragraph)$/.test(noun) ? 'body' : '';
  const centring = verb === 'center' || verb === 'centre';
  const where = position(rest) || (centring ? 'center' : '');
  if (!where) return unclear('text'); // "make the text bigger", "move the title"
  if (where === 'top' || where === 'bottom') {
    return part ? unclear('text') : { args: { text_position: where } };
  }
  const args = { text_align: where };
  if (part) args.text_part = part;
  // "move the text to the centre" means the middle of the slide, both ways
  else if (where === 'center' && !centring && verb !== 'align') args.text_position = 'middle';
  return { args };
}

function imageChange(text) {
  const args = {};
  const where = position(text);
  const big = size(text);
  if (where) args.image_position = where;
  if (big) args.image_size = big;
  return Object.keys(args).length ? { args } : null;
}

export function editIntent(text) {
  if (typeof text !== 'string') return null;
  let s = text.toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  s = s.replace(/^["']+|["']+$/g, '').replace(/[\s.!?,;:]+$/, '');
  if (!s || s.length > 200) return null;
  s = s.replace(LEAD_IN, '').replace(TRAIL, '').trim();
  if (!s) return null;

  if (NEW_SLIDE.test(s)) return null;

  if (UNBLUR.test(s)) return { args: { focus: 'none' } };
  let m = BLUR_EXCEPT.exec(s) ?? FOCUS_ON.exec(s);
  if (m) {
    const kept = phrase(m[1]);
    return kept ? { args: { focus: kept } } : unclear('slide');
  }

  m = BACKGROUND.exec(s) ?? COLOR_OF_BG.exec(s);
  if (m) return background(m[1] ?? '');
  m = GIVE_BG.exec(s);
  if (m) return background(m[1]);
  m = SLIDE_COLOR.exec(s);
  if (m && COLOR.test(colourWords(m[1]))) return { args: { background: colourWords(m[1]) } };

  m = SHAPE_ADD.exec(s) ?? SHAPE_CHANGE.exec(s);
  if (m) return unclear(m[1].startsWith('arrow') ? 'arrow' : 'slide');
  if (FONT.test(s)) return unclear('text');

  m = TEXT_MOVE.exec(s);
  if (m) return textMove(m[1], m[2], m[3]);

  m = IMAGE_CHANGE.exec(s);
  if (m) return imageChange(s) ?? unclear('image');
  if (IMAGE_ADD.test(s)) return unclear('image');

  m = IT_CHANGE.exec(s);
  if (m) {
    // only "it" followed directly by a size or a place: "make it bigger", "move it to the left"
    const direct = /^(?: (?:a bit|a little|a lot|much|way|slightly|even|to|on|in|into|at|over|up|down|the|more|side|hand))* (?:bigger|larger|smaller|big|large|huge|small|tiny|left|right|cent(?:er|re)(?:ed|d)?|middle|top|bottom)(?: side| hand side)?(?=$|,| and | then )/.test(m[1])
      || (/^(?:center|centre|resize|enlarge|shrink) /.test(s) && /^(?:$|,| and | then )/.test(m[1]));
    if (direct) return imageChange(s) ?? unclear('image');
    return null;
  }

  if (BLUR_ANY.test(s)) {
    m = re(`^blur (?:out )?${DET}? ?(background|${TEXT_NOUN}|${IMAGE_NOUN}|slide|everything|it)\\b`).exec(s);
    return m ? unclear(/^(?:everything|it)$/.test(m[1]) ? 'slide' : aboutNoun(m[1])) : null;
  }

  m = FURNITURE.exec(s);
  if (m) return unclear(aboutNoun(m[1]));
  return null;
}
