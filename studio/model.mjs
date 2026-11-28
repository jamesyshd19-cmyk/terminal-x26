const themes = ['ink', 'paper', 'clay', 'moss']
const elementTypes = ['text', 'rect', 'ellipse', 'image']
const placeholder = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGM4d3vTfwAIMQNbS+nlmgAAAABJRU5ErkJggg=='
const maxImageBytes = 6 * 1024 * 1024
const maxContentLength = 24 * 1024 * 1024
const id = () => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
}

function textBox(text, role, x, y, w, h, fontSize) {
  return { id: id(), type: 'text', text, role, x, y, w, h, fontSize }
}

function shape(type, x, y, w, h, fill) {
  return { id: id(), type, x, y, w, h, fill }
}

export function createElement(type) {
  switch (type) {
    case 'text': return textBox('New text', 'body', 76, 218, 480, 80, 36)
    case 'rect': return shape(type, 350, 192, 260, 156, '#d7e59b')
    case 'ellipse': return shape(type, 378, 168, 204, 204, '#e49c85')
    case 'image': return { id: id(), type, x: 250, y: 132, w: 460, h: 276, src: placeholder }
    default: throw new Error('Unknown element type.')
  }
}

export function createSlide(layout = 'title', theme = 'ink') {
  if (!themes.includes(theme)) throw new Error('Unknown slide theme.')
  const slide = { id: id(), theme, elements: [] }
  switch (layout) {
    case 'title':
      slide.elements.push(textBox('Slide title', 'title', 64, 164, 832, 120, 78),
        textBox('Add a subtitle', 'body', 68, 320, 768, 98, 30))
      break
    case 'split':
      slide.elements.push(textBox('A closer look', 'title', 64, 160, 400, 230, 70),
        textBox('Add your first observation here.', 'body', 526, 180, 364, 198, 32))
      break
    case 'quote':
      slide.elements.push(textBox('“A line worth remembering.”', 'title', 72, 140, 812, 240, 70),
        textBox('Speaker or source', 'label', 76, 412, 770, 46, 20))
      break
    case 'blank': break
    default: throw new Error('Unknown slide layout.')
  }
  return slide
}

export function createDeck() {
  const first = createSlide('blank', 'ink')
  first.elements.push(
    textBox('FIELD NOTES   /   URBAN SOUND', 'label', 60, 54, 560, 34, 17),
    textBox('The listening\ncity', 'title', 54, 126, 590, 242, 92),
    textBox('A field guide to the sounds we walk past.', 'body', 62, 407, 505, 82, 28),
    shape('ellipse', 604, 110, 296, 296, '#d7e59b'),
    shape('ellipse', 636, 142, 232, 232, '#252a27'),
    shape('ellipse', 668, 174, 168, 168, '#d7e59b'),
    shape('ellipse', 700, 206, 104, 104, '#252a27'),
    shape('ellipse', 736, 242, 32, 32, '#f19c81')
  )
  const second = createSlide('blank', 'paper')
  second.elements.push(
    textBox('01   /   STREET LEVEL', 'label', 62, 52, 790, 36, 17),
    textBox('A corner store\nat opening time', 'title', 56, 125, 550, 218, 67),
    textBox('The metal shutter rattles up. A bicycle ticks past. Then the radio comes on.', 'body', 62, 362, 506, 132, 27)
  )
  const heights = [60, 122, 210, 292, 236, 168, 88]
  heights.forEach((height, i) => second.elements.push(shape('rect', 615 + i * 40, 275 - height / 2, 24, height, i === 3 ? '#ba684e' : '#45554a')))
  const third = createSlide('blank', 'ink')
  third.elements.push(
    textBox('02   /   LISTENING EXERCISE', 'label', 62, 52, 798, 36, 17),
    textBox('What can you hear\nfrom where you are?', 'title', 56, 130, 852, 230, 73),
    shape('rect', 63, 386, 82, 6, '#d7e59b'),
    textBox('Listen for ten seconds. Name the nearest sound, then the farthest.', 'body', 62, 419, 830, 86, 26)
  )
  return { version: 1, id: id(), title: 'The listening city', slides: [first, second, third] }
}

// A draft shares immutable strings (including large data URLs) with its snapshot.
function copySlide(slide) {
  return { ...slide, elements: slide.elements.map(element => {
    const copy = { ...element }
    if (element.marks) copy.marks = element.marks.map(range => ({ ...range }))
    return copy
  }) }
}

export function cloneSlide(slide) {
  const copy = copySlide(slide)
  copy.id = id()
  for (const element of copy.elements) element.id = id()
  return copy
}

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function validNumber(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max
}

function uniqueId(value, ids) {
  check(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value) && !ids.has(value), 'Deck IDs must be valid and unique.')
  ids.add(value)
  return value
}

function color(value) {
  check(typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value), 'Use a hex color.')
  return value
}

