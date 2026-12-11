import { audioCard, audioTitle, createAudioResolver } from '../lib/audio-targets'
import { backgroundSource, clickedMedia } from '../lib/clicked-media'
import { readAudioDuration } from '../lib/duration'
import { publicUrl } from '../lib/media'

export default defineUnlistedScript(async () => {
  if (!publicUrl(location.origin)) {
    return
  }
  if ((await browser.storage.local.get('floatingButtons')).floatingButtons === false) {
    return
  }
  const previous = document.getElementById('beast-media-overlay')
  if (previous) {
    if (previous.dataset.beastVersion === browser.runtime.getManifest().version) {
      return
    }
    if (previous.tagName !== 'DIV') {
      return
    }
    previous.remove()
  }
  const host = document.createElement('div')
  host.id = 'beast-media-overlay'
  host.dataset.beastVersion = browser.runtime.getManifest().version
  const root = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent =
    ':host{all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important}.actions{position:fixed;display:flex;align-items:center;gap:2px}.hide{padding:0;width:20px;height:20px;justify-content:center}button{pointer-events:auto;display:inline-flex;align-items:center;gap:3px;box-sizing:border-box;height:22px;padding:0 7px;border:1px solid #ffffff70;border-radius:999px;background:#182924ed;color:#fff;font:600 10px/1 system-ui,sans-serif;box-shadow:0 1px 3px #0004;cursor:pointer;white-space:nowrap}button:hover{background:#14543d}button:focus-visible{outline:2px solid white;outline-offset:1px}'
  root.append(style)
  document.documentElement.append(host)
  let hovered: Element | null = null
  const audio = createAudioResolver()
  let hidden = true
  let stateReceived = false
  let alive = true
  let pending = false
  const buttons = new Map<Element, HTMLButtonElement>()
  const cleanup = () => {
    alive = false
    host.remove()
    observer.disconnect()
    audio.cancel()
    document.removeEventListener('click', trackAudio, true)
    document.removeEventListener('pointerover', hover, true)
    document.removeEventListener('contextmenu', context, true)
    document.removeEventListener('scroll', schedule, true)
    window.removeEventListener('resize', schedule)
    try {
      browser.storage.onChanged.removeListener(globalChanged)
      browser.runtime.onMessage.removeListener(onMessage)
    } catch {
      /* Old contexts cannot call extension APIs. */
    }
  }
  // The API can throw synchronously before returning a promise after reload.
  const send = async (message: object) => {
    try {
      return await browser.runtime.sendMessage(message)
    } catch (error) {
      if (/context invalidated/i.test(String(error))) {
        cleanup()
      }
      throw error
    }
  }
  const render = () => {
    pending = false
    if (!(host.isConnected && browser.runtime.id)) {
      cleanup()
      return
    }
    if (!alive || hidden) {
      return
    }
    const elements: Element[] = [...players]
      .map((player) => (player.matches('audio') ? audioCard(player) : player))
      .filter((player): player is Element => !!player)
    if (hovered?.isConnected) {
      elements.push(hovered)
    }
    const shown = new Set<Element>()
    for (const element of elements) {
      if (shown.has(element)) {
        continue
      }
      const rect = element.getBoundingClientRect()
      if (
        rect.width < 60 ||
        rect.height < 25 ||
        rect.bottom <= 0 ||
        rect.top >= innerHeight ||
        rect.right <= 0 ||
        rect.left >= innerWidth
      ) {
        continue
      }
      if (getComputedStyle(element).visibility === 'hidden') {
        continue
      }
      shown.add(element)
      let button = buttons.get(element)
      if (!button) {
        button = document.createElement('button')
        button.type = 'button'
        const kind =
          audioCard(element) === element
            ? 'audio'
            : element.tagName.toLowerCase() === 'video'
              ? 'video'
              : 'image'
        button.textContent = '↓ Download'
        button.setAttribute('aria-label', `Download ${kind} with Beast`)
        button.title = 'Open Beast quality and download options'
        const clickedButton = button
        button.addEventListener('click', (event) => {
          if (!event.isTrusted) {
            return
          }
          event.preventDefault()
          event.stopPropagation()
          if (clickedButton.disabled) {
            return
          }
          clickedButton.disabled = true
          void (async () => {
            if (kind === 'audio') {
              clickedButton.textContent = 'Finding audio…'
            }
            const media =
              kind === 'audio'
                ? {
                    kind,
                    target: await audio.resolve(element),
                    page: location.href,
                    title: audioTitle(element),
                    duration: undefined as number | undefined
                  }
                : clickedMedia(element)
            if (kind === 'audio' && 'duration' in media) {
              media.duration = audio.duration(element) || (await readAudioDuration(media.target))
            }
            if (!alive || hidden || !element.isConnected) {
              return
            }
            await send({ type: 'open-media', kind, ...media })
            clickedButton.textContent = '↓ Download'
          })()
            .catch((error) => {
              if (button) {
                button.textContent = '↻ Retry'
                button.title =
                  error instanceof Error
                    ? error.message
                    : 'Could not open download options. Try again.'
              }
            })
            .finally(() => {
              if (button) {
                button.disabled = false
              }
            })
        })
        const group = document.createElement('div')
        group.className = 'actions'
        const hide = document.createElement('button')
        hide.className = 'hide'
        hide.type = 'button'
        hide.title = 'Hide download buttons on this tab'
        hide.setAttribute('aria-label', hide.title)
        const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        icon.setAttribute('viewBox', '0 0 24 24')
        icon.setAttribute('width', '13')
        icon.setAttribute('height', '13')
        icon.setAttribute('aria-hidden', 'true')
        const path = document.createElementNS(icon.namespaceURI, 'path')
        path.setAttribute(
          'd',
          'm3 3 18 18M10 5c5-1 9 3 12 7l-3 4M6 6c-2 1-4 4-5 6 3 5 8 8 13 7l3-1'
        )
        path.setAttribute('fill', 'none')
        path.setAttribute('stroke', 'currentColor')
        path.setAttribute('stroke-width', '2')
        icon.append(path)
        hide.append(icon)
        hide.onclick = (event) => {
          if (!event.isTrusted) {
            return
          }
          event.preventDefault()
          event.stopPropagation()
          applyHidden(true)
          void send({ type: 'overlay-hide-here' }).catch(() => {
            applyHidden(false)
            hide.title = 'Could not hide buttons. Try again.'
          })
        }
        group.append(hide, button)
        root.append(group)
        buttons.set(element, button)
      }
      const group = button.parentElement
      if (!group) {
        continue
      }
      group.style.top = `${Math.max(4, Math.min(innerHeight - group.offsetHeight - 4, rect.top + 6))}px`
      group.style.left = `${Math.max(4, Math.min(innerWidth - group.offsetWidth - 4, rect.right - group.offsetWidth - 4))}px`
    }
    for (const [element, button] of buttons) {
      if (!shown.has(element)) {
        button.parentElement?.remove()
        buttons.delete(element)
      }
    }
  }
  const schedule = () => {
    if (alive && !hidden && !pending) {
      pending = true
      requestAnimationFrame(render)
    }
  }
  const hover = (event: Event) => {
    const target =
      event
        .composedPath()
        .find((node) => node instanceof HTMLImageElement || node instanceof HTMLMediaElement) ||
      event.target
    if (!(host.isConnected && browser.runtime.id)) {
      cleanup()
      return
    }
    if (!alive || hidden || target === host) {
      return
    }
    const point = event as PointerEvent
    const card = target instanceof Element ? audioCard(target) : null
    const candidate =
      target instanceof HTMLImageElement
        ? target
        : document
            .elementsFromPoint(point.clientX, point.clientY)
            .find((el) => el instanceof HTMLImageElement)
    hovered =
      card ||
      (target instanceof HTMLVideoElement
        ? target
        : candidate instanceof HTMLImageElement
          ? candidate
          : null)
    if (!hovered && target instanceof Element) {
      let element: Element | null = target
      for (let depth = 0; element && depth < 3; depth++, element = element.parentElement) {
        if (backgroundSource(element)) {
          hovered = element
          break
        }
      }
    }
    schedule()
  }
  document.addEventListener('pointerover', hover, true)
  const trackAudio = (event: Event) => {
    if (
      alive &&
      !hidden &&
      event.isTrusted &&
      event.target instanceof Element &&
      event.target !== host
    ) {
      audio.trackClick(event.target)
    }
  }
  document.addEventListener('click', trackAudio, true)
  const context = (event: Event) => {
    if (
      event.isTrusted &&
      event.target instanceof Element &&
      event.target.matches('img,video,audio')
    ) {
      void send({ type: 'context-media', ...clickedMedia(event.target) }).catch(() => {})
    }
  }
  document.addEventListener('contextmenu', context, true)
  document.addEventListener('scroll', schedule, true)
  window.addEventListener('resize', schedule)
  const applyHidden = (value: boolean) => {
    hidden = value
    observer.disconnect()
    if (value) {
      audio.cancel()
      hovered = null
      for (const button of buttons.values()) {
        button.parentElement?.remove()
      }
      buttons.clear()
      players.clear()
    } else {
      players = new Set(document.querySelectorAll('video,audio'))
      observer.observe(document.documentElement, { childList: true, subtree: true })
      schedule()
    }
  }
  const onMessage = (message: { type?: string; hidden?: boolean }) => {
    if (message.type === 'tab-overlay-state') {
      stateReceived = true
      applyHidden(message.hidden === true)
    }
    if (message?.type === 'remove-overlay') {
      cleanup()
    }
  }
  browser.runtime.onMessage.addListener(onMessage)
  let players = new Set<Element>()
  const observer = new MutationObserver((records) => {
    let changed = false
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element) || node === host) {
          continue
        }
        for (const player of node.matches('video,audio')
          ? [node]
          : node.querySelectorAll('video,audio')) {
          players.add(player)
          changed = true
        }
      }
    }
    for (const player of players) {
      if (!player.isConnected) {
        players.delete(player)
        changed = true
      }
    }
    if (changed || (hovered && !hovered.isConnected)) {
      schedule()
    }
  })
  const globalChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && changes.floatingButtons?.newValue === false) {
      cleanup()
    }
  }
  browser.storage.onChanged.addListener(globalChanged)
  const state = await send({ type: 'overlay-init' })
  if (!stateReceived) {
    applyHidden(!!state?.hidden)
  }
})
