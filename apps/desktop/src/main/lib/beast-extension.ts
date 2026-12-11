import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { mkdir, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import { beastFilenameVariant, beastVideoSelector } from '../../shared/beast-download'
import { isExtensionSourceUrl } from '../../shared/extension-source-url'
import type { VideoInfo } from '../../shared/types'
import { settingsManager } from '../settings'
import { convertBeastImage } from './beast-image-converter'
import { probeMedia } from './beast-media-probe'
import { downloadEngine } from './download-facade'
import { replyExtensionJson } from './extension-origin'
import { imageFileType, importBrowserImages } from './image-downloads'
import { getMixedBatch } from './mixed-batch-host'
import { fetchVideoInfo } from './yt-dlp-info'

const tickets = new Map<string, { url: string; info: VideoInfo; expires: number; origin: string }>()
let active = 0
let lastSeen = 0
export const beastExtensionStatus = () => ({ connected: Date.now() - lastSeen < 90_000, lastSeen })

/** Reject local destinations before delegating to the site extractor. */
export async function assertBeastSource(value: unknown): Promise<string> {
  if (typeof value !== 'string' || !isExtensionSourceUrl(value)) {
    throw new Error('Only public HTTP(S) media pages are supported.')
  }
  const url = new URL(value)
  const addresses = await lookup(url.hostname, { all: true })
  if (
    !addresses.length ||
    addresses.some(({ address }) => {
      if (isIP(address) === 6) {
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
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 198 && (b === 18 || b === 19))
      )
    })
  ) {
    throw new Error('Local and private network addresses are not available to the extension.')
  }
  return url.href
}

const readBody = async (req: IncomingMessage, limit = 24_000): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) {
      throw new Error('Request is too large.')
    }
    chunks.push(chunk)
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid request.')
  }
  return parsed as Record<string, unknown>
}