function validateImage(src) {
  check(typeof src === 'string' && src.length <= 32 + 4 * Math.ceil(maxImageBytes / 3), 'Images must be 6 MiB or smaller.')
  const type = /^data:image\/(png|jpeg|webp);base64,/.exec(src)
  check(type, 'Choose an embedded PNG, JPEG, or WebP image.')
  const body = src.slice(type[0].length)
  const bytes = body.length * 3 / 4 - (body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0)
  check(bytes >= 8 && bytes <= maxImageBytes && body.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(body), 'Invalid base64 image.')
  const head = atob(body.slice(0, 16))
  const signatures = {
    png: head.startsWith('\x89PNG\r\n\x1a\n'),
    jpeg: head.startsWith('\xff\xd8\xff'),
    webp: head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP'
  }
  check(signatures[type[1]], 'Image contents do not match the declared format.')
}

function validateElement(input, ids, budget) {
  check(input && elementTypes.includes(input.type), 'Unknown element type.')
  const {type, x, y, w, h} = input
  check(validNumber(w, 0.01, 960) && validNumber(h, 0.01, 540) && validNumber(x, 0, 960 - w + 0.000001) && validNumber(y, 0, 540 - h + 0.000001), 'Keep the element inside the slide.')
  const element = { id: uniqueId(input.id, ids), type, x, y, w, h }
  if (type === 'text') {
    check(typeof input.text === 'string' && input.text.length <= 12000, 'Text boxes support up to 12,000 characters.')
    element.text = input.text
    if (input.studioField !== undefined) {
      check(input.studioField === 'example', 'Unknown Studio text field.')
      element.studioField = input.studioField
    }
    budget.length += input.text.length
    if (input.role !== undefined) {
      check(['title', 'body', 'label'].includes(input.role), 'Unknown text role.')
      element.role = input.role
    }
    if (input.fontSize !== undefined) {
      check(validNumber(input.fontSize, 4, 300), 'Font size must be between 4 and 300.')
      element.fontSize = input.fontSize
    }
    if (input.color !== undefined) element.color = color(input.color)
    if (input.bold !== undefined) {
      check(typeof input.bold === 'boolean', 'Invalid bold setting.')
      element.bold = input.bold
    }
    if (input.marks !== undefined) {
      check(Array.isArray(input.marks) && input.marks.length <= 256, 'Too many text marks.')
      element.marks = Array.from(input.marks, range => {
        check(range && ['bold', 'highlight'].includes(range.mark) && Number.isInteger(range.start) && Number.isInteger(range.end) && range.start >= 0 && range.end > range.start && range.end <= input.text.length, 'Text mark is outside its text.')
        return { start: range.start, end: range.end, mark: range.mark }
      })
    }
  } else if (type === 'image') {
    budget.length += typeof input.src === 'string' ? input.src.length : 0
    check(budget.length <= maxContentLength, 'Deck content exceeds 24 MiB.')
    validateImage(input.src)
    element.src = input.src
    if (input.studioPosition !== undefined) {
      check(['left','right'].includes(input.studioPosition), 'Unknown image position.')
      element.studioPosition = input.studioPosition
    }
    if (input.alt !== undefined) {
      check(typeof input.alt === 'string' && input.alt.length <= 240, 'Image descriptions support up to 240 characters.')
      element.alt = input.alt
    }
    if (input.fit !== undefined) {
      check(input.fit === 'contain' || input.fit === 'cover', 'Unknown image fitting mode.')
      element.fit = input.fit
    }
  } else if (input.fill !== undefined) element.fill = color(input.fill)
  check(budget.length <= maxContentLength, 'Deck content exceeds 24 MiB.')
  return element
}

export function validateDeck(value) {
  check(value && value.version === 1, 'Choose an OnCue Studio version 1 deck.')
  check(typeof value.title === 'string' && value.title.length <= 240, 'Deck titles support up to 240 characters.')
  check(Array.isArray(value.slides) && value.slides.length >= 1 && value.slides.length <= 128, 'A deck requires 1–128 slides.')
  const ids = new Set()
  const budget = { length: 0, elements: 0 }
  const deck = { version: 1, id: uniqueId(value.id, ids), title: value.title, slides: [] }
  deck.slides = Array.from(value.slides, slide => {
    check(slide && themes.includes(slide.theme), 'Unknown slide theme.')
    check(Array.isArray(slide.elements) && slide.elements.length <= 128, 'A slide supports up to 128 elements.')
    budget.elements += slide.elements.length
    check(budget.elements <= 1024, 'A deck supports up to 1,024 elements.')
    return { id: uniqueId(slide.id, ids), theme: slide.theme, elements: Array.from(slide.elements, element => validateElement(element, ids, budget)) }
  })
  return deck
}

function freezeTree(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeTree)
    Object.freeze(value)
  }
  return value
}

export function sameData(left, right) {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && sameData(left[key], right[key]))
}

export class DeckStore {
  #deck
  #past = []
  #future = []

