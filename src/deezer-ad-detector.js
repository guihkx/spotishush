'use strict'

;(function attachDeezerDetector (scope) {
  const AD_TEXT = /(?:^|[^\p{L}\p{M}\p{N}_])(?:advertisement|advertising|werbung|anzeige|publicité|annonce|annuncio|anuncio|reklam|advertencia)(?=$|[^\p{L}\p{M}\p{N}_])/iu

  function isVideoAd (element) {
    if (!element || element.tagName !== 'VIDEO') return false
    const label = `${element.getAttribute('title') || ''} ${element.getAttribute('aria-label') || ''}`
    return AD_TEXT.test(label)
  }

  function isIgnoredMedia (element, ignoredMedia) {
    if (element.ended || element.error) ignoredMedia.add(element)
    return ignoredMedia.has(element)
  }

  function getSignal (document, ignoredMedia = new WeakSet(), trackedMedia = new WeakSet()) {
    const root = document.querySelector('#page_content')

    // Deezer streams songs through WebAudio. Its temporary HTML media nodes
    // are used for ad playback, so search the complete player subtree rather
    // than relying on one volatile wrapper selector.
    if (root) {
      for (const element of root.querySelectorAll('audio, video')) {
        if (isIgnoredMedia(element, ignoredMedia)) continue
        if (element.tagName === 'AUDIO') {
          trackedMedia.add(element)
          return 'audio'
        }
        if (isVideoAd(element)) {
          trackedMedia.add(element)
          return 'video-ad-marker'
        }
      }
    }

    // Some Deezer ad video slots live outside #page_content. Only accept a
    // video with an explicit ad label; ordinary video/media elsewhere is ignored.
    for (const element of document.querySelectorAll('video')) {
      if (!isIgnoredMedia(element, ignoredMedia) && isVideoAd(element)) {
        trackedMedia.add(element)
        return 'video-ad-marker'
      }
    }
    return null
  }

  function createDeezerAdDetector ({
    document,
    MutationObserver,
    onAdChange,
    log = () => {},
    setTimeout = scope.setTimeout.bind(scope),
    clearTimeout = scope.clearTimeout.bind(scope),
    setInterval = scope.setInterval.bind(scope),
    clearInterval = scope.clearInterval.bind(scope),
    restoreDelay = 900,
    pollInterval = 1000
  }) {
    let active = false
    let restoreTimer
    let restoreGeneration = 0
    let observer
    let pollTimer
    let stopped = false
    const ignoredMedia = new WeakSet()
    const trackedMedia = new WeakSet()

    function update (signal) {
      if (stopped) return
      if (signal) {
        restoreGeneration++
        if (restoreTimer !== undefined) clearTimeout(restoreTimer)
        restoreTimer = undefined
        if (!active) {
          active = true
          log('ad-start', signal)
          onAdChange(true, signal)
        }
        return
      }
      if (!active || restoreTimer !== undefined) return
      const generation = ++restoreGeneration
      log('ad-signal-missing', 'grace-period')
      restoreTimer = setTimeout(() => {
        restoreTimer = undefined
        if (stopped || generation !== restoreGeneration) return
        const currentSignal = getSignal(document, ignoredMedia, trackedMedia)
        if (currentSignal) {
          update(currentSignal)
          return
        }
        active = false
        log('ad-end', 'media-removed')
        onAdChange(false, 'ended')
      }, restoreDelay)
    }

    function scan () {
      update(getSignal(document, ignoredMedia, trackedMedia))
    }

    function containsTrackedMedia (node) {
      if (trackedMedia.has(node)) return true
      return typeof node.querySelectorAll === 'function' &&
        Array.from(node.querySelectorAll('audio, video')).some(media => trackedMedia.has(media))
    }

    function isRelevant (mutation) {
      const root = document.querySelector('#page_content')
      if (root && (mutation.target === root || root.contains(mutation.target))) return true
      const documentContainer = mutation.target === document.documentElement || mutation.target === document.body
      if (isVideoAd(mutation.target) || (!documentContainer && containsTrackedMedia(mutation.target))) return true
      const changedNodes = [...(mutation.addedNodes || []), ...(mutation.removedNodes || [])]
      return changedNodes.some(node => {
        return node === root ||
          (typeof node.contains === 'function' && root && node.contains(root)) ||
          containsTrackedMedia(node) ||
          isVideoAd(node) ||
          (typeof node.querySelectorAll === 'function' && Array.from(node.querySelectorAll('video')).some(isVideoAd))
      })
    }

    function onMediaEvent (event) {
      const root = document.querySelector('#page_content')
      if (!['ended', 'emptied', 'error'].includes(event.type)) ignoredMedia.delete(event.target)
      if (!((root && root.contains(event.target)) || isVideoAd(event.target) || trackedMedia.has(event.target))) return
      if (['ended', 'emptied', 'error'].includes(event.type)) ignoredMedia.add(event.target)
      else ignoredMedia.delete(event.target)
      scan()
    }

    if (MutationObserver && document.documentElement) {
      observer = new MutationObserver(mutations => {
        if (mutations.some(isRelevant)) scan()
      })
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['title', 'aria-label', 'data-testid']
      })
    } else {
      // MutationObserver should exist in supported browsers, but polling keeps
      // detection alive if an extension conflict or unusual runtime disables it.
      pollTimer = setInterval(scan, pollInterval)
      log('observer-unavailable', 'polling-fallback')
    }

    for (const eventName of ['play', 'loadstart', 'loadedmetadata', 'ended', 'emptied', 'error']) {
      document.addEventListener(eventName, onMediaEvent, true)
    }
    log('monitoring', observer ? 'mutation-observer+media-events' : 'polling-fallback')
    const initialSignal = getSignal(document, ignoredMedia, trackedMedia)
    if (initialSignal) update(initialSignal)
    else {
      log('initial-clean', 'no-ad-media')
      onAdChange(false, 'initial-clean')
    }

    return function stop () {
      stopped = true
      if (observer) observer.disconnect()
      if (restoreTimer !== undefined) clearTimeout(restoreTimer)
      if (pollTimer !== undefined) clearInterval(pollTimer)
      for (const eventName of ['play', 'loadstart', 'loadedmetadata', 'ended', 'emptied', 'error']) {
        document.removeEventListener(eventName, onMediaEvent, true)
      }
      if (active) onAdChange(false, 'detector-stopped')
    }
  }

  const api = { createDeezerAdDetector, getSignal }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (scope) scope.SpotishushDeezerDetector = api
})(typeof globalThis === 'undefined' ? this : globalThis)
