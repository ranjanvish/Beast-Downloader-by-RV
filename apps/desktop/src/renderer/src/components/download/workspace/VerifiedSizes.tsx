import i18n from 'i18next'
import { useEffect, useRef, useState } from 'react'
import { ipcServices } from '../../../lib/ipc'
import { bytesLabel } from './mediaSize'

interface Media {
  url: string
  title?: string
  width?: number
  height?: number
  variants?: { url: string; width?: number; height?: number }[]
}
const publicUrl = (url: string) => /^https?:\/\//i.test(url)

interface Size {
  url: string
  width: number
  height: number
  bytes?: number
  checked?: boolean
}
function dimensions(url: string): Promise<Size | null> {
  return new Promise((resolve) => {
    const img = new Image()
    const done = (value: Size | null) => {
      clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve(value)
    }
    const timer = setTimeout(() => done(null), 5500)
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    img.onload = () =>
      done(
        img.naturalWidth && img.naturalHeight
          ? { url, width: img.naturalWidth, height: img.naturalHeight }
          : null
      )
    img.onerror = () => done(null)
    img.src = url
  })
}

async function measure(url: string): Promise<Size | null> {
  const size = await dimensions(url)
  if (!size) {
    return null
  }
  const timing = performance.getEntriesByName(url).at(-1) as PerformanceResourceTiming | undefined
  if (timing?.decodedBodySize) {
    return { ...size, bytes: timing.decodedBodySize }
  }
  // The main-process metadata service checks bytes; renderer HEAD requests violate CSP.
  return size
}
const byteCache = new Map<string, Promise<number | undefined>>()
function sourceBytes(url: string) {
  let pending = byteCache.get(url)
  if (!pending) {
    pending = ipcServices.images
      .metadata(url)
      .then((result) => result.bytes)
      .catch(() => undefined)
    byteCache.set(url, pending)
    void pending.then((bytes) => {
      if (!bytes && byteCache.get(url) === pending) {
        byteCache.delete(url)
      }
    })
    if (byteCache.size > 64) {
      byteCache.delete(byteCache.keys().next().value || '')
    }
  }
  return pending
}
function describe(size: Size) {
  return (
    size.width +
    ' × ' +
    size.height +
    ' px · ' +
    (size.bytes
      ? `${bytesLabel(size.bytes)} source`
      : size.checked
        ? i18n.t('mediaSizes.unknownSource')
        : i18n.t('mediaSizes.checking'))
  )
}
export function VerifiedSizes({
  media,
  selected,
  choose
}: {
  media: Media
  selected?: string
  choose: (url: string) => void
}) {
  const root = useRef<HTMLFieldSetElement>(null)
  const [visible, setVisible] = useState(false)
  const [sizes, setSizes] = useState<Size[]>([])
  const [busy, setBusy] = useState(true)
  const preferredUrl = useRef(selected)
  preferredUrl.current = selected
  const urls = JSON.stringify([
    ...new Set([media.url, ...(media.variants || []).map((v) => v.url)].filter(publicUrl))
  ])
  const advertised = JSON.stringify(
    [media, ...(media.variants || [])]
      .filter(
        (v) =>
          publicUrl(v.url) &&
          Number.isFinite(v.width) &&
          Number.isFinite(v.height) &&
          (v.width || 0) > 0 &&
          (v.height || 0) > 0
      )
      .map((v) => ({ url: v.url, width: v.width, height: v.height }))
  )
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    })
    if (root.current) {
      observer.observe(root.current)
    }
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible) {
      return
    }
    let cancelled = false
    const candidates: string[] = JSON.parse(urls)
    const preferred = preferredUrl.current
    const found = new Map<string, Size>()
    for (const size of JSON.parse(advertised) as Size[]) {
      found.set(`${size.width}x${size.height}`, size)
    }
    setSizes([...found.values()].sort((a, b) => b.width * b.height - a.width * a.height))
    setBusy(true)
    void (async () => {
      for (let i = 0; i < candidates.length && !cancelled; i += 5) {
        const batch = await Promise.all(
          candidates.slice(i, i + 5).map((url) => {
            const known = [...found.values()].find((s) => s.url === url)
            return known ? Promise.resolve(known) : measure(url)
          })
        )
        if (cancelled) {
          return
        }
        for (const size of batch) {
          if (!size) {
            continue
          }
          const key = `${size.width}x${size.height}`
          if (!found.has(key) || size.url === preferred) {
            found.set(key, size)
          }
        }
        setSizes([...found.values()].sort((a, b) => b.width * b.height - a.width * a.height))
      }
      await Promise.all(
        [...found.values()].map(async (size) => {
          if (size.bytes || cancelled) {
            return
          }
          const bytes = await sourceBytes(size.url)
          if (!cancelled) {
            setSizes((previous) =>
              previous.map((value) =>
                value.url === size.url ? { ...value, bytes, checked: true } : value
              )
            )
          }
        })
      )
      if (!cancelled) {
        setBusy(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [urls, visible, advertised])
  const actual = sizes.find((s) => s.url === (selected || media.url)) || sizes[0]
  useEffect(() => {
    if (!busy && actual && actual.url !== (selected || media.url)) {
      choose(actual.url)
    }
  }, [actual, busy, choose, media.url, selected])
  return (
    <fieldset aria-label="Image size" className="min-w-0" ref={root}>
      {sizes.length > 1 ? (
        <select
          aria-label={`Available image sizes: ${media.title || 'image'}`}
          className="beast-field block w-full"
          onChange={(e) => choose(e.target.value)}
          value={actual?.url}
        >
          {sizes.map((s) => (
            <option key={s.url} value={s.url}>
              {describe(s)}
            </option>
          ))}
        </select>
      ) : (
        <span>
          {actual ? describe(actual) : busy ? 'Checking source sizes…' : 'Dimensions unavailable'}
        </span>
      )}
    </fieldset>
  )
}
