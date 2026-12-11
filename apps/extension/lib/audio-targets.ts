import { publicUrl } from './media'

const audioFile = /\.(?:mp3|m4a|aac|wav|flac|ogg|oga|opus|aiff?)(?:[?#]|$)/i
const cards =
  '[data-aural-card], [class*="audioRow--"], [data-controller~="audio-player"], .audio-player, .wp-block-audio, .mejs-audio, .plyr--audio, [data-audio-src], [data-audio-url], [data-mp3], [data-ogg]'
const sourceAttributes = [
  'data-audio-src',
  'data-audio-url',
  'data-preview-url',
  'data-audio-player-preview-url-value',
  'data-mp3',
  'data-ogg'
]

function absolute(value: string | null | undefined) {
  if (!value) {
    return ''
  }
  try {
    const url = new URL(value, document.baseURI).href
    return publicUrl(url) ? url : ''
  } catch {
    return ''
  }
}

export function audioSource(card: Element): string {
  const audio = card.matches('audio')
    ? (card as HTMLAudioElement)
    : card.querySelector<HTMLAudioElement>('audio')
  const native =
    audio &&
    absolute(
      audio.currentSrc ||
        audio.getAttribute('src') ||
        audio.querySelector('source')?.getAttribute('src')
    )
  if (native) {
    return native
  }
  for (const name of sourceAttributes) {
    const value = absolute(
      card.getAttribute(name) || card.querySelector(`[${name}]`)?.getAttribute(name)
    )
    if (value && audioFile.test(value)) {
      return value
    }
  }
  const links = card.matches('a[href]') ? [card] : [...card.querySelectorAll('a[href]')]
  return links.map((a) => absolute(a.getAttribute('href'))).find((url) => audioFile.test(url)) || ''
}

/** Resolve only the hovered row, never a whole playlist or unrelated page image. */
export function audioCard(element: Element): Element | null {
  if (element.closest('video')) {
    return null
  }
  const known = element.closest(cards)
  if (known && known.querySelectorAll(cards).length < 2) {
    return known
  }
  const link = element.closest('a[href]')
  if (link && audioFile.test(link.getAttribute('href') || '')) {
    return link
  }
  if (element.matches('audio')) {
    const rect = element.getBoundingClientRect()
    if (rect.width >= 60 && rect.height >= 25) {
      return element
    }
  }
  let parent: Element | null = element
  for (let depth = 0; parent && depth < 5; depth++, parent = parent.parentElement) {
    if (parent.matches('body,html,main')) {
      break
    }
    if (
      parent.querySelectorAll(':scope > audio').length === 1 &&
      parent.getBoundingClientRect().height >= 25
    ) {
      return parent
    }
  }
  return null
}

function identity(card: Element) {
  return (
    card.querySelector('a[data-cy="item-detail-link"],a[class*="title--"]')?.getAttribute('href') ||
    card.getAttribute('data-audio-player-item-id-value') ||
    audioSource(card)
  )
}

export function audioTitle(card: Element) {
  return (
    card.getAttribute('data-title') ||
    card.querySelector('a[data-cy="item-detail-link"],a[class*="title--"],h2,h3,[itemprop="name"]')
      ?.textContent ||
    card.getAttribute('aria-label') ||
    card.closest('article')?.querySelector('h2,h3')?.textContent ||
    'Audio'
  )
    .trim()
    .slice(0, 250)
}

export function createAudioResolver() {
  const cache = new WeakMap<Element, { id: string; url: string; duration?: number }>()
  let cancel: (() => void) | undefined
  const cached = (card: Element) => {
    const entry = cache.get(card)
    const source = audioSource(card) || (entry?.id === identity(card) ? entry.url : '')
    if (source) {
      return source
    }
    // A page may already be playing when the extension is reloaded.
    if (card.querySelector('button[aria-label="Pause" i],button [aria-label="Pause" i]')) {
      const playing = [...document.querySelectorAll('audio')].filter(
        (el) => !(el.paused || el.ended)
      )
      if (playing.length === 1) {
        return absolute(playing[0].currentSrc || playing[0].src)
      }
    }
    return ''
  }
  // Shared hidden players are associated only with the row whose Play was clicked.
  // No timer or network work runs while the page is idle or overlays are off.
  const observe = (card: Element): Promise<string> => {
    cancel?.()
    const id = identity(card)
    return new Promise((resolve) => {
      let finished = false
      const done = (url = '', duration?: number) => {
        if (finished) {
          return
        }
        finished = true
        clearTimeout(timer)
        document.removeEventListener('playing', playing, true)
        if (cancel === stop) {
          cancel = undefined
        }
        if (url && card.isConnected && identity(card) === id) {
          cache.set(card, { id, url, duration })
        }
        resolve(url)
      }
      const stop = () => done()
      const playing = (event: Event) => {
        const audio = event.target
        if (!(audio instanceof HTMLAudioElement)) {
          return
        }
        const url = absolute(audio.currentSrc || audio.src)
        if (url && card.isConnected && identity(card) === id) {
          done(url, audio.duration)
        }
      }
      const timer = setTimeout(stop, 10_000)
      cancel = stop
      document.addEventListener('playing', playing, true)
    })
  }
  const playButton = (card: Element) =>
    card.querySelector<HTMLElement>(
      'button[data-selection-play],button[aria-label="play" i],button[aria-label^="Play " i],button[class*="playOverlay--"],button[data-action*="handleTogglePlay"]'
    )
  return {
    cached,
    duration(card: Element) {
      const entry = cache.get(card)
      const native = card.matches('audio')
        ? (card as HTMLAudioElement)
        : card.querySelector<HTMLAudioElement>('audio')
      const value = native?.duration || (entry?.id === identity(card) ? entry.duration : undefined)
      return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
    },
    cancel: () => cancel?.(),
    trackClick(target: Element) {
      const card = audioCard(target)
      const button = card && playButton(card)
      if (
        card &&
        button &&
        (button === target ||
          button.contains(target) ||
          target.closest('[role="button"]')?.contains(button))
      ) {
        cancel?.()
        if (cached(card)) {
          return
        }
        void observe(card)
      }
    },
    async resolve(card: Element) {
      const source = cached(card)
      if (source) {
        return source
      }
      const button = playButton(card)
      if (!button) {
        throw new Error('Play this audio preview, then click Download again.')
      }
      const waiting = observe(card)
      // This is called only by an explicit Download click, not hover or page load.
      button.click()
      const url = await waiting
      if (!url) {
        throw new Error('Audio preview is not available yet. Play this track, then retry Download.')
      }
      return url
    }
  }
}