  constructor(deck = createDeck()) { this.replace(deck) }
  get deck() { return this.#deck }
  get canUndo() { return this.#past.length > 0 }
  get canRedo() { return this.#future.length > 0 }

  change(mutator) {
    const draft = { ...this.#deck, slides: this.#deck.slides.map(copySlide) }
    mutator(draft)
    const next = validateDeck(draft)
    if (sameData(this.#deck, next)) return false
    this.#past.push(this.#deck)
    if (this.#past.length > 50) this.#past.shift()
    this.#future = []
    this.#deck = freezeTree(next)
    return true
  }

  undo() {
    if (!this.canUndo) return false
    this.#future.push(this.#deck)
    this.#deck = this.#past.pop()
    return true
  }

  redo() {
    if (!this.canRedo) return false
    this.#past.push(this.#deck)
    this.#deck = this.#future.pop()
    return true
  }

  replace(deck) {
    this.#deck = freezeTree(validateDeck(deck))
    this.#past = []
    this.#future = []
  }
}

const storageKey = 'oncue-studio-deck-v1'
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('oncue-studio', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('decks')
    let blocked = false
    request.onblocked = () => {
      blocked = true
      reject(new Error('Local deck storage is blocked by another tab. Close it and reload, or export your deck.'))
    }
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return }
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
  })
}

function fallbackRecord() {
  const raw = globalThis.localStorage?.getItem(storageKey)
  return raw == null ? null : JSON.parse(raw)
}

// Binding metadata belongs to this browser's working deck. Imports and exports
// pass through validateDeck, so a deck file cannot claim a live slide.
function openWorkspace(record) {
  if (record == null) return {deck:null, binding:null}
  const deck = validateDeck(record)
  const binding = record._liveBinding
  const slide = deck.slides.find(s => s.id === binding?.slideId)
  if (binding?.deckId !== deck.id || !Array.isArray(binding.elementIds)) return {deck,binding:null}
  if (!slide) {
    // Retain exactly the receipt of an explicitly removed live slide. Refresh
    // may replay the same frame, but a newer revision can create a live slide.
    if (binding.deleted === true && typeof binding.appliedFrame === 'string' &&
        typeof binding.slideId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(binding.slideId)) {
      return {deck,binding:{deckId:deck.id,slideId:binding.slideId,elementIds:[],appliedFrame:binding.appliedFrame,deleted:true,...(typeof binding.scene === 'string' ? {scene:binding.scene} : {})}}
    }
    return {deck,binding:null}
  }
  const ids = new Set(slide.elements.map(e => e.id))
  const elementIds = binding.elementIds.filter(pair => Array.isArray(pair) && pair.length === 2 &&
    (typeof pair[0] === 'string' && /^voice-(?:title|audience|body|example|graph|point-[1-4]|(?:left|right|gallery-[0-2])-(?:image|label|credit|unavailable))$/.test(pair[0])) && ids.has(pair[1]))
  const restored = {deckId:deck.id,slideId:slide.id,elementIds}
  if (typeof binding.appliedFrame === 'string') restored.appliedFrame = binding.appliedFrame
  if (typeof binding.scene === 'string') restored.scene = binding.scene
  return {deck,binding:restored}
}

function checkBaseline(actual, expected) {
  if (!sameData(actual, expected)) {
    const error = new Error('Another tab saved a newer deck. Export your edits or reload to open that save.')
    error.name = 'DeckConflictError'
    throw error
  }
}

// The comparison and put run in a single readwrite transaction, serialized by IndexedDB
// across all tabs of this origin. Read the legacy fallback only if the database is empty.
async function accessDatabase(next, expected) {
  const db = await openDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('decks', next ? 'readwrite' : 'readonly')
      const records = tx.objectStore('decks')
      const read = records.get('current')
      let found
      let failure
      read.onsuccess = () => {
        try {
          found = openWorkspace(read.result === undefined ? fallbackRecord() : read.result)
          if (next) {
            checkBaseline(found, expected)
            records.put(next, 'current')
          }
        } catch (error) {
          failure = error
          tx.abort()
        }
      }
      tx.oncomplete = () => resolve(found)
      tx.onabort = () => reject(failure || tx.error || new Error('Local deck transaction was interrupted.'))
    })
  } finally {
    db.close()
  }
}

export async function saveDeck(deck, previousPersistedDeck = null, liveBinding = null, previousBinding = null) {
  const next = validateDeck(deck)
  if (liveBinding && next.id === liveBinding.deckId) next._liveBinding = liveBinding
  const expected = openWorkspace(previousPersistedDeck === null ? null : {...previousPersistedDeck, _liveBinding:previousBinding})
  if (globalThis.indexedDB) {
    await accessDatabase(next, expected)
    return
  }
  if (!globalThis.localStorage || !globalThis.navigator?.locks?.request) {
    throw new Error('This browser cannot safely save across tabs. Export a copy of your deck.')
  }
  await navigator.locks.request(storageKey, async () => {
    checkBaseline(openWorkspace(fallbackRecord()), expected)
    localStorage.setItem(storageKey, JSON.stringify(next))
  })
}

export async function loadWorkspace() {
  return globalThis.indexedDB ? accessDatabase(null, null) : openWorkspace(fallbackRecord())
}

export async function loadDeck() {
  return (await loadWorkspace()).deck
}
