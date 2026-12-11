import { lookup } from 'node:dns/promises'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { protocol } from 'electron'
import { isExtensionSourceUrl } from '../../shared/extension-source-url'
import { audioFormats, bestAudioFor, videoFormats } from '../../shared/mixed-download'
import type { VideoFormat, VideoInfo } from '../../shared/types'
import { savedDownloadForPreview } from './download-library'
import { getMixedBatch, sizeInfo } from './mixed-batch-host'
import { bufferedPreview, bufferPreview } from './preview-buffer'
import { fetchVideoInfo } from './yt-dlp-info'

type PreviewStreams = ReturnType<typeof selectPreviewStreams>
const metadata = new Map<
  string,
  { expires: number; value: Promise<VideoInfo>; playable?: Promise<PreviewStreams> }
>()

function readableMedia(response: Response) {
  const headers = new Headers(response.headers)
  headers.set('Access-Control-Allow-Origin', '*')
  // A workspace URL can resolve to refreshed CDN bytes or a replaced saved file.
  headers.set('Cache-Control', 'no-store')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  })
}

async function savedMedia(file: string, request: Request) {
  const { size } = await stat(file)
  const range = request.headers.get('range')
  const match = range && /^bytes=(\d*)-(\d*)$/.exec(range)
  let start = 0
  let end = size - 1
  if (range) {
    if (!(match && (match[1] || match[2]))) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    }
    start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
    end = match[1] && match[2] ? Math.min(Number(match[2]), end) : end
    if (start > end || start < 0 || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    }
  }
  const types: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.m4a': 'audio/mp4',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp'
  }
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': types[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': String(Math.max(0, end - start + 1))
  })
  if (range) {
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
  }
  const body = size
    ? (Readable.toWeb(
        createReadStream(file, { start, end, signal: request.signal })
      ) as ReadableStream<Uint8Array>)
    : null
  return readableMedia(new Response(body, { status: range ? 206 : 200, headers }))
}

const usable = (format: VideoFormat) =>
  format.url &&
  /^https?:/.test(format.url) &&
  !format.protocol?.includes('m3u8') &&
  !format.protocol?.includes('dash')

export function selectPreviewStreams(info: VideoInfo, formatId?: string) {
  const videos = videoFormats(info).filter(usable)
  const combined = videos.find(
    (f) => f.ext === 'mp4' && f.acodec && f.acodec !== 'none' && (f.height || 0) <= 1080
  )
  const video = formatId
    ? videos.find((f) => f.format_id === formatId)
    : combined ||
      videos.find(
        (f) => f.ext === 'mp4' && (f.height || 0) <= 720 && /^(avc|h264)/i.test(f.vcodec || '')
      ) ||
      videos.find((f) => f.ext === 'mp4' && (f.height || 0) <= 1080) ||
      videos[0]
  const audio = bestAudioFor({ ...info, formats: audioFormats(info).filter(usable) })
  return { video, audio: video?.acodec && video.acodec !== 'none' ? undefined : audio }
}

function streamHeaders(info: VideoInfo, format?: VideoFormat) {
  const headers = new Headers()
  for (const [key, value] of Object.entries({
    ...(info as VideoInfo & { http_headers?: Record<string, string> }).http_headers,
    ...(format as (VideoFormat & { http_headers?: Record<string, string> }) | undefined)
      ?.http_headers
  })) {
    if (/^(user-agent|referer|origin)$/i.test(key) && typeof value === 'string') {
      headers.set(key, value)
    }
  }
  return headers
}

/** An advertised format can be forbidden even when another format of the same video works. */
async function playableStreams(info: VideoInfo): Promise<PreviewStreams> {
  const first = selectPreviewStreams(info)
  const candidates = [first.video, ...videoFormats(info).filter(usable)]
    .filter(
      (format, index, all) =>
        format && all.findIndex((f) => f?.format_id === format.format_id) === index
    )
    .sort(
      (a, b) =>
        Number(b === first.video) - Number(a === first.video) ||
        Number(/^(avc|h264)/i.test(b?.vcodec || '')) -
          Number(/^(avc|h264)/i.test(a?.vcodec || '')) ||
        Math.abs((a?.height || 0) - 720) - Math.abs((b?.height || 0) - 720)
    )
    .slice(0, 4)
  const checked = new Map<string, Promise<boolean>>()
  const reachable = (format: VideoFormat | undefined) => {
    if (!format?.url) {
      return Promise.resolve(false)
    }
    let result = checked.get(format.format_id)
    if (!result) {
      result = (async () => {
        const headers = streamHeaders(info, format)
        headers.set('Range', 'bytes=0-0')
        try {
          const response = await fetchPublicPreviewResource(
            format.url || '',
            headers,
            AbortSignal.timeout(6000)
          )
          const ok =
            response.ok &&
            !/text\/html|application\/json/i.test(response.headers.get('content-type') || '')
          await response.body?.cancel()
          return ok
        } catch {
          return false
        }
      })()
      checked.set(format.format_id, result)
    }
    return result
  }
  if (!first.video && first.audio && (await reachable(first.audio))) {
    return first
  }
  for (const format of candidates) {
    const streams = selectPreviewStreams(info, format?.format_id)
    if ((await reachable(streams.video)) && (!streams.audio || (await reachable(streams.audio)))) {
      return streams
    }
  }
  throw new Error('No accessible preview stream is available. Retry preview to refresh the source.')
}

