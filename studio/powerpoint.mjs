import {validateDeck} from './model.mjs';

const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const presentation = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const namespaces = `xmlns:p="${presentation}" xmlns:a="${drawing}" xmlns:r="${office}"`;
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const themes = {
  ink: ['202523', 'FBF7EC', 'B9D49B'], paper: ['F6F2E7', '232D2A', '335945'],
  clay: ['E6B59E', '38221F', '863D2D'], moss: ['33483D', 'F8F2DF', 'C6D899'],
};

function escape(value) {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu, '\uFFFD')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
function color(value, fallback) {
  if (!value) return fallback;
  const hex = value.slice(1).toUpperCase();
  return hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
}
const rgb = value => `<a:srgbClr val="${value}"/>`;
const fill = value => `<a:solidFill>${rgb(value)}</a:solidFill>`;
const emu = pixels => Math.round(pixels * 9525);
const transform = ({x, y, w, h}) => `<a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>`;
const geometry = type => `<a:prstGeom prst="${type}"><a:avLst/></a:prstGeom>`;
const noLine = '<a:ln><a:noFill/></a:ln>';
const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const tree = content => `<p:spTree>${group}${content}</p:spTree>`;
const colorMap = 'accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" tx1="dk1" tx2="dk2" hlink="hlink" folHlink="folHlink"';
const useMasterColors = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';

function relationships(items) {
  const links = items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.includes('://') ? type : office + '/' + type}" Target="${target}"/>`);
  return `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.join('')}</Relationships>`;
}

function themePart() {
  const scheme = {dk1:'232D2A',lt1:'FFFFFF',dk2:'202523',lt2:'F6F2E7',accent1:'335945',accent2:'BA684E',accent3:'D7E59B',accent4:'F19C81',accent5:'33483D',accent6:'E6B59E',hlink:'2958A4',folHlink:'6B4574'};
  const colors = Object.entries(scheme).map(([key, value]) => `<a:${key}>${rgb(value)}</a:${key}>`).join('');
  const fonts = (name, face) => `<a:${name}><a:latin typeface="${face}"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}>`;
  const ph = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const lines = [6350, 12700, 19050].map(w => `<a:ln w="${w}">${ph}<a:prstDash val="solid"/></a:ln>`).join('');
  const styles = `<a:fillStyleLst>${ph.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${lines}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${ph.repeat(3)}</a:bgFillStyleLst>`;
  return `<a:theme xmlns:a="${drawing}" name="OnCue"><a:themeElements><a:clrScheme name="OnCue">${colors}</a:clrScheme><a:fontScheme name="OnCue">${fonts('majorFont','Georgia')}${fonts('minorFont','Arial')}</a:fontScheme><a:fmtScheme name="OnCue">${styles}</a:fmtScheme></a:themeElements></a:theme>`;
}

function textBody(item, foreground) {
  const title = item.role === 'title', label = item.role === 'label';
  const font = title ? 'Georgia' : 'Arial';
  const size = Math.round((item.fontSize ?? (title ? 72 : label ? 16 : 30)) * 75);
  const spacing = Math.round(size * (title ? -.045 : label ? .09 : -.015));
  const format = (bold, highlight) => `sz="${size}" b="${bold || item.bold || label ? 1 : 0}" spc="${spacing}">${fill(highlight ? '292617' : color(item.color, foreground))}${highlight ? `<a:highlight>${rgb('FFDF88')}</a:highlight>` : ''}<a:latin typeface="${font}"/>`;
  const text = item.text;
  // PresentationML uses a paragraph per line. Track marks in the original UTF-16 offsets.
  const dividesPair = index => /[\uD800-\uDBFF][\uDC00-\uDFFF]|\r\n/.test(text.slice(Math.max(0, index - 1), index + 1));
  const marks = (item.marks || []).map(({start, end, mark}) => ({
    start: dividesPair(start) ? start - 1 : start,
    end: dividesPair(end) ? end + 1 : end,
    mark,
  }));
  const boundaries = new Set([0, text.length]);
  for (const {start, end} of marks) { boundaries.add(start); boundaries.add(end); }
  const paragraphs = [[]];
  const offsets = [...boundaries].sort((a, b) => a - b);
  for (let i = 1; i < offsets.length; i++) {
    const start = offsets[i - 1];
    const active = marks.filter(m => m.start <= start && start < m.end);
    const props = format(active.some(m => m.mark === 'bold'), active.some(m => m.mark === 'highlight'));
    const lines = text.slice(start, offsets[i]).split(/\r\n|\r|\n/);
    for (const [n, line] of lines.entries()) {
      if (n) paragraphs.push([]);
      if (line) paragraphs.at(-1).push(`<a:r><a:rPr ${props}</a:rPr><a:t>${escape(line)}</a:t></a:r>`);
    }
  }
  const lineHeight = title ? 104000 : label ? 120000 : 124000;
  const pPr = `<a:pPr><a:lnSpc><a:spcPct val="${lineHeight}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft></a:pPr>`;
  const body = paragraphs.map(runs => `<a:p>${pPr}${runs.join('')}<a:endParaRPr ${format(false, false)}</a:endParaRPr></a:p>`).join('');
  return `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t" vertOverflow="clip" horzOverflow="clip"><a:noAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody>`;
}

