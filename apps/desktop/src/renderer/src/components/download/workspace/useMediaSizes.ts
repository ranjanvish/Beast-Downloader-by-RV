import type { MixedEntry } from '@shared/mixed-download'
import { useEffect, useState } from 'react'
import { ipcServices } from '../../../lib/ipc'

export function useMediaSizes(entry: MixedEntry): MixedEntry {
  const [sizes, setSizes] = useState<Record<string, number | undefined>>({})
  const [pending, setPending] = useState(false)
  const formatsKey = JSON.stringify({
    source: entry.sourceUrl,
    formats: entry.info?.formats.map((f) => [f.format_id, f.filesize, f.protocol]) || []
  })
  const ready = Boolean(entry.info) && !['pending', 'fetching'].includes(entry.status)
  useEffect(() => {
    if (!(ready && ipcServices.batch.formatSizes)) {
      return
    }
    let active = true
    setSizes({})
    setPending(true)
    const missing = (
      JSON.parse(formatsKey).formats as [string, number | undefined, string | undefined][]
    )
      .filter(([, bytes, protocol]) => !(bytes || /m3u8|dash|mhtml/i.test(protocol || '')))
      .map(([id]) => id)
    void (async () => {
      for (let i = 0; active && i < missing.length; i += 8) {
        const values = await ipcServices.batch
          .formatSizes(entry.id, missing.slice(i, i + 8))
          .catch(() => ({}))
        if (active) {
          setSizes((previous) => ({ ...previous, ...values }))
        }
      }
      if (active) {
        setPending(false)
      }
    })()
    return () => {
      active = false
    }
  }, [entry.id, formatsKey, ready])
  if (!entry.info) {
    return entry
  }
  return {
    ...entry,
    info: {
      ...entry.info,
      formats: entry.info.formats.map((f) => ({
        ...f,
        filesize: sizes[f.format_id] || f.filesize,
        sizePending: pending && !f.filesize && !(f.format_id in sizes)
      }))
    }
  }
}