/** Revalidate every redirect; never expose arbitrary local paths through the preview protocol. */
export async function fetchPublicPreviewResource(
  url: string,
  headers: Headers,
  signal: AbortSignal
): Promise<Response> {
  let current = url
  for (let hop = 0; hop < 6; hop++) {
    if (!isExtensionSourceUrl(current)) {
      throw new Error('Only public media is supported')
    }
    const addresses = await lookup(new URL(current).hostname, { all: true })
    if (
      !addresses.length ||
      addresses.some(({ address, family }) => {
        if (family === 6) {
          return !/^[23][0-9a-f]{3}:/i.test(address)
        }
        const [a, b] = address.split('.').map(Number)
        return (
          a === 0 ||
          a === 10 ||
          a === 127 ||
          a >= 224 ||
          (a === 169 && b === 254) ||
          (a === 172 && b >= 16 && b <= 31) ||
          (a === 192 && (b === 168 || b === 0)) ||
          (a === 100 && b >= 64 && b <= 127) ||
          (a === 198 && (b === 18 || b === 19))
        )
      })
    ) {
      throw new Error('Private media addresses are not supported')
    }
    // Node fetch returns manual redirects; Chromium net.fetch cancels them instead.
    let response = await globalThis.fetch(current, { headers, signal, redirect: 'manual' })
    // Fresh YouTube signatures can briefly return 403, then accept the identical URL.
    // Refreshing metadata immediately creates another fresh signature and repeats the failure.
    if (new URL(current).hostname.endsWith('.googlevideo.com')) {
      for (const wait of [1000, 1500, 2000]) {
        if (response.status !== 403) {
          break
        }
        await response.body?.cancel()
        await delay(wait, undefined, { signal })
        response = await globalThis.fetch(current, { headers, signal, redirect: 'manual' })
      }
    }
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      await response.body?.cancel()
      current = new URL(response.headers.get('location') || '', current).href
      continue
    }
    return response
  }
  throw new Error('Too many media redirects')
}

export async function mixedPreview(id: string, refresh = false, source = false) {
  const item =
    getMixedBatch().items.find((row) => row.id === id || row.taskId === id) ||
    (await savedDownloadForPreview(id))
  if (!item) {
    throw new Error('This item is no longer in the workspace')
  }
  if (item.filePath && !source) {
    return { src: `batch-media://${id}/saved`, kind: item.options.output, audioSrc: undefined }
  }
  if (item.kind === 'image') {
    return { src: `batch-media://${id}/image`, kind: 'image', audioSrc: undefined }
  }
  if (refresh) {
    metadata.delete(id)
  }
  const saved = metadata.get(id)
  let value: Promise<VideoInfo>
  if (saved && saved.expires > Date.now()) {
    value = saved.value
  } else {
    if (metadata.size >= 32) {
      metadata.delete(metadata.keys().next().value || '')
    }
    value = sizeInfo(item.sourceUrl, refresh)
    metadata.set(id, { expires: Date.now() + 240_000, value })
    value.catch(() => {
      if (metadata.get(id)?.value === value) {
        metadata.delete(id)
      }
    })
  }
  const info = await value
  const record = metadata.get(id)
  let playable = record?.value === value ? record.playable : undefined
  if (!playable) {
    playable = playableStreams(info)
    if (record?.value === value) {
      record.playable = playable
    }
  }
  const streams = await playable
  const query = streams.video ? `?format=${encodeURIComponent(streams.video.format_id)}` : ''
  if (item.kind === 'audio') {
    if (!(streams.audio || (streams.video?.acodec && streams.video.acodec !== 'none'))) {
      throw new Error('No browser-playable audio stream is available. Download to preview locally.')
    }
    return { src: `batch-media://${id}/audio${query}`, kind: 'audio', audioSrc: undefined }
  }
  if (!streams.video) {
    throw new Error('No browser-playable video stream is available. Download to preview locally.')
  }
  return {
    src: `batch-media://${id}/video${query}`,
    kind: 'video',
    audioSrc: streams.audio ? `batch-media://${id}/audio${query}` : undefined,
    qualities: videoFormats(info).map((format) => {
      const selected = selectPreviewStreams(info, format.format_id)
      const query = `?format=${encodeURIComponent(format.format_id)}`
      return {
        id: format.format_id,
        label: `${format.width || '?'} × ${format.height || '?'} · ${format.ext}${format.fps ? ` · ${format.fps} fps` : ''} · ${format.vcodec || format.format_id}`,
        playable: Boolean(selected.video),
        src: `batch-media://${id}/video${query}`,
        audioSrc: selected.audio ? `batch-media://${id}/audio${query}` : undefined
      }
    }),
    qualityId: streams.video.format_id
  }
}

