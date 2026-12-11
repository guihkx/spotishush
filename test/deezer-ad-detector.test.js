'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const { createDeezerAdDetector } = require('../src/deezer-ad-detector.js')
const detectorScript = fs.readFileSync(require.resolve('../src/deezer-ad-detector.js'), 'utf8')
const mainScript = fs.readFileSync(require.resolve('../src/spotishush.js'), 'utf8')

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

test('detects a French video ad label with an accented final letter', () => {
  for (const title of ['Publicité', 'Publicité vidéo']) {
    const { document, page } = makeDocument()
    const { MutationObserver } = makeObserver()
    const changes = []
    page.append(new FakeElement('video', { title }))
    createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })

    assert.deepEqual(changes, [[true, 'video-ad-marker']])
  }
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

test('ignores an audio node that ended before monitoring started', () => {
  const { document, page } = makeDocument()
  const { MutationObserver } = makeObserver()
  const changes = []
  const endedAd = page.append(new FakeElement('audio'))
  endedAd.ended = true
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })

  assert.deepEqual(changes, [[false, 'initial-clean']])
})

test('ignores an audio node that errored before monitoring started', () => {
  const { document, page } = makeDocument()
  const { MutationObserver } = makeObserver()
  const changes = []
  const failedAd = page.append(new FakeElement('audio'))
  failedAd.error = { code: 4 }
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })

  assert.deepEqual(changes, [[false, 'initial-clean']])
})

test('starts the detector when Firefox content global is separate from window', () => {
  const { document } = makeDocument()
  const window = { location: { hostname: 'www.deezer.com' } }
  const messages = []
  const context = vm.createContext({
    window,
    document,
    MutationObserver: makeObserver().MutationObserver,
    chrome: {
      runtime: {
        getManifest: () => ({ name: 'SpotiShush', version: '2026.12.11' }),
        sendMessage: message => messages.push(message)
      }
    },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  })
  vm.runInContext(detectorScript, context)

  assert.ok(context.SpotishushDeezerDetector)
  assert.equal(window.SpotishushDeezerDetector, undefined)

  vm.runInContext(mainScript, context)

  assert.deepEqual(messages.map(message => message.action), ['unmute'])
})

test('restores tab audio if the Deezer detector is missing or fails during initialization', () => {
  const failingDetectors = [
    undefined,
    { createDeezerAdDetector: () => { throw new Error('simulated initialization failure') } }
  ]

  for (const detector of failingDetectors) {
    const { document } = makeDocument()
    const messages = []
    const context = vm.createContext({
      window: { location: { hostname: 'www.deezer.com' } },
      document,
      chrome: {
        runtime: {
          getManifest: () => ({ name: 'SpotiShush', version: '2026.12.11' }),
          sendMessage: (message, responseHandler) => {
            messages.push(message)
            responseHandler({ ok: true, dontLog: true })
          }
        }
      }
    })
    if (detector) context.SpotishushDeezerDetector = detector

    vm.runInContext(mainScript, context)

    assert.deepEqual(messages.map(message => message.action), ['unmute'])
  }
})

test('serializes Deezer tab actions when an ad starts before the initial unmute completes', () => {
  const { document } = makeDocument()
  const sent = []
  let onAdChange
  const context = vm.createContext({
    window: { location: { hostname: 'www.deezer.com' } },
    document,
    MutationObserver: makeObserver().MutationObserver,
    chrome: {
      runtime: {
        getManifest: () => ({ name: 'SpotiShush', version: '2026.12.11' }),
        sendMessage: (message, callback) => sent.push({ message, callback })
      }
    },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  })
  context.SpotishushDeezerDetector = {
    createDeezerAdDetector: options => {
      onAdChange = options.onAdChange
      onAdChange(false, 'initial-clean')
      onAdChange(true, 'audio')
      onAdChange(false, 'ended')
    }
  }

  vm.runInContext(mainScript, context)
  assert.deepEqual(sent.map(item => item.message.action), ['unmute'])
  sent[0].callback({ ok: true, dontLog: true })
  assert.deepEqual(sent.map(item => item.message.action), ['unmute', 'mute'])
  sent[1].callback({ ok: true, dontLog: true })
  assert.deepEqual(sent.map(item => item.message.action), ['unmute', 'mute', 'unmute'])
  assert.equal(typeof onAdChange, 'function')
})

test('uses Promise-based messaging and advances the Deezer queue in Firefox', async () => {
  const { document } = makeDocument()
  const sent = []
  const resolvers = []
  const context = vm.createContext({
    browser: {
      runtime: {
        getManifest: () => ({ name: 'SpotiShush', version: '2026.12.11' }),
        sendMessage: function (message) {
          sent.push(message)
          return new Promise(resolve => resolvers.push(resolve))
        }
      }
    },
    window: { location: { hostname: 'www.deezer.com' } },
    document,
    MutationObserver: makeObserver().MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  })
  context.SpotishushDeezerDetector = {
    createDeezerAdDetector: options => {
      options.onAdChange(false, 'initial-clean')
      options.onAdChange(true, 'audio')
      options.onAdChange(false, 'ended')
    }
  }

  vm.runInContext(mainScript, context)
  assert.deepEqual(sent.map(message => message.action), ['unmute'])
  resolvers[0]({ ok: true, dontLog: true })
  await Promise.resolve()
  assert.deepEqual(sent.map(message => message.action), ['unmute', 'mute'])
  resolvers[1]({ ok: true, dontLog: true })
  await Promise.resolve()
  assert.deepEqual(sent.map(message => message.action), ['unmute', 'mute', 'unmute'])
  resolvers[2]({ ok: true, dontLog: true })
  await Promise.resolve()
})

