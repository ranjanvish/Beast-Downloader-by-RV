import type { VideoInfo } from '../../shared/types'
import { probeMedia } from './beast-media-probe'

const cache = new Map<
  string,
  { expires: number; value: Promise<{ available: boolean; bytes?: number }> }
>()
let running = 0
const waiting: (() => void)[] = []

/** Bound concurrency across all open rows, and never cache a failed probe indefinitely. */
export function cachedMediaSize(url: string) {
  const existing = cache.get(url)
  if (existing && existing.expires > Date.now()) {
    return existing.value
  }
  const value = (async () => {
    if (running >= 4) {
      await new Promise<void>((resolve) => waiting.push(resolve))
    } else {
      running++
    }
    try {
      return await probeMedia(url)
    } catch {
      return { available: false, bytes: undefined }
    } finally {
      const next = waiting.shift()
      if (next) {
        next()
      } else {
        running--
      }
    }
  })()
  if (cache.size >= 256) {
    cache.delete(cache.keys().next().value || '')
  }
  const record = { expires: Date.now() + 300_000, value }
  cache.set(url, record)
  void value.then((result) => {
    if (!result.bytes) {
      record.expires = Date.now() + 10_000
    }
  })
  return value
}

export async function formatSizes(info: VideoInfo, ids: string[]) {
  const selected = new Set(ids.slice(0, 8))
  const values = await Promise.all(
    info.formats
      .filter((f) => selected.has(f.format_id))
      .map(async (f) => {
        if (Number.isFinite(f.filesize) && (f.filesize || 0) > 0) {
          return [f.format_id, f.filesize] as const
        }
        // A manifest's byte length is not the size of the media it describes.
        if (
          !f.url ||
          /m3u8|dash|mhtml/i.test(f.protocol || '') ||
          /\.(m3u8|mpd)(?:[?#]|$)/i.test(f.url)
        ) {
          return [f.format_id, undefined] as const
        }
        return [f.format_id, (await cachedMediaSize(f.url)).bytes] as const
      })
  )
  return Object.fromEntries(values)
}