export function registerMixedPreviewProtocol() {
  protocol.handle('batch-media', async (request) => {
    try {
      const url = new URL(request.url)
      const item =
        getMixedBatch().items.find(
          (row) => row.id === url.hostname || row.taskId === url.hostname
        ) || (await savedDownloadForPreview(url.hostname))
      if (!(item && ['/saved', '/image', '/video', '/audio'].includes(url.pathname))) {
        return new Response(null, { status: 404 })
      }
      if (url.pathname === '/saved' && item.filePath) {
        return await savedMedia(item.filePath, request)
      }
      let source: string | undefined
      let sourceInfo: (VideoInfo & { http_headers?: Record<string, string> }) | undefined
      let sourceFormat: (VideoFormat & { http_headers?: Record<string, string> }) | undefined
      if (url.pathname === '/image' && item.kind === 'image') {
        source = item.image?.previewUrl || item.options.imageUrl || item.image?.url
      } else {
        const cached = metadata.get(url.hostname)
        // The refresh TTL is not a playback deadline for an open player.
        if (!cached) {
          return new Response(null, { status: 410 })
        }
        cached.expires = Date.now() + 240_000
        sourceInfo = await cached.value
        const streams = selectPreviewStreams(
          sourceInfo,
          url.searchParams.get('format') || undefined
        )
        if (url.searchParams.has('format') && !streams.video) {
          return new Response(null, { status: 404 })
        }
        sourceFormat = url.pathname === '/video' ? streams.video : streams.audio || streams.video
        source = sourceFormat?.url
      }
      if (!source) {
        return new Response(null, { status: 404 })
      }
      const headers = sourceInfo ? streamHeaders(sourceInfo, sourceFormat) : new Headers()
      const range = request.headers.get('range')
      const warm = url.searchParams.get('warm') === '1'
      const limit = url.pathname === '/audio' ? 256 * 1024 : 4 * 1024 * 1024
      const requestedRange = warm ? `bytes=0-${limit - 1}` : range
      const buffered = bufferedPreview(source, requestedRange)
      if (buffered) {
        return warm ? new Response(null, { status: 204 }) : readableMedia(buffered)
      }
      if (range) {
        headers.set('range', range)
      }
      if (warm) {
        headers.set('range', requestedRange || '')
      }
      let response = await fetchPublicPreviewResource(source, headers, request.signal)
      if (sourceInfo && [401, 403, 410].includes(response.status) && !request.signal.aborted) {
        await response.body?.cancel()
        // Signed CDN URLs may expire while a long preview is open. Retry the same format once.
        const previous = metadata.get(url.hostname)
        if (
          previous?.value &&
          (await previous.value) === sourceInfo &&
          metadata.get(url.hostname) === previous
        ) {
          const value = fetchVideoInfo(item.sourceUrl)
          metadata.set(url.hostname, { expires: Date.now() + 240_000, value })
          void value.catch(() => {
            if (metadata.get(url.hostname)?.value === value) {
              metadata.delete(url.hostname)
            }
          })
        }
        const fresh = await metadata.get(url.hostname)?.value
        const format = fresh?.formats.find((f) => f.format_id === sourceFormat?.format_id)
        if (fresh && format?.url) {
          const freshHeaders = streamHeaders(fresh, format)
          if (range) {
            freshHeaders.set('range', range)
          }
          response = await fetchPublicPreviewResource(format.url, freshHeaders, request.signal)
        } else {
          return new Response(null, { status: 410 })
        }
      }
      if (warm) {
        await bufferPreview(source, response, limit)
        return new Response(null, { status: 204 })
      }
      return readableMedia(response)
    } catch {
      return new Response(null, { status: 502 })
    }
  })
}
