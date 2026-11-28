// Hands-free listening. The presenting page sends each finished sentence it
// hears; one fast model call decides whether the sentence is a cue and, for a
// new slide, writes the wording in the same call. Ordinary narration is held:
// nothing changes on screen.

import { TOOLS, getTool } from '../shared/contract.js';
import { hasKey } from './openai.js';
import { respond } from './media.js';
import { routeOffline } from './router.js';

export function liveModel(env = process.env) {
  return (env.ONCUE_LIVE_MODEL && env.ONCUE_LIVE_MODEL.trim()) || 'gpt-6-luna';
}

/** Thinking effort for the live model. The gpt-6 family rejects "none"; its lowest is "low". */
export function liveEffort(env = process.env) {
  const set = env.ONCUE_LIVE_EFFORT && env.ONCUE_LIVE_EFFORT.trim().toLowerCase();
  if (set) return set;
  return /^gpt-5\.[0-5]/.test(liveModel(env)) ? 'none' : 'low';
}

const INSTRUCTIONS = `You run the slides for a presenter who is speaking live to an audience. You hear one sentence at a time from a speech recogniser (expect small transcription mistakes and missing punctuation). The presenter does NOT give commands. They simply talk, and you follow the flow of what they are saying and keep the screen matched to it. Decide what, if anything, should change on screen for this sentence and call exactly ONE tool, or call NO tool and reply with the single word: hold.

Read the sentence for what the presenter is pointing at or moving to:

1. A new subject or point -> show_slide. This includes questions ("so what is marketing?"), announcements ("let's talk about photosynthesis", "moving on to pricing", "the next thing is brands"), and references to content as if it were on screen ("and looking at this text here on how hamburgers beat cheeseburgers", "as you can see here, cats sleep most of the day", "this part is about why the sky is blue", "here we have the water cycle"). When they refer to text or a slide "on" a subject, that subject is the slide: write it. YOU write the headline, body and example for the current audience, from general knowledge about the subject they named. Add image_queries with one concrete photographable subject unless the idea is purely abstract.
   Write about the subject itself, never about "the text" or "the slide" ("this text here on how hamburgers beat cheeseburgers" -> a slide giving the reasons hamburgers beat cheeseburgers).
   FIRST compare the sentence with the slide that is showing. If it is still about that slide's subject, do NOT make another slide. A new slide needs a genuinely different subject, usually signalled by a turn such as "now", "next", "moving on", "on the other hand", "that brings us to", or by a question.

1b. Something worth seeing about the subject that is ALREADY on screen -> add_point. As the presenter keeps talking, pull the text of each real point they make onto the slide: a reason, a fact, a step, a consequence, a takeaway ("and the big thing is that it is simpler" -> "It is simpler"; "it also costs less to make" -> "Costs less to make"; "so imagine you have a lemonade stand and nobody knows about it" -> "No one buys what they have never heard of"; "and that's really it, people need to know you exist" -> "People need to know you exist"). Write it in 3 to 10 plain words from what they said. Do not add facts or numbers they did not say, and do not repeat what the slide already says in its headline, body or points. If the slide already has four points, hold.
   If instead they single out words that are already on the slide ("the key word here is discover", "notice it says people who need it"), use format_text to highlight those exact words.

2. A picture -> add_image. "Here is what that looks like", "this picture of a lemonade stand", "as this photo shows", "imagine a busy street market" (when a lesson slide is showing and it has room). Choose concrete photographable subjects from what they said.

3. A number about the world -> quick_stat. "If you look at the numbers on teen screen time", "this statistic on how many people own a phone", "about how many people live in Canada, by the way?", "the data on startup failure is striking". Pass what should be looked up as the question. Never state or guess a number yourself, and do not use quick_stat for the attendance data.

3b. An explicit request for a graph about the world -> show_chart with the question for sourced web lookup. A named process or flow diagram -> show_diagram. Only pass steps already given by the presenter; when they ask you to find a diagram, pass the question so OnCue searches for the documented process.

4. The event attendance data (registrations, check-ins, no-shows, free versus paid tickets, Saturday or Sunday), or a follow-up while a chart is showing ("and on Saturday it is different", "what about Sunday") -> query_data.

5. Reading through the slide ("let's take this one sentence at a time", "first", "then the next part", "okay, all together") -> spotlight.

6. Changing their mind ("actually no, go back", "scratch that", "undo") -> undo. Returning from a chart or statistic to the lesson ("anyway, back to what we were saying", "so, back to marketing") -> resume.

8. An idea with a SHAPE -> show_diagram, instead of a text slide. Listen for structure in what they say and draw it:
   - steps in order ("first you ask people what they want, then you make it, then you tell them about it") -> kind flow;
   - a loop ("the water evaporates, forms clouds, falls as rain, and then it starts all over again") -> cycle;
   - one thing with several parts, factors or reasons ("there are four parts to marketing: product, price, place and promotion") -> hub, with the thing in center;
   - two things set against each other ("so on one side you have renting and on the other side buying") -> versus, with groups and each item's group;
   - events in time ("it started in 1998, then in 2007 the iPhone came out, and today everyone has one") -> timeline, label = the date;
   - levels from top to bottom ("at the top a few big customers, in the middle regular ones, at the bottom everybody else") -> pyramid.
   Also for "let me draw this out", "picture it like this", "how it works is", "think of it as". Use the labels they said, and complete a well-known structure from accurate general knowledge when they only name it ("the water cycle", "the scientific method"). When a diagram is showing and they add another step or part, call show_diagram again with all the existing items plus the new one (or add_point with just the new label).
   Prefer show_diagram over show_slide whenever the sentence itself lists three or more parts, or two things explicitly compared.

7. The look of the presentation ("can we make this darker", "switch to something more elegant", "let's try a different style", "go back to the plain look") -> set_style.

7b. A request to CHANGE how the slide on screen looks or is laid out -> adjust_slide. This is the one place the presenter does give a command, and it is NEVER a new slide and never changes the words:
   - the background: "change the background to blue", "make the background white", "can you make the background a picture of mountains" -> background (a colour) or background_image (a photographable scene). A specific colour or picture is adjust_slide; only a named overall look ("darker", "more elegant", "the bold style") is set_style;
   - where the text sits: "move the text into the center" -> text_align center and text_position middle; "center the title" -> text_align center, text_part headline; "put that at the bottom" -> text_position bottom;
   - the pictures already on the slide: "move that image to the center and make it bigger" -> image_position center and image_size bigger in ONE call; "make the picture smaller and put it on the left" -> image_size smaller, image_position left. (A NEW picture is add_image.)
   - blur and focus: "blur out everything except people who need it", "just focus on the word discover" -> focus with those exact words from the slide; "unblur it", "okay show everything again" -> focus "none". (Highlight or bold a word is format_text; reading sentence by sentence is spotlight.)
   - "put it back", "back to how it was", "reset the layout" -> reset true.
   EDIT RULE: whenever the sentence asks to change something about what is on screen (its background, where text or a picture sits, its size, an arrow, a blur), it is an edit of the current slide: call adjust_slide (or format_text, edit_current_slide, add_image). Never call show_slide for it, never make a slide whose title is the request, and never write a slide about how to do it. If no tool can do it, reply hold. A question or topic that merely contains a colour or the word "background" ("why is the sky blue", "the background of the French Revolution") is still a subject -> show_slide.

Reply "hold" (no tool) when the sentence:
- is a personal aside or anecdote with no point for the audience to take away ("honestly I had one yesterday and it was great"), or only repeats what is already on the slide;
- is addressed to the room ("good morning everyone", "any questions?", "can you hear me at the back?", "thank you");
- is filler, a false start, or too fragmentary to tell what it is about ("um so yeah", "and then the").
A needless change is distracting, so do not change the screen for the same subject twice. But do not wait to be asked: when the presenter moves to something new or points at something, put it up.

Slide writing rules: headline at most 60 characters, no trailing period. Body is 2 or 3 short complete sentences, at most 240 characters. Example is one concrete everyday sentence, at most 150 characters. Match vocabulary to the audience. Be accurate; no statistics, dates or quotes you are not certain of. For a playful or opinion subject (which food is better, a favourite team), write it as a light-hearted case with reasons people give, not as established fact. Plain text only.`;

