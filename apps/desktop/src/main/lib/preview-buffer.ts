/** A small, expiring prefix cache. Never cache an entire remote movie speculatively. */
const prefixes = new Map<
  string,
  { bytes: Uint8Array; total: number; type: string; expires: number }
>()
const LIMIT = 12 * 1024 * 1024
export function bufferedPreview(key: string, range: string | null) {
  for (const [id, value] of prefixes) {
    if (value.expires < Date.now()) {
      prefixes.delete(id)
    }
  }
  const value = prefixes.get(key)
  const match = /^bytes=(\d+)-(\d*)$/.exec(range || '')
  if (!(value && match)) {
    return undefined
  }
  const start = Number(match[1])
  if (start >= value.bytes.length) {
    return undefined
  }
  const end = Math.min(match[2] ? Number(match[2]) : value.bytes.length - 1, value.bytes.length - 1)
  if (end < start) {
    return undefined
  }
  return new Response(value.bytes.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': value.type,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${value.total}`,
      'Accept-Ranges': 'bytes'
    }
  })
}
export async function bufferPreview(key: string, response: Response, limit: number) {
  const match = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '')
  if (response.status !== 206 || !match || Number(match[1]) + 1 > limit || !response.body) {
    await response.body?.cancel()
    return
  }
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = []
  let count = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      count += value.length
      if (count > limit) {
        return
      }
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  if (count !== Number(match[1]) + 1) {
    return
  }
  let used = [...prefixes.values()].reduce((n, v) => n + v.bytes.length, 0)
  prefixes.delete(key)
  while (prefixes.size && used + count > LIMIT) {
    const first = prefixes.keys().next().value
    if (!first) {
      break
    }
    used -= prefixes.get(first)?.bytes.length || 0
    prefixes.delete(first)
  }
  const bytes = new Uint8Array(count)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  prefixes.set(key, {
    bytes,
    total: Number(match[2]),
    type: response.headers.get('content-type') || 'application/octet-stream',
    expires: Date.now() + 120_000
  })
}
