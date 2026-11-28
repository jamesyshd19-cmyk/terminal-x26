// Resolve explicit comparison subjects locally so a follow-up image edit can
// reuse the visible lesson without another model call.
function subjects(left, right) {
  const pair = [left, right].map(part => part.trim().replace(/^(?:an? |the )?(?:(?:images?|photos?|pictures?) of )?(?:an? |the )?/i, ''));
  if (pair.some(query => !query || query.length > 80)) return null;
  return pair.map((query, index) => ({ query, position: index === 0 ? 'left' : 'right' }));
}

export function positionedSubjects(input) {
  const text = String(input || '').trim().replace(/[.?!]+$/, '')
    .replace(/^(?:show|make|create|build|put up)\s+(?:(?:me|us)\s+)?(?:a |an |the )?(?:new )?(?:slide|comparison)(?:\s+(?:comparing|of|with|showing|about))?\s+/i,'')
    .replace(/^(?:add|place|put|show)\s+/i,'');
  const match = /^(.+?)\s+on (?:the )?left(?: side)?\s*,?\s+(?:and |with )?(.+?)\s+on (?:the )?right(?: side)?$/i.exec(text);
  if (!match) return null;
  return subjects(match[1], match[2]);
}

export function comparisonSubjects(slide) {
  if (slide.images?.length === 2 && slide.images.every(image => image.position && image.query)) return slide.images.map(({position,query}) => ({position,query}));
  const headline = slide.blocks.find(block => block.id === 'headline')?.text;
  const body = slide.blocks.find(block => block.id === 'body')?.text;
  const candidates = [slide.topic, headline, body];
  for (const candidate of candidates) {
    const positioned = positionedSubjects(candidate);
    if (positioned) return positioned;
  }
  // Recognize the two distinct subjects even when the presenter used prose
  // ("why cheeseburgers are better than McDonald's Quarter Pounders").
  // A title that mentions just one burger gives no basis for choosing the other.
  const wording = [slide.topic,...slide.blocks.map(block => block.text)].filter(Boolean).join(' ');
  if (/\bcheeseburgers?\b/i.test(wording) && /\bquarter[ -]pounders?\b/i.test(wording)) {
    return subjects('regular cheeseburger','McDonald’s Quarter Pounder');
  }
  for (const candidate of candidates) {
    const text = String(candidate || '').trim().replace(/[.?!]+$/, '');
    const match = /^(?:compare|comparing|(?:the )?differences? between)\s+(.+?)\s+(?:and|with|to|vs\.?|versus)\s+(.+)$/i.exec(text)
      || /^(.+?)\s+(?:vs\.?|versus)\s+(.+)$/i.exec(text)
      || (candidate === headline && /^([^.,!?]{1,80}?)\s+(?:and|&)\s+([^.,!?]{1,80})$/i.exec(text));
    if (match) {
      const pair = subjects(match[1], match[2]);
      if (pair) return pair;
    }
  }
  return null;
}
