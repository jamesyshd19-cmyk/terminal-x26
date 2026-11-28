// Turns a free-text cue ("so what is the actual point of an MCP?", "bold 1998",
// "what about Saturday only?") into one tool call. With an OpenAI key the
// model picks the tool; without one, or on failure, routeOffline() does.
// VoiceOS does its own routing for spoken cues; this serves the typed cue box.

import { parseChartCue } from './chart-spike.js';
import { TOOLS, getTool } from '../shared/contract.js';
import { chat, hasKey } from './openai.js';
import { positionedSubjects } from '../shared/image-positions.js';

const SYSTEM = `You control the slides for a presenter who is speaking live. Read what the presenter just said and call exactly one tool.

- Any question, topic, idea, request for an example, or request to explain something differently -> show_slide. Pass the presenter's words as the topic. Never answer the question yourself.
- Commands operating on the editable Studio deck or numbered slides (delete slides, move a slide, present, change theme or edit an object) -> control_deck with explicit one-based indices.
- Adding or repositioning photos or revising the current slide -> edit_current_slide. For "add images on both sides" supply the actual left and right subjects, or image_layout: "both_sides" when they are implicit.
- A request to emphasise or un-emphasise words that are on the current slide -> format_text with the exact words from the slide.
- A request to move, start or clear a reading spotlight / go sentence by sentence -> spotlight.
- A question about the loaded data (registrations, check-ins, no-shows, attendance, free vs paid tickets, Saturday or Sunday) or a follow-up filter on the chart that is showing -> query_data.
- A process diagram or flowchart -> show_diagram. Supply title and steps directly if the presenter states them; otherwise supply the question.
- A general line or bar graph from named values and a source, or web research -> show_chart. Pass only the question when numeric data was not supplied. Never make up values.
- A request to undo or take back the last change -> undo.
- A request to go back to the lesson after a chart -> resume.

When unsure, prefer show_slide: the presenter is teaching and wants a slide for what they said.`;

function contextText(context = {}) {
  const lines = [];
  const slide = context.slide;
  if (!slide) {
    lines.push('Current slide: none yet.');
  } else {
    lines.push(`Current slide kind: ${slide.kind}.`);
    for (const b of slide.blocks ?? []) lines.push(`${b.id}: ${b.text}`);
    if (slide.kind === 'comparison' && slide.query) {
      lines.push(`Chart query: ${JSON.stringify(slide.query)}`);
    }
  }
  if (context.audience) lines.push(`Current audience: ${context.audience}`);
  if (context.dataset?.fields) lines.push(`Data fields: ${JSON.stringify(context.dataset.fields)}`);
  lines.push(`A lesson slide is bookmarked to return to: ${context.canResume ? 'yes' : 'no'}.`);
  return lines.join('\n');
}

const QUOTE = `["'“”‘’\``;

