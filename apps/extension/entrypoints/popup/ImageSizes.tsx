import { useEffect, useRef, useState } from 'react'
import { type Media, publicUrl } from '../../lib/media'

interface Size {
  url: string
  width: number
  height: number
}
function measure(url: string): Promise<Size | null> {
  return new Promise((resolve) => {
    const img = new Image()
    const done = (value: Size | null) => {
      clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve(value)
    }
    const timer = setTimeout(() => done(null), 5500)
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

export function ImageSizes({
  media,
  selected,
  choose
}: {
  media: Media
  selected?: string
  choose: (url: string) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [sizes, setSizes] = useState<Size[]>([])
  const [busy, setBusy] = useState(true)
  const urls = JSON.stringify([
    ...new Set([media.url, ...(media.variants || []).map((v) => v.url)].filter(publicUrl))
  ])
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
    const found = new Map<string, Size>()
    setSizes([])
    setBusy(true)
    void (async () => {
      for (let i = 0; i < candidates.length && !cancelled; i += 5) {
        const batch = await Promise.all(candidates.slice(i, i + 5).map(measure))
        if (cancelled) {
          return
        }
        for (const size of batch) {
          if (!size) {
            continue
          }
          const key = `${size.width}x${size.height}`
          if (!found.has(key)) {
            found.set(key, size)
          }
        }
        setSizes([...found.values()].sort((a, b) => b.width * b.height - a.width * a.height))
      }
      if (!cancelled) {
        setBusy(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [urls, visible])
  const actual = sizes.find((s) => s.url === (selected || media.url)) || sizes[0]
  useEffect(() => {
    if (!busy && actual && actual.url !== (selected || media.url)) {
      choose(actual.url)
    }
  }, [actual, busy, choose, media.url, selected])
  return (
    <div ref={root}>
      {sizes.length > 1 ? (
        <select
          aria-label={`Available image sizes: ${media.title || 'image'}`}
          onChange={(e) => choose(e.target.value)}
          value={actual?.url}
        >
          {sizes.map((s) => (
            <option key={s.url} value={s.url}>
              {s.width} × {s.height} px
            </option>
          ))}
        </select>
      ) : (
        <span>
          {actual
            ? `${actual.width} × ${actual.height} px`
            : busy
              ? 'Checking source sizes…'
              : 'Dimensions unavailable'}
        </span>
      )}
    </div>
  )
}
