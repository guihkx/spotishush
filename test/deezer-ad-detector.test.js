'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { createDeezerAdDetector } = require('../src/deezer-ad-detector.js')

class FakeElement {
  constructor (tagName, attrs = {}) {
    this.tagName = tagName.toUpperCase()
    this.attrs = attrs
    this.children = []
    this.parentElement = null
  }

  append (child) {
    child.parentElement = this
    this.children.push(child)
    return child
  }

  getAttribute (name) {
    return this.attrs[name] ?? null
  }

  querySelectorAll (selector) {
    const result = []
    const visit = node => {
      for (const child of node.children) {
        if ((selector === 'audio, video' && ['AUDIO', 'VIDEO'].includes(child.tagName)) || (selector === 'video' && child.tagName === 'VIDEO')) result.push(child)
        visit(child)
      }
    }
    visit(this)
    return result
  }

  contains (node) {
    while (node) {
      if (node === this) return true
      node = node.parentElement
    }
    return false
  }
}

function makeDocument () {
  let page = new FakeElement('div')
  const document = new FakeElement('document')
  document.documentElement = new FakeElement('html')
  document.documentElement.append(page)
  document.querySelector = selector => selector === '#page_content' ? page : null
  document.querySelectorAll = selector => document.documentElement.querySelectorAll(selector)
  document.replacePage = replacement => {
    const previous = page
    document.documentElement.children = document.documentElement.children.filter(child => child !== page)
    page = document.documentElement.append(replacement)
    return previous
  }
  document.removePage = () => {
    const previous = page
    document.documentElement.children = document.documentElement.children.filter(child => child !== page)
    page = null
    return previous
  }
  document.listeners = {}
  document.addEventListener = (name, callback) => { document.listeners[name] = callback }
  document.removeEventListener = name => { delete document.listeners[name] }
  return { document, page }
}

function makeObserver () {
  const observers = []
  class MutationObserver {
    constructor (callback) { this.callback = callback; observers.push(this) }
    observe () {}
    disconnect () {}
  }
  return { MutationObserver, observers }
}

test('detects an audio ad nested below a dynamically inserted Deezer node', () => {
  const { document, page } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const changes = []
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })

  const wrapper = page.append(new FakeElement('div', { id: 'new-player-wrapper' }))
  wrapper.append(new FakeElement('audio', { 'data-testid': 'jinglePlayer' }))
  observers[0].callback([{ type: 'childList', target: wrapper }])

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'audio']])
})

test('reattaches detection when Deezer replaces the whole player container', () => {
  const { document } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const changes = []
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })
  const replacement = new FakeElement('div')
  replacement.append(new FakeElement('audio'))
  document.replacePage(replacement)
  observers[0].callback([{ type: 'childList', target: document.documentElement, addedNodes: [replacement] }])

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'audio']])
})

test('restores sound when Deezer removes the whole player without replacing it', () => {
  const { document, page } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const timers = []
  const changes = []
  createDeezerAdDetector({
    document,
    MutationObserver,
    onAdChange: (...args) => changes.push(args),
    setTimeout: fn => { timers.push(fn); return timers.length },
    clearTimeout: () => {}
  })
  const ad = page.append(new FakeElement('audio'))
  observers[0].callback([{ type: 'childList', target: page, addedNodes: [ad] }])
  document.removePage()
  observers[0].callback([{ type: 'childList', target: document.documentElement, removedNodes: [page] }])
  timers.at(-1)()

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'audio'], [false, 'ended']])
})

test('detects a video ad by its semantic title even when it is nested deeply', () => {
  const { document, page } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const changes = []
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })
  page.append(new FakeElement('div')).append(new FakeElement('div')).append(new FakeElement('video', { title: 'Advertisement' }))
  observers[0].callback([{ type: 'childList', target: page }])

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'video-ad-marker']])
})

test('waits through replacement gaps before restoring sound', () => {
  const { document, page } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const timers = []
  const changes = []
  createDeezerAdDetector({
    document,
    MutationObserver,
    onAdChange: (...args) => changes.push(args),
    setTimeout: fn => { timers.push(fn); return timers.length },
    clearTimeout: () => {}
  })
  page.append(new FakeElement('audio'))
  observers[0].callback([{ type: 'childList', target: page }])
  page.children = []
  observers[0].callback([{ type: 'childList', target: page }])
  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'audio']])
  timers.at(-1)()
  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'audio'], [false, 'ended']])
})