function shape(item, index, theme) {
  const text = item.type === 'text';
  const nv = `<p:nvSpPr><p:cNvPr id="${index}" name="${item.type} ${index}"/><p:cNvSpPr${text ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr>`;
  const props = transform(item) + geometry(item.type === 'ellipse' ? 'ellipse' : 'rect') + (text ? '<a:noFill/>' : fill(color(item.fill, theme[2]))) + noLine;
  return `<p:sp>${nv}<p:spPr>${props}</p:spPr>${text ? textBody(item, theme[1]) : ''}</p:sp>`;
}

async function mediaPart(src) {
  const ext = src.startsWith('data:image/png;') ? 'png' : src.startsWith('data:image/jpeg;') ? 'jpeg' : 'webp';
  const bytes = Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), c => c.charCodeAt(0));
  // PNG dimensions are fixed in IHDR, so ordinary PNGs can export in a worker or Node as well.
  if (typeof Image === 'undefined' && ext === 'png' && bytes.length >= 24) {
    const view = new DataView(bytes.buffer);
    const width = view.getUint32(16), height = view.getUint32(20);
    if (width && height) return {ext, bytes, width, height};
  }
  if (typeof Image === 'undefined') throw new Error('Export this image from Studio in a browser.');
  const image = new Image();
  image.src = src;
  await image.decode();
  const {naturalWidth:width, naturalHeight:height} = image;
  if (ext !== 'webp') return {ext, bytes, width, height};
  // Office readers have uneven WebP support. Embed a PNG rendition at up to 2× slide resolution.
  const ratio = Math.min(1, 1920 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('Could not convert an embedded image for PowerPoint.');
  return {ext:'png', bytes:new Uint8Array(await png.arrayBuffer()), width, height};
}

function picture(item, index, rel, media) {
  if (item.fit === 'contain') {
    const scale = Math.min(item.w / media.width, item.h / media.height);
    const w = media.width * scale, h = media.height * scale;
    item = {...item,x:item.x+(item.w-w)/2,y:item.y+(item.h-h)/2,w,h};
  }
  const ratio = (item.w / item.h) / (media.width / media.height);
  const horizontal = ratio < 1 ? Math.round((1 - ratio) * 50000) : 0;
  const vertical = ratio > 1 ? Math.round((1 - 1 / ratio) * 50000) : 0;
  const crop = `<a:srcRect l="${horizontal}" r="${horizontal}" t="${vertical}" b="${vertical}"/>`;
  return `<p:pic><p:nvPicPr><p:cNvPr id="${index}" name="Picture ${index}" descr="${escape(item.alt || '')}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${transform(item)}${geometry('rect')}${noLine}</p:spPr></p:pic>`;
}

const crcTable = Uint32Array.from({length:256}, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

// The deck size limits keep every part and offset within classic ZIP's 32-bit range.
function zip(parts) {
  const utf8 = new TextEncoder();
  const chunks = [], central = [];
  let offset = 0, directoryLength = 0;
  for (const [path, data] of parts) {
    const name = utf8.encode(path), bytes = typeof data === 'string' ? utf8.encode(xml + data) : data;
    const header = new Uint8Array(30 + name.length), h = new DataView(header.buffer);
    const checksum = crc32(bytes);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true);
    h.setUint16(12, 0x21, true); h.setUint32(14, checksum, true);
    h.setUint32(18, bytes.length, true); h.setUint32(22, bytes.length, true); h.setUint16(26, name.length, true);
    header.set(name, 30);
    const entry = new Uint8Array(46 + name.length), c = new DataView(entry.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
    c.setUint16(8, 0x800, true); c.setUint16(14, 0x21, true); c.setUint32(16, checksum, true);
    c.setUint32(20, bytes.length, true); c.setUint32(24, bytes.length, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    entry.set(name, 46);
    chunks.push(header, bytes); central.push(entry);
    offset += header.length + bytes.length; directoryLength += entry.length;
  }
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, parts.size, true); e.setUint16(10, parts.size, true);
  e.setUint32(12, directoryLength, true); e.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, end], {type:mime});
}