const stripQuotes = (s) =>
  s
    .trim()
    .replace(/^(the\s+(word|phrase|words)\s+)/i, '')
    .replace(/^["'“”‘’`]+|["'“”‘’`.!?,;:]+$/g, '')
    .trim();

// Short lead-ins that may come before a command ("ok, undo that", "can you bold 1998").
const FILLER =
  /^(?:please|ok|okay|now|can you|could you|would you|will you|let['’]?s|let us|and|then|oops|never ?mind|that was wrong|so|oh|well|um|uh|alright|actually|sorry|wait|just)\b[\s,.;:!-]*/i;

function stripFillers(text) {
  let out = text;
  for (let i = 0; i < 6; i += 1) {
    const next = out.replace(FILLER, '');
    if (next === out) break;
    out = next;
  }
  return out.trim();
}

// A cue that opens like a question or a request to teach is a slide, never a command.
const QUESTION =
  /^(?:what|whats|why|how|who|whom|whose|when|where|which|is|are|was|were|does|do|did|can|could|should|would|will|tell me|explain|describe|define)\b/;

// --- emphasis -------------------------------------------------------------

const MARK_VERB = '(?:highlight|bold|embolden|emphasi[sz]e|underline|mark)';
const CLEAR_VERB = '(?:clear|remove|take off|get rid of|undo|drop|erase|delete)';
const MARK_NOUN = '(?:highlight|bold|emphasis|underline|mark)(?:s|ing)?';
const NEXT_COMMAND = new RegExp(
  `(?:\\s*,\\s*|\\s+)(?:and|then|and then|also)\\s+(?:also\\s+)?(?:${MARK_VERB}|un-?highlight|un-?bold|${CLEAR_VERB}|make|put|add)\\b.*$`,
  'i',
);

const markOf = (word) => (/bold/i.test(word) ? 'bold' : 'highlight');

/** The words to mark, from what follows the verb. Empty when it is not a phrase on the slide. */
function phraseFrom(rest) {
  const tail = rest.trim().replace(/^(?:the\s+)?(?:word|phrase|words)\s+/i, '');
  const quotedMatch = new RegExp(`^${QUOTE}]+([^"“”‘’\`]+?)${QUOTE}]+(?=$|[\\s.!?,;:])`).exec(tail);
  if (quotedMatch) return quotedMatch[1].trim();
  const phrase = stripQuotes(tail.replace(NEXT_COMMAND, ''));
  // "emphasize why this matters" asks for an explanation, not a mark
  if (/^(?:why|how|what|when|where|who|whether|that|the fact)\b/i.test(phrase)) return '';
  return phrase;
}

/** @returns a result, or null when the cue is not an emphasis command. */
function routeFormat(command) {
  const noPhrase = new RegExp(`^${CLEAR_VERB}\\s+(?:all\\s+)?(?:the\\s+|that\\s+|those\\s+)?(?:${MARK_NOUN}|formatting)[.!?]*$`, 'i');
  if (noPhrase.test(command) || /^un-?(?:highlight|bold)[.!?]*$/i.test(command)) {
    return { tool: null, message: 'Say which words to clear, for example: clear the highlight from customers.' };
  }
  const format = (rest, markWord, operation) => {
    const phrase = phraseFrom(rest);
    return phrase ? { tool: 'format_text', args: { phrase, mark: markOf(markWord), operation } } : null;
  };

  let m = new RegExp(`^${CLEAR_VERB}\\s+(?:the\\s+|that\\s+)?(${MARK_NOUN})\\s+(?:from|on|off|of|for|around)\\s+(.+)$`, 'i').exec(command);
  if (m) return format(m[2], m[1], 'clear');
  m = /^un-?(highlight|bold)\s+(.+)$/i.exec(command);
  if (m) return format(m[2], m[1], 'clear');

  m = new RegExp(`^(?:put|add)\\s+(?:a\\s+|the\\s+|some\\s+)?(${MARK_NOUN})\\s+(?:on|to|around|over)\\s+(.+)$`, 'i').exec(command);
  if (m) return format(m[2], m[1], 'apply');
  m = /^make\s+(.+?)\s+(bold|bolder|highlighted|stand out|pop)[.!?]*$/i.exec(command);
  if (m) return format(m[1], m[2], 'apply');
  m = new RegExp(`^(${MARK_VERB})\\s+(?!(?:up|down)\\b)(.+)$`, 'i').exec(command);
  if (m) return format(m[2], m[1], 'apply');
  return null;
}

// --- spotlight ------------------------------------------------------------

function spotlightMove(cmd) {
  const any = (...patterns) => patterns.some((p) => p.test(cmd));
  if (
    any(
      /^(?:clear|remove|stop|end|hide|drop|kill|exit|turn off|switch off|get rid of|no more)\s+(?:the\s+)?spotlight(?:ing)?$/,
      /^(?:spotlight off|(?:turn|switch) the spotlight off)$/,
      /^(?:(?:show|bring back|back to|go back to|return to)\s+)?(?:me\s+)?(?:the\s+)?(?:whole|full|entire)\s+(?:paragraph|text|slide|thing)(?:\s+again)?$/,
    )
  ) {
    return 'clear';
  }
  if (
    any(
      /^(?:start|begin|turn on|switch on|use)\s+(?:the\s+|a\s+)?spotlight(?:ing)?$/,
      /^(?:turn|switch) the spotlight on$/,
      /^spotlight(?: on| this| it| the (?:slide|paragraph|text))?$/,
      /^(?:spotlight |go to |back to |go back to |start (?:at|from|with) )?(?:the\s+)?(?:first|opening|top) (?:sentence|line)$/,
      /^(?:(?:go|read(?: it)?|move) )?sentence by sentence$/,
    )
  ) {
    return 'start';
  }
  if (
    any(
      /^(?:spotlight |go to |move to |on to )?(?:the\s+)?next (?:sentence|line)$/,
      /^(?:go |move )?(?:one|a) (?:sentence|line) (?:down|forward|on|ahead)$/,
      /^(?:go |move )?(?:down|forward|ahead) (?:one|a) (?:sentence|line)$/,
      /^(?:move|advance) the spotlight(?: down| forward| on| along)?$/,
    )
  ) {
    return 'next';
  }
  if (
    any(
      /^(?:spotlight |go to |go back to |move to |back to )?(?:the\s+)?(?:previous|prev|prior|last) (?:sentence|line)$/,
      /^(?:go |move )?(?:one|a) (?:sentence|line) (?:back|up)$/,
      /^(?:go |move )?(?:back|up) (?:one|a) (?:sentence|line)$/,
      /^move the spotlight (?:back|up)$/,
    )
  ) {
    return 'previous';
  }
  return null;
}

// --- undo and resume ------------------------------------------------------

const UNDO =
  /^(?:undo|revert|go back|take (?:it|that) back|scratch that)(?:\s+(?:that|it|this|one|one step|a step|the last (?:one|change|thing|step)|the change|please|again))*$/;
const RESUME_OBJECT =
  '(?:(?:the|my|our|that)\\s+)?(?:lesson|slides?|talk|presentation|where (?:we were|i was)|what (?:we were|i was) (?:doing|saying|talking about))';
const RESUME = new RegExp(
  `^(?:(?:(?:go|get|head|jump|switch|take (?:me|us)|bring (?:me|us)) )?back to|return to|resume|continue(?: with)?)\\s+${RESUME_OBJECT}$|^(?:resume|continue|carry on|back to it)$`,
);

// --- data -----------------------------------------------------------------

const DATA_STRONG = /\b(?:no[\s-]?shows?|registrations?|registered|check[\s-]?ins?|checked[\s-]in)\b/;
const DATA_WEAK = /\b(?:attendance|attended|attendees|turnout|sign[\s-]?ups?|signed up|showed up)\b/;
const DATA_QUANTITY =
  /\b(?:how many|how much|rate|percent|percentage|share|number|count|total|compare|chart|by day|per day|saturdays?|sundays?|free|paid|tickets?|the event)\b/;
const DATA_DEFINITION = /^(?:what (?:is|are|does)\b.*\bmean|what(?: is|'s|s| are) an? |define\b|explain what\b)/;
const FREE_PAID = /\b(?:free (?:and|vs\.?|versus|or) paid|paid (?:and|vs\.?|versus|or) free)\b/;
const FILTER_WORDS = /\b(saturdays?|sundays?|free|paid|all days|both days)\b/gi;
const ALL_FILTER = /^(?:all|all days|both days|every day|everything|everyone|overall|no filters?|all of (?:them|it)|all tickets)$/;
const KNOWN_FILTER = /^(?:saturdays?|sundays?|free|paid)$/;

/** Is this cue about the loaded attendance data rather than something to teach? */
function isDataCue(cmd, question, onChart) {
  if (DATA_DEFINITION.test(cmd)) return false;
  if (DATA_STRONG.test(cmd)) return true;
  if (DATA_WEAK.test(cmd) && DATA_QUANTITY.test(cmd)) return true;
  if (question) return false;
  if (FREE_PAID.test(cmd) && (onChart || /\b(?:tickets?|compare|chart)\b/.test(cmd))) return true;
  return onChart && /\b(?:by|per|across) (?:day|ticket(?: type)?s?)\b/.test(cmd);
}

/**
 * A short follow-up on the chart that is showing ("what about Saturday only?",
 * "just paid tickets", "all days again"). Returns the filters, or null.
 */
function chartFollowUp(lower) {
  const cue = lower.replace(/^(?:(?:and|so|ok|okay|now|then|please)\b[\s,]*)+/, '');
  const lead = /^(?:(?:what|how) about|just|only|same (?:chart |thing |one )?for|filter (?:to|by|on|for)|show (?:me )?(?:just|only))\s+(.+)$/.exec(cue);
  const tail = (lead ? lead[1] : cue)
    .replace(/^(?:(?:just|only|the|for|on)\s+)+/, '')
    .replace(/(?:\s+(?:only|again|please|instead|tickets?|ticket holders))+$/, '')
    .trim();
  if (!tail) return null;
  if (ALL_FILTER.test(tail)) return ['all'];
  const parts = tail.split(/\s+(?:and|or)\s+/);
  if (parts.length > 1) return parts.every((p) => KNOWN_FILTER.test(p)) ? parts : null;
  if (KNOWN_FILTER.test(tail)) return [tail];
  // An unknown value after an explicit lead-in ("what about Monday?") is still a
  // filter request, so the data layer can say what is available.
  if (!lead || tail.split(' ').length > 2 || QUESTION.test(tail)) return null;
  if (/\b(?:explain|tell|show|define|describe|is|are|was|were|does|do|did|means?)\b/.test(tail)) return null;
  return [tail];
}

function routeData(text, context) {
  const lower = text.toLowerCase();
  const args = {};
  if (/no[\s-]?show/.test(lower) || /\bmiss(ed|ing)?\b/.test(lower)) {
    if (/\b(how many|number|count|total)\b/.test(lower)) args.metric = 'number of no-shows';
    else args.metric = /\b(rate|percent|percentage|share)\b/.test(lower) ? 'no-show rate' : 'no-shows';
  } else if (/check[\s-]?ins?|checked[\s-]in|attended|attendance|attendees|showed up|turnout/.test(lower)) {
    args.metric = /\b(rate|percent|percentage|share)\b/.test(lower) ? 'check in rate' : 'check ins';
  } else if (/registrations?|registered|sign[\s-]?ups?|signed up/.test(lower)) {
    args.metric = 'registrations';
  }
  if (/\b(by|per|each|across|which|what)\s+day\b|\bsaturday (and|vs\.?|versus|or) sunday\b/.test(lower)) {
    args.groupBy = 'day';
  } else if (/free (and|vs\.?|versus|or) paid|paid (and|vs\.?|versus|or) free|ticket type|by ticket/.test(lower)) {
    args.groupBy = 'ticket_type';
  }
  const filters = [];
  const comparingTickets = args.groupBy === 'ticket_type' || FREE_PAID.test(lower);
  for (const word of lower.match(FILTER_WORDS) ?? []) {
    if ((word === 'free' || word === 'paid') && comparingTickets) continue; // comparing them, not filtering
    if (args.groupBy === 'day' && /saturday|sunday/.test(word)) continue;
    if (/^(all|both) days$/.test(word)) continue;
    if (!filters.includes(word)) filters.push(word);
  }
  if (/\b(all days|both days|everything|overall|no filter|all of them)\b/.test(lower)) {
    args.filters = ['all'];
  } else if (filters.length) {
    args.filters = filters;
  }
  const onChart = context?.slide?.kind === 'comparison';
  if (!onChart && !args.metric) args.metric = 'no-shows';
  return { tool: 'query_data', args };
}

// --- audience -------------------------------------------------------------

const PEOPLE_PLURAL =
  'graders|students|kids|children|beginners|experts|engineers|developers|programmers|managers|executives|founders|investors|teachers|parents|adults|teens|teenagers|seniors|doctors|nurses|designers|scientists|people|folks|learners|newcomers|novices|newbies|professionals|customers|clients|users|marketers|lawyers|analysts|toddlers|undergraduates|undergrads|pupils|laypeople|everyone|everybody|dummies|grown-?ups|grandparents|year[\\s-]olds?|audiences?';
const PEOPLE_SINGULAR =
  'beginner|expert|child|kid|student|layperson|novice|newcomer|toddler|teenager|teen|engineer|developer|programmer|manager|executive|founder|investor|teacher|parent|adult|senior|doctor|nurse|designer|scientist|grandma|grandmother|grandpa|grandfather|mom|mum|dad|boss|ceo|friend|class|classroom|team|board|staff|grader';
const PEOPLE = [
  new RegExp(`\\b(?:${PEOPLE_PLURAL})$`),
  new RegExp(`^(?:a|an|my|our|the)\\s+(?:[\\w-]+\\s+){0,3}(?:${PEOPLE_SINGULAR})$`),
  /^(?:someone|somebody|anyone|anybody|people|those|folks|a person|an audience)\s+(?:new to|who|that|with|without)\b/,
];

/** Splits a trailing "for <people>" off a slide cue; null when the tail is not an audience. */
function splitAudience(text) {
  const m = /^(.*\S)\s+for\s+(.+?)[.!?]*$/i.exec(text);
  if (!m) return null;
  const audience = m[2].trim();
  const topic = m[1].replace(/[,;:\s]+$/, '');
  if (!topic || audience.split(' ').length > 8) return null;
  return PEOPLE.some((p) => p.test(audience.toLowerCase())) ? { topic, audience } : null;
}

// Accept whole commands only. Never guess slide numbers in a deletion.
function routeDeckCommand(cmd) {
  const command = args => ({ tool:'control_deck', args });
  if (/^(?:delete|remove) (?:this|the current|current|the selected) slide$/.test(cmd)) return command({action:'delete_slide'});
  const remove = /^(?:delete|remove)\s+(?:the\s+)?slides?\s+(.+)$/i.exec(cmd);
  if (remove) {
    const list = remove[1].replace(/\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+/g, ',');
    if (!/^\d+(?:,\d+)*$/.test(list)) return {tool:null,message:'Give the exact slide numbers, for example “delete slides 3 and 4”.'};
    const slides = [...new Set(list.split(',').map(Number))];
    if (slides.some(n => n < 1 || n > 128)) return {tool:null,message:'Use slide numbers from 1 to 128.'};
    return command({action:'delete_slides',slides});
  }
  const numbers = ['one','two','three','four','five','six','seven','eight','nine','ten'];
  const numbered = cmd.replace(/^(go to|select|jump to) slide ([a-z]+)$/, (whole, verb, word) =>
    numbers.includes(word) ? verb + ' slide ' + (numbers.indexOf(word) + 1) : whole);
  const select = /^(?:go to|select|jump to) slide (\d+)$/.exec(numbered);
  if (select) return command({action:'select_slide',slide:Number(select[1])});
  const duplicate = /^duplicate (?:the |this |current )?slide(?: (\d+))?$/.exec(cmd);
  if (duplicate) return command({action:'duplicate_slide',...(duplicate[1] ? {slide:Number(duplicate[1])} : {})});
  const move = /^move slide (\d+) to (?:position |slide )?(\d+)$/.exec(cmd);
  if (move) return command({action:'move_slide',slide:Number(move[1]),to:Number(move[2])});
  if (/^(?:next|previous) slide$/.test(cmd)) return command({action:'navigate',direction:cmd.split(' ')[0]});
  if (/^(?:present|start (?:the )?presentation|present (?:the |this )?deck)$/.test(cmd)) return command({action:'present'});
  if (/^(?:exit|stop|end) (?:the )?presentation$/.test(cmd)) return command({action:'exit_presentation'});
  if (/^(?:undo|redo) (?:the |my |last )?deck edit$/.test(cmd)) return command({action:cmd.startsWith('undo') ? 'undo' : 'redo'});
  return null;
}

/**
 * Pattern-based routing used when no AI key is available.
 *
 * Anything the presenter says is a slide unless it is clearly a command. A cue
 * is a command only when it STARTS with one (after a short filler such as "ok"
 * or "can you"); a question-shaped cue is a slide unless it asks about the
 * loaded data. A wrong command is worse than a new slide.
 */
export function routeOffline(rawText, context = {}) {
  const text = String(rawText ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return { tool: null, message: 'Type or say a cue first.' };
  const lower = text.toLowerCase().replace(/[.!?]+$/, '');
  const onChart = context?.slide?.kind === 'comparison';
  const command = stripFillers(text);
  const cmd = command.toLowerCase().replace(/’/g, "'").replace(/[.!?]+$/, '');
  const question = QUESTION.test(cmd);

  const chart = parseChartCue(text, context);
  if (chart) return {tool:'show_chart',args:chart};
  const generated = /^(?:generate|create|draw|make)\s+(?:me\s+)?(?:an?\s+)?(?:original\s+|AI[- ]generated\s+)?(?:image|illustration|picture|photo)\s+(?:of|showing)\s+(.+?)[.!?]*$/i.exec(command);
  if (generated) return {tool:'add_image',args:{generate_prompt:generated[1]}};
  if (/\bvenn diagram\b/i.test(cmd) && /^(?:show|draw|make|create|compare|build|give|put|add|find|venn)\b/i.test(cmd)) {
    return {tool:'show_diagram',args:{kind:'venn',question:text}};
  }
  if (onChart) {
    const filters = chartFollowUp(lower);
    if (filters) return { tool: 'query_data', args: { filters } };
  }

  if (!question) {
    const deckCommand = routeDeckCommand(cmd);
    if (deckCommand) return deckCommand;
    const requestedImages = positionedSubjects(command);
    if (requestedImages) {
      const existing = /^(?:add|put|place)\b/i.test(command) || /^show\s+(?:an?\s+)?(?:images?|photos?|pictures?)\b/i.test(command);
      return existing ? {tool:'edit_current_slide',args:{images:requestedImages}} :
        {tool:'show_slide',args:{topic:text,images:requestedImages}};
    }
    if (/^(?:add|put|place|show)(?: some| two| the)? (?:images|photos|pictures) (?:on|to) (?:both|either) sides?\b/.test(cmd)) {
      return {tool:'edit_current_slide',args:{image_layout:'both_sides'}};
    }
    const textEdit = /^(?:change|set|update|rename) (?:the |this |current )?(?:slide(?:['’]s)? )?(title|headline|body|example) to (.+?)[.!?]*$/i.exec(command);
    if (textEdit) {
      const field = textEdit[1].toLowerCase();
      return {tool:'edit_current_slide',args:{[field === 'title' ? 'headline' : field]:textEdit[2]}};
    }
    const format = routeFormat(command);
    if (format) return format;
    const move = spotlightMove(cmd);
    if (move) return { tool: 'spotlight', args: { move } };
    if (UNDO.test(cmd)) return { tool: 'undo', args: {} };
    if (RESUME.test(cmd)) return { tool: 'resume', args: {} };
  }

  if (/^(?:(?:show|find|draw|add|make|create|build)\b.*?\b(?:diagram|flow\s?chart)\b|(?:diagram|flow\s?chart)\s+\S)/.test(cmd)) {
    const listed = /\bwith (?:these |the )?steps\s*[:,]?\s+(.+)$/i.exec(command);
    if (listed) {
      const steps = listed[1].replace(/[.!?]+$/, '').split(/\s*(?:→|->|,|;)\s*/u)
        .map(step => step.replace(/^and\s+/i, '').trim()).filter(Boolean);
      if (steps.length >= 2) return {tool:'show_diagram',args:{title:'Process',steps}};
    }
    const stated = /^(.+?)\s*:\s*(.+)$/u.exec(command);
    if(stated){
      const steps=stated[2].split(/\s*(?:→|->)\s*/u);
      if(steps.length>1){
        const title=stated[1].replace(/^(?:(?:show|draw|add|make|create|build)\s+)?(?:me\s+)?(?:a\s+|an\s+)?(?:process\s+)?(?:diagram|flow\s?chart)\s+(?:of\s+|for\s+)?/i,'') || 'Process';
        return {tool:'show_diagram',args:{title,steps}};
      }
    }
    return {tool:'show_diagram',args:{question:text}};
  }
  if (isDataCue(cmd, question, onChart)) return routeData(text, context);

  if (context?.slide?.kind === 'graph') {
    const restyle = /^(?:switch|change|make|show).*(?:as |to |a )(line|bar) (?:graph|chart)$/.exec(cmd);
    if (restyle) return {tool:'show_chart',args:{chart_type:restyle[1]}};
  }
  if (/^(?:(?:show|draw|add|make|create|plot)\b.*?\b(?:chart|graph)\b|(?:graph|chart|plot)\s+\S)/.test(cmd)) {
    const chartType = /\b(bar|line) (?:graph|chart)\b/.exec(cmd)?.[1];
    return {tool:'show_chart',args:{question:text,...(chartType ? {chart_type:chartType} : {})}};
  }

  // An explicit request to look a figure up on the web.
  const lookup = /^(?:(?:please|ok|okay|now|can you|could you)[,\s]+)*(?:look up|find (?:me )?(?:a |the )?(?:stat|statistic|number|figure)(?: (?:on|for|about))?|(?:give|get) me (?:a |the )?(?:quick )?(?:stat|statistic|number|figure)(?: (?:on|for|about))?|quick stat(?:istic)?(?: (?:on|for|about))?|stat(?:istic)?\s*[:\-–—])\s*(.+)$/i.exec(text);
  if (lookup && lookup[1].trim()) return { tool: 'quick_stat', args: { question: lookup[1].trim() } };

  // Everything else is something to teach: make a slide for it.
  const args = { topic: text };
  const split = splitAudience(text);
  if (split) Object.assign(args, split);
  args.topic = args.topic.replace(/^(new slide|next slide|slide)\s*[:\-–—]?\s*/i, '').trim() || text;
  if (/\b(simpler|more simply|plainer|easier|like i'?m five)\b/.test(lower)) args.focus = 'simpler';
  else if (/\b(an?|another|give me an?) example\b/.test(lower)) args.focus = 'example';
  else if (/\b(more detail|go deeper|in depth|technical)\b/.test(lower)) args.focus = 'more detail';
  return { tool: 'show_slide', args };
}

/**
 * @returns {Promise<{tool: string, args: object, router: 'openai'|'offline'} | {tool: null, message: string}>}
 */
export async function routeCue(text, context = {}, { fetchImpl, env = process.env, timeoutMs = 6000 } = {}) {
  const cue = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!cue) return { tool: null, message: 'Type or say a cue first.' };

  const direct = routeOffline(cue,context);
  if (direct.args?.generate_prompt || direct.tool === 'control_deck' || direct.tool === 'edit_current_slide' || direct.tool === 'show_diagram' || direct.tool === 'show_chart' || direct.tool === null) {
    return direct.tool ? {...direct,router:'offline'} : direct;
  }
  if (hasKey(env)) {
    try {
      const message = await chat(
        {
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: `${contextText(context)}\n\nThe presenter said: ${cue}` },
          ],
          tools: TOOLS.map((t) => ({
            type: 'function',
            function: { name: t.name, description: t.description, parameters: t.inputSchema },
          })),
          tool_choice: 'required',
          temperature: 0,
          max_tokens: 200,
        },
        { fetchImpl, env, timeoutMs },
      );
      const call = message.tool_calls?.[0]?.function;
      if (call && getTool(call.name)) {
        let args = {};
        try {
          args = call.arguments ? JSON.parse(call.arguments) : {};
        } catch {
          args = {};
        }
        if (call.name === 'show_slide' && !args.topic) args.topic = cue;
        return { tool: call.name, args, router: 'openai' };
      }
    } catch {
      // fall through to the offline router
    }
  }
  const offline = routeOffline(cue, context);
  return offline.tool ? { ...offline, router: 'offline' } : offline;
}