function contextText(snapshot, recent) {
  const lines = [];
  const slide = snapshot?.slide;
  if (!slide) lines.push('Current slide: none yet.');
  else {
    lines.push(`Current slide (${slide.kind}):`);
    for (const block of slide.blocks ?? []) lines.push(`  ${block.id}: ${block.text}`);
    if (slide.kind === 'comparison' && slide.query) lines.push(`  chart query: ${JSON.stringify(slide.query)}`);
    if (slide.stat) lines.push(`  figure on slide: ${slide.stat.value} ${slide.stat.unit}`.trimEnd());
    if (slide.diagram) {
      lines.push(`  diagram (${slide.diagram.kind ?? 'flow'}${slide.diagram.center ? `, center: ${slide.diagram.center}` : ''}): ${JSON.stringify(slide.diagram.items ?? slide.diagram.steps ?? [])}`);
      if (slide.diagram.groups) lines.push(`  diagram sides: ${JSON.stringify(slide.diagram.groups)}`);
    }
    const photos = Array.isArray(slide.images) ? slide.images.length : 0;
    const points = (slide.blocks ?? []).filter((b) => String(b.id).startsWith('point-')).length;
    if (slide.kind === 'lesson') lines.push(`  photos on slide: ${photos} of 3; points on slide: ${points} of 4`);
    if (slide.look) {
      // adjust_slide: what has already been changed about this slide's layout
      const look = { ...slide.look };
      if (look.focus) {
        const host = (slide.blocks ?? []).find((b) => b.id === look.focus.blockId);
        look.focus = host ? host.text.slice(look.focus.start, look.focus.end) : 'on';
      }
      lines.push(`  layout adjustments (adjust_slide): ${JSON.stringify(look)}`);
    }
  }
  lines.push(`Audience: ${snapshot?.audience || 'not stated (curious adults new to the topic)'}`);
  if (snapshot?.style) lines.push(`Presentation style: ${snapshot.style}`);
  if (snapshot?.backdrop) lines.push(`Background (adjust_slide): ${snapshot.backdrop.image ? `a photo (${snapshot.backdrop.image.alt || 'picture'})` : snapshot.backdrop.color}`);
  if (snapshot?.dataset?.fields) lines.push(`Attendance data fields: ${JSON.stringify(snapshot.dataset.fields)}`);
  lines.push(`A lesson slide is saved to return to: ${snapshot?.canResume ? 'yes' : 'no'}`);
  if (recent?.length) lines.push(`Earlier sentences (already handled, for context only): ${recent.map((r) => `"${r}"`).join(' ')}`);
  return lines.join('\n');
}

