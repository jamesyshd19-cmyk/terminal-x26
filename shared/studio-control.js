// Used by both MCP discovery and the paired browser before editing a deck.
const enumeration = (...values) => ({type:'string', enum:values});
const index = {type:'integer', minimum:1, maximum:128};
const coordinate = (minimum,maximum) => ({type:'number',minimum,maximum});
const fields = {
  slide:index, element:index, to:index,
  slides:{type:'array',items:index,minItems:1,maxItems:128,uniqueItems:true},
  title:{type:'string',maxLength:240}, text:{type:'string',maxLength:12000},
  layout:enumeration('title','split','quote','blank'), theme:enumeration('ink','paper','clay','moss'),
  shape:enumeration('rect','ellipse'), direction:enumeration('previous','next'), layer:enumeration('forward','backward'),
  x:coordinate(0,960),y:coordinate(0,540),w:coordinate(0.01,960),h:coordinate(0.01,540),
  font_size:coordinate(4,300), bold:{type:'boolean'}, fill:{type:'string',pattern:'^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$'},
  enabled:{type:'boolean'}
};
// A question mark marks an optional argument. Slide and element numbers start at one.
const actions = {
  delete_slides:['slides'], delete_slide:['slide?'], add_slide:['layout?','slide?'], duplicate_slide:['slide?'], move_slide:['slide?','to'],
  select_slide:['slide'], navigate:['direction'], rename_deck:['title'], set_theme:['slide?','theme'],
  insert_text:['slide?','text?'], insert_shape:['slide?','shape'], select_element:['slide?','element'], deselect:[],
  edit_element:['slide?','element?','x?','y?','w?','h?','text?','font_size?','bold?','fill?'],
  move_layer:['slide?','element?','layer'], delete_element:['slide?','element?'],
  undo:[], redo:[], present:[], exit_presentation:[], follow_voice:['enabled'],
  upload_image:[], import_json:[], export_json:[], export_pptx:[], export_pdf:[], print:[]
};
export const CONTROL_DECK = {
  name:'control_deck',title:'Control the Studio deck',
  description:'Edit the paired Studio deck. Use one-based slide numbers and one-based element numbers (back to front). Omit slide or element to use the current selection. Delete numbered slides together with delete_slides and slides, e.g. [3,4]. Move a slide to its final number with to. Add or duplicate after the given slide. edit_element changes the supplied geometry (960 × 540), text, font_size, bold or hex fill together. File actions prompt the presenter to click in Studio. Actions with their arguments (? means optional): '+Object.entries(actions).map(([name,keys]) => name+'('+keys.join(', ')+')').join('; ')+'.',
  inputSchema:{type:'object',required:['action'],additionalProperties:false,properties:{action:enumeration(...Object.keys(actions)),...fields}}
};

function valid(schema,value) {
  if (schema.enum) return schema.enum.includes(value);
  if (schema.type === 'array') return Array.isArray(value) && value.length >= 1 && value.length <= 128 &&
    new Set(value).size === value.length && Array.from(value).every(n => valid(schema.items,n));
  if (schema.type === 'string') return typeof value === 'string' &&
    (!schema.pattern || new RegExp(schema.pattern).test(value)) && (schema.maxLength === undefined || value.length <= schema.maxLength);
  if (schema.type === 'boolean') return typeof value === 'boolean';
  return Number.isFinite(value) && (schema.type !== 'integer' || Number.isInteger(value)) && value >= schema.minimum && value <= schema.maximum;
}
export function validateControlDeck(raw) {
  const reject = message => ({ok:false,message});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.action !== 'string' || !Object.hasOwn(actions,raw.action)) return reject('Choose a supported Studio action.');
  const spec = actions[raw.action], args = {action:raw.action};
  const allowed = new Set(spec.map(key => key.replace(/\?$/,'')));
  for (const key of Object.keys(raw)) {
    if (key === 'action') continue;
    if (!allowed.has(key) || !valid(fields[key],raw[key])) return reject('Invalid '+key+' for '+raw.action+'.');
    args[key] = raw[key];
  }
  for (const key of spec) if (!key.endsWith('?') && !Object.hasOwn(args,key)) return reject('Supply '+key+' for '+raw.action+'.');
  if (args.action === 'edit_element' && !Object.keys(args).some(key => !['action','slide','element'].includes(key))) return reject('Supply the element changes.');
  return {ok:true,args};
}
