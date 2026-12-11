'use strict'

// Quick polyfill. Tested on Firefox and Chrome.
const BROWSER = typeof browser === 'undefined' ? chrome : browser
const ADDON_NAME = BROWSER.runtime.getManifest().name
const ADDON_VERSION = BROWSER.runtime.getManifest().version
const DIAGNOSTIC_LOGGING = false
const CURRENT_SITE = window.location.hostname
let deezerActionInFlight = false
const deezerActionQueue = []
// Supported services.
const SITES = {
  'www.deezer.com': {
    name: 'Deezer',
    log_css: 'color: #fa8914; font-weight: bold',
    init: deezerInit
  },
  'open.spotify.com': {
    name: 'Spotify',
    log_css: 'color: #1db954; font-weight: bold',
    init: spotifyInit
  },
  'app.idagio.com': {
    name: 'IDAGIO',
    log_css: 'background: #fff; color: #000; font-weight: bold',
    init: idagioInit
  },
  'zvuk.com': {
    name: 'Zvuk',
    log_css: 'background: #fff; color: #000; font-weight: bold',
    init: zvukInit
  }
}

// Wrapper for console.log(), with pretty colors. :D
const LOG = DIAGNOSTIC_LOGGING
  ? console.log.bind(
    console,
    `%c[${ADDON_NAME} v${ADDON_VERSION}]%c %c[${SITES[CURRENT_SITE].name}]`,
    'background: #000; color: #1db954; font-weight: bold',
    'background: none',
    SITES[CURRENT_SITE].log_css
  )
  : () => {}

;(() => {
  LOG('Initialized.')

  // Deezer reconciles the tab state after its initial media scan. Sending an
  // unmute here could race an ad detected during that scan.
  if (CURRENT_SITE !== 'www.deezer.com') {
    sendToBg({
      action: 'unmute',
      dontLog: true
    })
  }

  // Call the specific init function for this site.
  SITES[CURRENT_SITE].init()
})()

// Send messages to `background.js`.
function sendToBg (message) {
  BROWSER.runtime.sendMessage(message, receiveFromBg)
}

// Keep Deezer state changes ordered. In particular, an initial unmute must
// finish before a subsequent ad mute is sent, or the browser may apply them
// out of order and leave the ad audible.
function sendDeezerAction (action) {
  deezerActionQueue.push(action)
  sendNextDeezerAction()
}

function sendNextDeezerAction () {
  if (deezerActionInFlight || deezerActionQueue.length === 0) return
  const action = deezerActionQueue.shift()
  deezerActionInFlight = true
  const finish = (response, error) => {
    if (error) {
      LOG('Could not send Deezer tab action:', error)
    } else if (response) {
      receiveFromBg(response)
    }
    deezerActionInFlight = false
    sendNextDeezerAction()
  }

  if (typeof browser !== 'undefined') {
    BROWSER.runtime.sendMessage({ action }).then(response => {
      finish(response)
    }).catch(error => {
      finish(undefined, error)
    })
  } else {
    BROWSER.runtime.sendMessage({ action }, response => {
      finish(response)
    })
  }
}

// Receive messages from `background.js`.
function receiveFromBg (response) {
  if (response.dontLog) {
    return
  }
  if (response.ok) {
    LOG('Done.')
  } else {
    LOG(`${response.text}. Details:`, response.details)
  }
}

async function deezerInit () {
  LOG('Starting resilient Deezer ad monitoring...')
  try {
    if (DIAGNOSTIC_LOGGING) watchDeezerTrackChanges()
    const detector = globalThis.SpotishushDeezerDetector
    if (!detector) throw new Error('Deezer detector failed to load.')
    detector.createDeezerAdDetector({
      document,
      MutationObserver: typeof MutationObserver === 'undefined' ? null : MutationObserver,
      log: (event, details) => LOG(`Deezer detector: ${event}`, details),
      onAdChange: (isAd, reason) => {
        LOG(isAd ? `Ad detected (${reason}), muting tab...` : `Ad ended (${reason}), restoring tab audio...`)
        sendDeezerAction(isAd ? 'mute' : 'unmute')
      }
    })
  } catch (error) {
    // A previous ad may have left the tab muted. If monitoring cannot start,
    // restore the normal tab state rather than leaving it muted indefinitely.
    LOG('Deezer detector failed to initialize; restoring tab audio.', error)
    sendDeezerAction('unmute')
  }
}

