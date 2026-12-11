import { ipcServices } from '../../../lib/ipc'

type Preview = Awaited<ReturnType<typeof ipcServices.batch.preview>>
const prepared = new Map<string, { expires: number; value: Promise<Preview> }>()
const waiting = new Map<string, () => Promise<void>>()
let working = false
let foreground = false
let controller: AbortController | undefined
export function previewForeground(active: boolean) {
  foreground = active
  if (active) {
    waiting.clear()
    controller?.abort()
  }
}
export function preparePreview(id: string, source: boolean, refresh = false) {
  const key = `${id}:${source}`
  const old = prepared.get(key)
  if (!refresh && old && old.expires > Date.now()) {
    return old.value
  }
  const value = ipcServices.batch.preview(id, refresh, source)
  while (prepared.size >= 2) {
    prepared.delete(prepared.keys().next().value || '')
  }
  prepared.set(key, { value, expires: Date.now() + 90_000 })
  void value.catch(() => {
    if (prepared.get(key)?.value === value) {
      prepared.delete(key)
    }
  })
  return value
}
async function drain() {
  if (working || foreground || document.hidden) {
    return
  }
  const first = waiting.entries().next().value
  if (!first) {
    return
  }
  waiting.delete(first[0])
  working = true
  try {
    await first[1]()
  } catch {
    /* Clicking can retry failed speculative preparation. */
  } finally {
    working = false
    void drain()
  }
}
export function warmPreview(id: string, source: boolean, priority = false) {
  if (foreground || document.hidden) {
    return
  }
  const key = `${id}:${source}`
  if ((prepared.get(key)?.expires || 0) > Date.now()) {
    return
  }
  if (!priority && waiting.size >= 1) {
    return
  }
  if (priority) {
    waiting.clear()
  }
  waiting.set(key, async () => {
    const media = await preparePreview(id, source)
    if (foreground || document.hidden || media.kind === 'image') {
      return
    }
    controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    for (const src of [media.src, media.audioSrc]) {
      if (!src || foreground || document.hidden) {
        break
      }
      const url = new URL(src)
      url.searchParams.set('warm', '1')
      const response = await fetch(url, { signal })
      await response.body?.cancel()
    }
  })
  void drain()
}
export function cancelWarmPreview(id: string, source: boolean) {
  waiting.delete(`${id}:${source}`)
}