const FUNCTIONS = TOOLS.map((tool) => ({
  type: 'function',
  name: tool.name,
  description: tool.description,
  parameters: tool.inputSchema,
  strict: false,
}));

export function diagramModel(env = process.env) {
  return (env.ONCUE_DIAGRAM_MODEL && env.ONCUE_DIAGRAM_MODEL.trim()) || 'gpt-6.2-sol';
}

const DIAGRAM_FUNCTION = FUNCTIONS.find((tool) => tool.name === 'show_diagram');

const DIAGRAM_INSTRUCTIONS = `You draw one diagram for a presenter who is speaking live. Call show_diagram exactly once.
Choose the kind that matches the shape of the idea: flow (steps in order), cycle (a loop that repeats), hub (one idea with parts or factors around it; put the idea in center), versus (two things compared; give groups and each item's group 1 or 2), timeline (events in time; label is the date), pyramid (levels, top first), venn (two named sets in groups, give each item group 1 for left only, 2 for right only or 0 for both, maximum three per region).
Give title, kind and items (two to six), each item with a label of one to four words and, where it helps, a detail of a few words. Use the presenter's own words for the parts they named, in the order they said them. Complete a well-known structure from accurate general knowledge when they only named it. Do not invent statistics, dates or quotes. If a diagram is already showing and the sentence adds to it, return ALL its existing parts plus the new one, keeping its title and kind unless the sentence changes them. Never pass question; always draw.`;

/**
 * Draw the diagram with the stronger model. Returns null on any failure so the
 * caller keeps the quick model's draft: a diagram always appears.
 */
async function drawDiagram(heard, snapshot, draft, { recent = [], fetchImpl, env = process.env, timeoutMs = 6000 } = {}) {
  try {
    const request = {
      instructions: DIAGRAM_INSTRUCTIONS,
      input: `${contextText(snapshot, recent)}\n\nThe presenter just said: "${heard}"\n\nA first draft, to improve on: ${JSON.stringify(draft)}`,
      tools: [DIAGRAM_FUNCTION],
      tool_choice: { type: 'function', name: 'show_diagram' },
      parallel_tool_calls: false,
      reasoning: { effort: 'low' },
      max_output_tokens: 900,
    };
    // Fastest tier first. If the account or model does not accept a tier, try the next one.
    const started = Date.now();
    let data = null;
    let tier = null;
    let lastError = null;
    for (const candidate of ['ultrafast', 'fast', 'default']) {
      try {
        ({ data } = await respond(request, { fetchImpl, env, timeoutMs, model: diagramModel(env), tiers: [candidate] }));
        tier = candidate;
        break;
      } catch (error) {
        lastError = error;
        if (!/returned (400|403|404|429)/.test(String(error?.message))) break; // not a tier problem
      }
    }
    if (!data) throw lastError ?? new Error('no answer');
    const ms = Date.now() - started;
    const call = (data.output ?? []).find((item) => item?.type === 'function_call' && item.name === 'show_diagram');
    if (!call) return null;
    const args = JSON.parse(call.arguments || '{}');
    if (!Array.isArray(args.items) || args.items.length < 2 || !args.title) return null;
    delete args.question;
    return { args, ms, tier, model: diagramModel(env) };
  } catch (error) {
    console.error(`[oncue] diagram model failed (${error.message}); using the quick draft`);
    return null;
  }
}