test('continues the Firefox Deezer queue after a messaging rejection', async () => {
  const { document } = makeDocument()
  const sent = []
  let rejectFirst
  const context = vm.createContext({
    browser: {
      runtime: {
        getManifest: () => ({ name: 'SpotiShush', version: '2026.12.11' }),
        sendMessage: message => {
          sent.push(message)
          if (sent.length === 1) return new Promise((resolve, reject) => { rejectFirst = reject })
          return Promise.resolve({ ok: true, dontLog: true })
        }
      }
    },
    window: { location: { hostname: 'www.deezer.com' } },
    document,
    MutationObserver: makeObserver().MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  })
  context.SpotishushDeezerDetector = {
    createDeezerAdDetector: options => {
      options.onAdChange(false, 'initial-clean')
      options.onAdChange(true, 'audio')
      options.onAdChange(false, 'ended')
    }
  }

  vm.runInContext(mainScript, context)
  rejectFirst(new Error('simulated runtime rejection'))
  for (let i = 0; i < 5; i++) await Promise.resolve()
  assert.deepEqual(sent.map(message => message.action), ['unmute', 'mute', 'unmute'])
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

test('detects an outside ad video reused after an earlier playback ended', () => {
  const { document } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const changes = []
  const video = document.documentElement.append(new FakeElement('video'))
  video.ended = true
  createDeezerAdDetector({ document, MutationObserver, onAdChange: (...args) => changes.push(args) })

  video.ended = false
  document.listeners.loadstart({ type: 'loadstart', target: video })
  video.attrs.title = 'Advertisement'
  observers[0].callback([{ type: 'attributes', target: video }])

  assert.deepEqual(changes, [[false, 'initial-clean'], [true, 'video-ad-marker']])
})

test('does not scan the player for unrelated document-root mutations', () => {
  const { document, page } = makeDocument()
  const { MutationObserver, observers } = makeObserver()
  const ad = page.append(new FakeElement('audio'))
  createDeezerAdDetector({ document, MutationObserver, onAdChange: () => {} })
  let scans = 0
  const querySelectorAll = page.querySelectorAll.bind(page)
  page.querySelectorAll = selector => {
    scans++
    return querySelectorAll(selector)
  }

  observers[0].callback([{
    type: 'childList',
    target: document.documentElement,
    addedNodes: [document.documentElement.append(new FakeElement('div'))],
    removedNodes: []
  }])

  assert.equal(scans, 0)
  assert.ok(ad)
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

test('integrates Deezer polling fallback when MutationObserver is unavailable', () => {
  const { document, page } = makeDocument()
  const messages = []
  let poll
  const context = vm.createContext({
    window: { location: { hostname: 'www.deezer.com' } },
    document,
    chrome: {
      runtime: {
        getManifest: () => ({ name: 'SpotiShush', version: '2026.12.11' }),
        sendMessage: (message, responseHandler) => {
          messages.push(message)
          responseHandler({ ok: true, dontLog: true })
        }
      }
    },
    setTimeout,
    clearTimeout,
    setInterval: callback => { poll = callback; return 1 },
    clearInterval
  })
  vm.runInContext(detectorScript, context)
  vm.runInContext(mainScript, context)

  assert.equal(typeof poll, 'function')
  page.append(new FakeElement('audio'))
  poll()
  assert.deepEqual(messages.map(message => message.action), ['unmute', 'mute'])
})

test('diagnostic track logging does not block the Deezer polling fallback', () => {
  const { document, page } = makeDocument()
  const titleElement = new FakeElement('title')
  document.title = 'Current track'
  document.querySelector = selector => selector === 'title'
    ? titleElement
    : selector === '#page_content' ? page : null
  const messages = []
  let poll
  const diagnosticScript = mainScript.replace(
    'const DIAGNOSTIC_LOGGING = false',
    'const DIAGNOSTIC_LOGGING = true'
  )
  const context = vm.createContext({
    window: { location: { hostname: 'www.deezer.com' } },
    document,
    console: { log: () => {} },
    chrome: {
      runtime: {
        getManifest: () => ({ name: 'SpotiShush', version: '2026.12.11' }),
        sendMessage: (message, responseHandler) => {
          messages.push(message)
          responseHandler({ ok: true, dontLog: true })
        }
      }
    },
    setTimeout,
    clearTimeout,
    setInterval: callback => { poll = callback; return 1 },
    clearInterval
  })
  vm.runInContext(detectorScript, context)
  vm.runInContext(diagnosticScript, context)

  assert.equal(typeof poll, 'function')
  page.append(new FakeElement('audio'))
  poll()
  assert.deepEqual(messages.map(message => message.action), ['unmute', 'mute'])
})