// Deezer exposes the currently playing track in the page title. Keep this
// diagnostic signal alongside ad events so logs show track/ad transitions.
function watchDeezerTrackChanges () {
  let currentTitle = document.title
  LOG(`Track monitor started: ${currentTitle}`)
  const titleElement = document.querySelector('title')
  if (!titleElement) return
  if (typeof MutationObserver === 'undefined') {
    LOG('Track monitor unavailable: MutationObserver is missing.')
    return
  }
  const observer = new MutationObserver(() => {
    const nextTitle = document.title
    if (nextTitle && nextTitle !== currentTitle) {
      currentTitle = nextTitle
      LOG(`Track/page title changed: ${currentTitle}`)
    }
  })
  observer.observe(titleElement, { childList: true, characterData: true, subtree: true })
}

async function spotifyInit () {
  LOG('Waiting for player controls to be ready...')
  const nowPlayingBar = await lazySelector(
    '[data-testid=now-playing-bar]'
  )
  spotifySetupAdsObserver(nowPlayingBar)
  LOG('Monitoring ads now!')
}

async function idagioInit () {
  LOG('Waiting for progress bar to be ready...')
  const progressBar = await lazySelector('input#input-handle')
  idagioSetupAdsObserver(progressBar)
  LOG('Monitoring ads now!')
}

async function zvukInit () {
  LOG('Waiting for player controls to be ready...')
  const addToFavoritesButton = await lazySelector(
    'button[class*=styles_btnAdd__]'
  )
  zvukSetupAdsObserver(addToFavoritesButton)
  LOG('Monitoring ads now!')
}

function lazySelector (selector) {
  return new Promise(resolve => {
    const id = setInterval(() => {
      const element = document.querySelector(selector)
      if (element !== null) {
        clearInterval(id)
        resolve(element)
      }
    }, 500)
  })
}

// Spotify's ad detection method:
// Observe attribute mutations on Spotify player controls.
function spotifySetupAdsObserver (nowPlayingBar) {
  const mo = new MutationObserver(() => {
    if (nowPlayingBar.getAttribute('data-testadtype') !== 'ad-type-none') {
      LOG('Ad detected in our song queue, muting tab...')
      sendToBg({ action: 'mute' })
    } else {
      LOG('Not an ad in our song queue, unmuting tab...')
      sendToBg({ action: 'unmute' })
    }
  })
  mo.observe(nowPlayingBar, {
    attributes: true
  })
  return mo
}

function idagioSetupAdsObserver (progressBar) {
  const mo = new MutationObserver(mutations => idagioHandleAd(mutations[0].target))
  mo.observe(progressBar, {
    childList: false,
    attributes: true,
    attributeFilter: ['disabled']
  })
  // IDAGIO ads persist through page reloads.
  // Our MutationObserver function is not triggered after the page loads.
  // Do a single manual check.
  idagioHandleAd(progressBar)
  return mo
}

function idagioHandleAd (progressBar) {
  if (progressBar.disabled) {
    LOG('Ad detected in our song queue, muting tab...')
    sendToBg({ action: 'mute' })
  } else {
    LOG('Not an ad in our song queue, unmuting tab...')
    sendToBg({ action: 'unmute' })
  }
}

// Zvuk's ad detection method:
// Observe attribute mutations on the plus button (a.k.a. "add to favorites") in player controls.
function zvukSetupAdsObserver (addToFavoritesButton) {
  const mo = new MutationObserver(() => {
    if (addToFavoritesButton.disabled) {
      LOG('Ad detected in our song queue, muting tab...')
      sendToBg({ action: 'mute' })
    } else {
      LOG('Not an ad in our song queue, unmuting tab...')
      sendToBg({ action: 'unmute' })
    }
  })
  mo.observe(addToFavoritesButton, {
    attributes: true
  })
  return mo
}