export async function handleBeastRequest(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  origin: string
): Promise<void> {
  if (req.method !== 'POST') {
    replyExtensionJson(res, 405, { error: 'POST required' })
    return
  }
  if (active >= 2) {
    replyExtensionJson(res, 429, { error: 'Another lookup is running. Try again shortly.' })
    return
  }
  active++
  lastSeen = Date.now()
  try {
    for (const [key, ticket] of tickets) {
      if (ticket.expires < Date.now()) {
        tickets.delete(key)
      }
    }
    if (path.startsWith('/beast/save-file/')) {
      const stem = decodeURIComponent(path.slice('/beast/save-file/'.length))
      if (
        !stem ||
        Array.from(stem).length > 100 ||
        // biome-ignore lint/suspicious/noControlCharactersInRegex: Windows filenames cannot contain control characters.
        /[<>:"/\\|?*\x00-\x1f]|[ .]$/.test(stem) ||
        /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)
      ) {
        throw new Error('Invalid filename.')
      }
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 102 * 1024 * 1024) {
          throw new Error('Request is too large.')
        }
        chunks.push(chunk)
      }
      const bytes = Buffer.concat(chunks)
      const ext =
        imageFileType(bytes) || (bytes.subarray(0, 4).toString('hex') === '504b0304' ? 'zip' : '')
      if (!ext) {
        throw new Error('Invalid image or archive.')
      }
      const folder = settingsManager.getAll().downloadPath
      await mkdir(folder, { recursive: true })
      for (let n = 0; n < 1000; n++) {
        try {
          await writeFile(join(folder, `${stem}${n ? ` (${n})` : ''}.${ext}`), bytes, {
            flag: 'wx'
          })
          replyExtensionJson(res, 200, { folder })
          return
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
            throw error
          }
        }
      }
      throw new Error('Choose an available filename.')
    }
    const body = await readBody(
      req,
      path === '/beast/image' ? 29_000_000 : path === '/beast/images/import' ? 500_000 : 24_000
    )
    if (path === '/beast/folder') {
      if (body.choose === true) {
        const result = await dialog.showOpenDialog({
          title: 'Default Beast download folder',
          defaultPath: settingsManager.getAll().downloadPath,
          properties: ['openDirectory', 'createDirectory']
        })
        if (!result.canceled && result.filePaths[0]) {
          settingsManager.set('downloadPath', result.filePaths[0])
        }
      }
      replyExtensionJson(res, 200, { folder: settingsManager.getAll().downloadPath })
      return
    }
    if (path === '/beast/images/import') {
      replyExtensionJson(res, 200, { imported: importBrowserImages(body) })
      return
    }
    if (path === '/beast/batch/import') {
      const url = await assertBeastSource(body.url)
      const batch = getMixedBatch()
      const result = batch.add(url)
      if (body.kind === 'audio' || body.kind === 'video') {
        for (const id of result.ids) {
          batch.patch(id, { kind: body.kind })
        }
      }
      batch.fetch(result.ids)
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('beast:batch-imported')
      }
      replyExtensionJson(res, 200, { added: result.added, duplicates: result.duplicates })
      return
    }
    if (path === '/beast/image') {
      try {
        replyExtensionJson(res, 200, await convertBeastImage(body))
      } catch {
        replyExtensionJson(res, 400, {
          error:
            'Image conversion failed: this file may be damaged, too large, or use an unsupported camera codec. Try another available size or save the original.'
        })
      }
      return
    }
    if (path === '/beast/info') {
      if (tickets.size >= 12) {
        tickets.delete(tickets.keys().next().value as string)
      }
      const url = await assertBeastSource(body.url)
      const info = await fetchVideoInfo(url, AbortSignal.timeout(90_000))
      const ticket = randomUUID()

      // Never expose signed URLs, cookies or fragment lists to extension storage.
      const formats = (info.formats || [])
        .filter((f) => /^[a-zA-Z0-9._-]{1,100}$/.test(f.format_id))
        .map((f) => ({
          format_id: f.format_id,
          ext: f.ext,
          height: f.height,
          width: f.width,
          fps: f.fps,
          vcodec: f.vcodec,
          // Extractors can identify an audio-only stream without knowing its codec.
          acodec: f.acodec || (f.vcodec === 'none' ? 'unknown' : undefined),
          language: f.language,
          tbr: f.tbr,
          format_note: f.format_note,
          protocol: f.protocol,
          filesize: f.filesize,
          filesize_approx: f.filesize_approx
        }))
      tickets.set(ticket, {
        url,
        info,
        expires: Date.now() + 5 * 60_000,
        origin
      })
      const thumbnails = (info.thumbnails || []).filter((t) => isExtensionSourceUrl(t.url))
      const thumbnail =
        info.thumbnail && isExtensionSourceUrl(info.thumbnail)
          ? info.thumbnail
          : thumbnails.at(-1)?.url
      replyExtensionJson(res, 200, {
        ticket,
        title: info.title,
        duration: info.duration,
        formats,
        thumbnail,
        thumbnails: thumbnails.slice(-30).map(({ url, width, height }) => ({ url, width, height }))
      })
      return
    }
    if (path === '/beast/preflight') {
      const item = typeof body.ticket === 'string' ? tickets.get(body.ticket) : undefined
      if (!item || item.origin !== origin || item.expires < Date.now()) {
        throw new Error('Selection expired. Analyze again.')
      }
      const ids = Array.isArray(body.ids) ? [...new Set(body.ids)].slice(0, 3) : []
      const checks = await Promise.all(
        ids.map(async (id) => {
          const format = item.info.formats.find((f) => f.format_id === id)
          if (!format?.url || (format.protocol && !['http', 'https'].includes(format.protocol))) {
            return { id, available: false }
          }
          try {
            return { id, ...(await probeMedia(format.url)) }
          } catch {
            return { id, available: false }
          }
        })
      )
      replyExtensionJson(res, 200, { checks })
      return
    }
    if (path !== '/beast/download') {
      throw new Error('Unknown operation.')
    }
    const ticket = typeof body.ticket === 'string' ? tickets.get(body.ticket) : undefined
    if (!ticket || ticket.origin !== origin) {
      throw new Error('Selection expired. Analyze the page again.')
    }
    const { info, url } = ticket
    await assertBeastSource(url)
    const audio = info.formats.find(
      (f) => f.format_id === body.audioId && f.acodec && f.acodec !== 'none'
    )
    const video = info.formats.find(
      (f) => f.format_id === body.videoId && f.vcodec && f.vcodec !== 'none'
    )
    if (
      (body.type === 'audio' && !audio) ||
      (body.type === 'video' && (!video || (!audio && body.audioId !== 'none'))) ||
      !['audio', 'video'].includes(String(body.type))
    ) {
      throw new Error('Choose an available video and audio track.')
    }
    if (![0, 64, 96, 128, 160, 192, 256, 320].includes(Number(body.bitrate))) {
      throw new Error('Invalid audio bitrate.')
    }
    const start = Number(body.start || 0),
      end = Number(body.end || 0)
    if (
      !(Number.isFinite(start) && Number.isFinite(end)) ||
      start < 0 ||
      end < 0 ||
      (end > 0 && end <= start) ||
      (start > 0 && !end) ||
      (info.duration && end > info.duration)
    ) {
      throw new Error('Invalid clip range.')
    }
    const type = body.type === 'audio' ? 'audio' : 'video'
    const format =
      type === 'audio'
        ? audio?.format_id
        : video && audio
          ? beastVideoSelector(video, audio, info.formats)
          : video?.format_id
    if (!format) {
      throw new Error('Choose an available video and audio track.')
    }
    const id = randomUUID()
    downloadEngine.startDownload(id, {
      url,
      type,
      format,
      audioFormat: type === 'video' ? '' : undefined,
      audioBitrate: Number(body.bitrate) || undefined,
      embedAudioCover: type === 'audio' ? body.embedAudioCover !== false : undefined,
      editorCompatible: type === 'video' && body.editorCompatible === true,
      downloadSubs: body.downloadSubs === true,
      ...(end ? { startTime: String(start), endTime: String(end) } : {}),
      title: info.title,
      duration: info.duration,
      thumbnail: info.thumbnail,
      selectedFormat: type === 'audio' ? audio : video,
      customFilenameTemplate: beastFilenameVariant({
        type,
        format: body.editorCompatible === true ? `${format}-editor-mp4` : format,
        videoId: info.id,
        audioFormat: audio?.format_id,
        language: audio?.language,
        bitrate: Number(body.bitrate),
        ...(end ? { startTime: String(start), endTime: String(end) } : {})
      })
    })
    tickets.delete(String(body.ticket))
    replyExtensionJson(res, 200, { id, queued: true })
  } catch (error) {
    // Extractor errors may contain signed URLs or cookies. Do not forward raw stderr.
    const message = error instanceof Error ? error.message : ''
    const safe =
      /^(Only public|Local and private|Request is|Invalid|Unknown operation|Selection expired|Choose an available)/.test(
        message
      )
    replyExtensionJson(res, 400, {
      error: safe
        ? message
        : 'Could not read or queue this media. Try Rescan; check the desktop app for site access or cookie settings.'
    })
  } finally {
    active--
  }
}
