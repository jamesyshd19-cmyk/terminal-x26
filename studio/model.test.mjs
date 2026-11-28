import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeck, createSlide, createElement, cloneSlide, validateDeck, DeckStore, loadDeck, saveDeck, loadWorkspace } from './model.mjs'

test('starter and layouts round-trip as editable decks', () => {
  const deck = createDeck()
  assert.equal(deck.slides.length, 3)
  assert.ok(deck.slides.every(slide => slide.elements.some(e => e.type === 'text')))
  for (const layout of ['blank', 'title', 'split', 'quote']) deck.slides.push(createSlide(layout, 'moss'))
  for (const type of ['text', 'rect', 'ellipse', 'image']) deck.slides.at(-1).elements.push(createElement(type))
  const parsed = validateDeck(JSON.parse(JSON.stringify(deck)))
  assert.deepEqual(parsed, deck)
  const duplicate = cloneSlide(parsed.slides[0])
  assert.notEqual(duplicate.id, parsed.slides[0].id)
  const ids = new Set(parsed.slides[0].elements.map(el => el.id))
  assert.ok(duplicate.elements.every(el => !ids.has(el.id)))
  duplicate.elements[0].x = 2
  assert.notEqual(parsed.slides[0].elements[0].x, 2)
})

test('imports copy known fields only and reject unsafe or excessive inputs', () => {
  const deck = createDeck()
  deck.slides = [createSlide('blank')]
  const el = createElement('text')
  Object.assign(el, { text: 'A city', marks: [{ start: 2, end: 6, mark: 'bold' }], onclick: 'ignore' })
  deck.slides[0].elements = [el]
  const parsed = validateDeck(deck)
  assert.equal(parsed.slides[0].elements[0].onclick, undefined)
  assert.deepEqual(parsed.slides[0].elements[0].marks, [{ start: 2, end: 6, mark: 'bold' }])
  const reject = edit => {
    const candidate = structuredClone(deck)
    edit(candidate, candidate.slides[0].elements[0])
    assert.throws(() => validateDeck(candidate))
  }
  reject(d => { d.version = 2 })
  reject(d => { d.slides = [] })
  reject((d, e) => { e.x = Infinity })
  reject((d, e) => { e.w = 961 })
  reject((d, e) => { e.id = d.slides[0].id })
  reject((d, e) => { e.marks[0].end = 7 })
  reject((d, e) => { e.color = 'url(example)' })
  for (const src of ['https://example.org/a.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,broken!', 'data:image/png;base64,PHN2Zz4=', 'data:image/png;base64,' + 'A'.repeat(9_000_000)]) {
    reject((d, e) => { Object.assign(e, {type: 'image', src}) })
  }
})

test('edits commit atomically, undo and redo as units, and invalidate old branches', () => {
  const store = new DeckStore(createDeck())
  const original = store.deck.title
  assert.equal(store.canUndo, false)
  assert.equal(store.change(() => {}), false)
  assert.equal(store.canUndo, false)
  assert.throws(() => store.change(d => { d.title = 'partial'; d.slides = [] }))
  assert.equal(store.deck.title, original)
  store.change(d => { d.title = 'Walks'; d.slides.push(createSlide('blank')) })
  assert.equal(store.deck.slides.length, 4)
  assert.equal(store.undo(), true)
  assert.equal(store.deck.title, original)
  assert.equal(store.deck.slides.length, 3)
  assert.equal(store.redo(), true)
  assert.equal(store.deck.title, 'Walks')
  store.undo()
  store.change(d => { d.title = 'New branch' })
  assert.equal(store.canRedo, false)
  store.replace(createDeck())
  assert.equal(store.canUndo, false)
})

test('fallback storage loads the last valid save and surfaces failed writes', async () => {
  let current = null
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    setItem(key, val) { if (current) throw new Error('quota exceeded'); current = val },
    getItem() { return current }
  } })
  try {
    assert.equal(await loadDeck(), null)
    const original = createDeck()
    await saveDeck(original, null)
    assert.deepEqual(await loadDeck(), original)
    await assert.rejects(saveDeck(createDeck(), original), /quota/i)
    assert.deepEqual(await loadDeck(), original)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  }
})


test('concurrent fallback saves from one baseline preserve the winning edit', async () => {
  let record = null
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
    getItem: () => record,
    setItem: (key, value) => { record = value }
  }})
  try {
    const initial = createDeck()
    await saveDeck(initial, null)
    const first = {...initial, title: 'First writer'}
    const second = {...initial, title: 'Second writer'}
    const results = await Promise.allSettled([saveDeck(first, initial), saveDeck(second, initial)])
    const rejected = results.filter(result => result.status === 'rejected')
    assert.equal(rejected.length, 1)
    assert.equal(rejected[0].reason.name, 'DeckConflictError')
    const winner = results[0].status === 'fulfilled' ? first : second
    assert.deepEqual(await loadDeck(), winner)
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
    else delete globalThis.localStorage
  }
})

test('fallback without cross-tab locking leaves the saved deck intact', async () => {
  const original = createDeck()
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let raw = JSON.stringify(original)
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => raw,
    setItem: (key, value) => { raw = value }
  } })
  try {
    assert.deepEqual(await loadDeck(), original)
    await assert.rejects(saveDeck({...original, title: 'Unsaved'}, original), /export a copy/i)
    assert.deepEqual(await loadDeck(), original)
  } finally {
    if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator)
    else delete globalThis.navigator
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage)
    else delete globalThis.localStorage
  }
})

test('voice slide ownership survives browser storage and stays out of exported decks', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let record = null
  Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:{
    getItem: () => record, setItem: (_, value) => { record = value }
  }})
  try {
    const deck = createDeck()
    const slide = deck.slides[0]
    const binding = {deckId:deck.id, slideId:slide.id, elementIds:[['voice-title',slide.elements[0].id]]}
    await saveDeck(deck, null, binding)
    assert.deepEqual(await loadWorkspace(), {deck,binding})
    assert.equal(Object.hasOwn(await loadDeck(), '_liveBinding'), false)
    const applied = {...binding,appliedFrame:JSON.stringify(['test-session',1])}
    await saveDeck(deck, deck, applied, binding)
    assert.deepEqual(await loadWorkspace(), {deck,binding:applied})
    assert.equal(JSON.stringify(await loadDeck()).includes('test-session'), false)
    await assert.rejects(saveDeck(deck, deck, binding, binding), {name:'DeckConflictError'})
    await saveDeck(deck, deck, null, applied)
    await assert.rejects(saveDeck({...deck,title:'Stale writer'},deck,binding,binding), {name:'DeckConflictError'})
    assert.deepEqual(await loadWorkspace(), {deck,binding:null})
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  }
})