test('detects an ad already present at initialization and restores on stop', () => {
  const { document, page } = makeDocument()
  const { MutationObserver } = makeObserver()
  const changes = []
  page.append(new FakeElement('audio'))
  const stop = createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })
  stop()

  assert.deepEqual(changes, [[true, 'audio'], [false, 'detector-stopped']])
})

test('media events provide a fallback when a mutation is missed', () => {
  const { document, page } = makeDocument()
  const { MutationObserver } = makeObserver()
  const changes = []
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })
  const ad = page.append(new FakeElement('audio'))
  document.listeners.play({ type: 'play', target: ad })

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'audio']])
})

test('finds an explicitly labelled ad video outside the player container', () => {
  const { document } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const changes = []
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })
  const video = document.documentElement.append(new FakeElement('video', { title: 'Advertisement' }))
  observers[0].callback([{ type: 'childList', target: document.documentElement, addedNodes: [video] }])

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'video-ad-marker']])
})

test('restores sound when an outside video loses its ad label', () => {
  const { document } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const timers = []
  const changes = []
  createDeezerAdDetector({
    document,
    MutationObserver,
    onAdChange: (...args) => changes.push(args),
    setTimeout: fn => { timers.push(fn); return timers.length },
    clearTimeout: () => {}
  })
  const video = document.documentElement.append(new FakeElement('video', { title: 'Advertisement' }))
  observers[0].callback([{ type: 'childList', target: document.documentElement, addedNodes: [video] }])
  video.attrs.title = 'Clip'
  observers[0].callback([{ type: 'attributes', target: video }])
  timers.at(-1)()

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'video-ad-marker'], [false, 'ended']])
})

test('does not mute ordinary video or unrelated audio outside the player', () => {
  const { document, page } = makeDocument()
  const { MutationObserver } = makeObserver()
  const changes = []
  page.append(new FakeElement('video', { title: 'Album preview' }))
  document.documentElement.append(new FakeElement('audio'))
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })

  assert.deepEqual(changes, [[false, 'initial-clean']])
})

test('restores sound after an ad media element ends without being removed', () => {
  const { document, page } = makeDocument()
  const { MutationObserver } = makeObserver()
  const timers = []
  const changes = []
  const ad = page.append(new FakeElement('audio'))
  createDeezerAdDetector({
    document,
    MutationObserver,
    onAdChange: (...args) => changes.push(args),
    setTimeout: fn => { timers.push(fn); return timers.length },
    clearTimeout: () => {}
  })
  document.listeners.ended({ type: 'ended', target: ad })
  timers.at(-1)()

  assert.deepEqual(changes, [[true, 'audio'], [false, 'ended']])
})

test('does not emit duplicate mute transitions for repeated DOM mutations', () => {
  const { document, page } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const changes = []
  page.append(new FakeElement('audio'))
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })
  observers[0].callback([{ type: 'childList', target: page }])
  observers[0].callback([{ type: 'childList', target: page }])

  assert.deepEqual(changes, [[true, 'audio']])
})

test('keeps the tab muted across two consecutive ad media nodes', () => {
  const { document, page } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const timers = []
  const changes = []
  createDeezerAdDetector({
    document,
    MutationObserver,
    onAdChange: (...args) => changes.push(args),
    setTimeout: fn => { timers.push(fn); return timers.length },
    clearTimeout: () => {}
  })
  page.append(new FakeElement('audio'))
  observers[0].callback([{ type: 'childList', target: page }])
  page.children = []
  observers[0].callback([{ type: 'childList', target: page }])
  page.append(new FakeElement('audio'))
  observers[0].callback([{ type: 'childList', target: page }])
  timers[0]()

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'audio']])
})

test('uses polling as a backup when MutationObserver is unavailable', () => {
  const { document, page } = makeDocument()
  let poll
  const changes = []
  createDeezerAdDetector({
    document,
    MutationObserver: null,
    onAdChange: (...args) => changes.push(args),
    setInterval: callback => { poll = callback; return 1 },
    clearInterval: () => {}
  })
  page.append(new FakeElement('audio'))
  poll()

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'audio']])
})