/** Build a self-contained, editable PowerPoint presentation in the browser. */
export async function exportPowerPoint(input) {
  const deck = validateDeck(input), parts = new Map(), overrides = [];
  function add(path, data, contentType) {
    parts.set(path, data);
    if (contentType) overrides.push(`<Override PartName="/${path}" ContentType="${contentType}"/>`);
  }
  const presentationType = name => `application/vnd.openxmlformats-officedocument.presentationml.${name}+xml`;
  add('_rels/.rels', relationships([['rId1','officeDocument','ppt/presentation.xml'],['rId2','http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties','docProps/core.xml']]));
  add('docProps/core.xml', `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escape(deck.title)}</dc:title></cp:coreProperties>`, 'application/vnd.openxmlformats-package.core-properties+xml');
  add('ppt/theme/theme1.xml', themePart(), 'application/vnd.openxmlformats-officedocument.theme+xml');
  const master = `<p:sldMaster ${namespaces}><p:cSld>${tree('')}</p:cSld><p:clrMap ${colorMap}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`;
  add('ppt/slideMasters/slideMaster1.xml', master, presentationType('slideMaster'));
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', relationships([['rId1','slideLayout','../slideLayouts/slideLayout1.xml'],['rId2','theme','../theme/theme1.xml']]));
  add('ppt/slideLayouts/slideLayout1.xml', `<p:sldLayout ${namespaces} type="blank" preserve="1"><p:cSld name="Blank">${tree('')}</p:cSld>${useMasterColors}</p:sldLayout>`, presentationType('slideLayout'));
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', relationships([['rId1','slideMaster','../slideMasters/slideMaster1.xml']]));
  const presentationRels = [['rId1','slideMaster','slideMasters/slideMaster1.xml']], slideIds = [];
  const assets = new Map();
  for (const [n, slide] of deck.slides.entries()) {
    const number = n + 1, theme = themes[slide.theme];
    const rels = [['rId1','slideLayout','../slideLayouts/slideLayout1.xml']], shapes = [];
    for (const [i, item] of slide.elements.entries()) {
      const index = i + 2;
      if (item.type !== 'image') { shapes.push(shape(item, index, theme)); continue; }
      let media = assets.get(item.src);
      if (!media) {
        const {ext, bytes, width, height} = await mediaPart(item.src);
        media = {file:`image${assets.size + 1}.${ext}`, width, height};
        add('ppt/media/' + media.file, bytes); assets.set(item.src, media);
      }
      const id = `rId${rels.length + 1}`;
      rels.push([id,'image','../media/' + media.file]); shapes.push(picture(item, index, id, media));
    }
    const background = `<p:bg><p:bgPr>${fill(theme[0])}<a:effectLst/></p:bgPr></p:bg>`;
    add(`ppt/slides/slide${number}.xml`, `<p:sld ${namespaces}><p:cSld>${background}${tree(shapes.join(''))}</p:cSld>${useMasterColors}</p:sld>`, presentationType('slide'));
    add(`ppt/slides/_rels/slide${number}.xml.rels`, relationships(rels));
    presentationRels.push([`rId${number + 1}`,'slide',`slides/slide${number}.xml`]);
    slideIds.push(`<p:sldId id="${256 + n}" r:id="rId${number + 1}"/>`);
  }
  add('ppt/presentation.xml', `<p:presentation ${namespaces}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slideIds.join('')}</p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`, presentationType('presentation.main'));
  add('ppt/_rels/presentation.xml.rels', relationships(presentationRels));
  const types = {rels:'application/vnd.openxmlformats-package.relationships+xml',xml:'application/xml',png:'image/png',jpeg:'image/jpeg'};
  const defaults = Object.entries(types).map(([ext, type]) => `<Default Extension="${ext}" ContentType="${type}"/>`);
  add('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaults.join('')}${overrides.join('')}</Types>`);
  return zip(parts);
}