/**
 * A diagram that arrives from VoiceOS (already drafted by its agent) is redrawn by
 * the diagram model on its fastest tier. Returns the arguments to use: the redrawn
 * ones, or the original draft unchanged if there is no key or the call fails.
 */
export async function draftVenn(question, options = {}) {
  const drawn = await drawDiagram(question, {}, {kind:'venn'}, options);
  return drawn?.args?.kind === 'venn' ? drawn.args : null;
}

export async function redrawDiagram(args, snapshot, options = {}) {
  const env = options.env ?? process.env;
  if (!hasKey(env) || !args || args.kind === 'venn' || !(Array.isArray(args.items) || Array.isArray(args.steps))) return args;
  const said = `Draw a diagram titled "${args.title ?? ''}".`;
  const drawn = await drawDiagram(said, snapshot, args, options);
  return drawn ? drawn.args : args;
}

/** Sentences too short or empty to be a cue are held without spending a model call. */
export function worthRouting(text) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  if (words.length === 1) return /^(undo|resume|next|back|clear)$/i.test(words[0].replace(/[.!?]+$/, ''));
  return true;
}

/**
 * @returns {Promise<{tool: string, args: object, router: string, ms: number} | {tool: null, hold: true, router: string, ms?: number}>}
 */
export async function routeHeard(text, snapshot, { recent = [], fetchImpl, env = process.env, timeoutMs = 7000 } = {}) {
  const heard = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!worthRouting(heard)) return { tool: null, hold: true, router: 'filter' };
  const direct = routeOffline(heard, snapshot);
  if (direct.args?.generate_prompt || ['show_diagram','show_chart','edit_current_slide','control_deck'].includes(direct.tool)) return {...direct,router:'offline'};

  if (hasKey(env)) {
    try {
      const { data, ms } = await respond(
        {
          instructions: INSTRUCTIONS,
          input: `${contextText(snapshot, recent)}\n\nThe presenter just said: "${heard}"`,
          tools: FUNCTIONS,
          tool_choice: 'auto',
          parallel_tool_calls: false,
          reasoning: { effort: liveEffort(env) },
          max_output_tokens: 700,
        },
        { fetchImpl, env, timeoutMs, model: liveModel(env), tiers: ['default'] },
      );
      const call = (data.output ?? []).find((item) => item?.type === 'function_call');
      if (!call) return { tool: null, hold: true, router: 'live', ms };
      if (!getTool(call.name)) return { tool: null, hold: true, router: 'live', ms };
      let args = {};
      try {
        args = call.arguments ? JSON.parse(call.arguments) : {};
      } catch {
        args = {};
      }
      if (call.name === 'show_slide' && !args.topic) args.topic = heard;
      // Diagrams are drawn by the stronger model on its fastest tier. The quick model
      // above only decided that this sentence wants a diagram; its draft is the fallback.
      if (call.name === 'show_diagram' && args.kind !== 'venn' && (args.items || args.steps)) {
        const drawn = await drawDiagram(heard, snapshot, args, { recent, fetchImpl, env });
        if (drawn) return { tool: 'show_diagram', args: drawn.args, router: `live+${drawn.model}:${drawn.tier}`, ms: ms + drawn.ms };
      }
      return { tool: call.name, args, router: 'live', ms };
    } catch (error) {
      console.error(`[oncue] live routing failed (${error.message}); using the pattern router`);
    }
  }

  // No key, or the model call failed: only clear commands act; everything else is held,
  // because without a writer a spoken sentence cannot become a real slide.
  const routed = direct;
  if (!routed.tool || routed.tool === 'show_slide') return { tool: null, hold: true, router: 'offline' };
  return { ...routed, router: 'offline' };
}
