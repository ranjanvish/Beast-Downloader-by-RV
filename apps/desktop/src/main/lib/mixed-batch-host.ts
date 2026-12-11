import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type { ImageScan } from '../../shared/image-download'
import {
  type BatchBulkOptions,
  type MixedBatchAction,
  type MixedEntry,
  type MixedOptions,
  mixedMediaOptions
} from '../../shared/mixed-download'
import type { VideoInfo } from '../../shared/types'
import { scopedLoggers } from '../utils/logger'
import { downloadEngine, prepareDownloadTaskInput } from './download-facade'
import { recordSavedImage } from './download-library-store'
import { saveImages, scanImages } from './image-downloads'
import { formatSizes } from './media-size-cache'
import { MixedBatch } from './mixed-batch'
import { getDesktopTaskQueue, startDesktopTaskQueue } from './task-queue-host'
import { fetchPlaylistInfo, fetchVideoInfo } from './yt-dlp-info'

const sizeMetadata = new Map<string, { expires: number; info: Promise<VideoInfo> }>()
let pendingSizeRefresh = Promise.resolve()
export function sizeInfo(url: string, refresh = false) {
  const current = sizeMetadata.get(url)
  if (!refresh && current && current.expires > Date.now()) {
    return current.info
  }
  // Reopening saved rows must not launch an extractor process for every row at once.
  const info = refresh ? fetchVideoInfo(url) : pendingSizeRefresh.then(() => fetchVideoInfo(url))
  if (!refresh) {
    pendingSizeRefresh = info.then(
      () => {},
      () => {}
    )
  }
  if (sizeMetadata.size >= 32) {
    sizeMetadata.delete(sizeMetadata.keys().next().value || '')
  }
  const record = { expires: Number.POSITIVE_INFINITY, info }
  sizeMetadata.set(url, record)
  void info.then(
    () => {
      record.expires = Date.now() + 240_000
    },
    () => {}
  )
  void info.catch(() => {
    if (sizeMetadata.get(url)?.info === info) {
      sizeMetadata.delete(url)
    }
  })
  return info
}

export async function mixedFormatSizes(id: string, ids: string[]) {
  const row = getMixedBatch().items.find((item) => item.id === id)
  if (!(row?.info && Array.isArray(ids))) {
    return {}
  }
  const allowed = new Set(row.info.formats.map((f) => f.format_id))
  const selected = ids.filter((id) => allowed.has(id)).slice(0, 8)
  return selected.length ? formatSizes(await sizeInfo(row.sourceUrl), selected) : {}
}

let workspace: MixedBatch | undefined
let storageError: string | undefined
let storageTimer: ReturnType<typeof setTimeout> | undefined

/** Persist only the fields the chooser needs, never extractor cookies or HTTP headers. */
function chooserInfo(info: VideoInfo): VideoInfo {
  return {
    id: info.id,
    title: info.title,
    duration: info.duration,
    thumbnail: info.thumbnail,
    thumbnails: info.thumbnails
      ?.filter((v) => typeof v.url === 'string')
      .map((v) => ({ url: v.url, width: v.width, height: v.height })),
    formats: (info.formats || []).map((f) => ({
      format_id: f.format_id,
      ext: f.ext,
      width: f.width,
      height: f.height,
      fps: f.fps,
      vcodec: f.vcodec,
      acodec: f.acodec,
      language: f.language,
      filesize: f.filesize,
      filesize_approx: f.filesize_approx,
      format_note: f.format_note,
      protocol: f.protocol,
      abr: f.abr,
      tbr: f.tbr
    }))
  }
}

export function getMixedBatch(): MixedBatch {
  if (workspace) {
    return workspace
  }
  const file = path.join(app.getPath('userData'), 'mixed-download-workspace.json')
  let premiereEncoding = true
  let saved: MixedEntry[] = []
  try {
    if (existsSync(file)) {
      const data = JSON.parse(readFileSync(file, 'utf8'))
      if (data.version === 1 && Array.isArray(data.items)) {
        premiereEncoding = data.premiereEncoding !== false
        saved = data.items
      }
    }
  } catch (error) {
    scopedLoggers.download.warn('Could not restore mixed download workspace', error)
  }
  const persistNow = () => {
    if (!workspace) {
      return
    }
    try {
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(
        `${file}.next`,
        JSON.stringify({
          version: 1,
          premiereEncoding: workspace.premiereEncoding,
          items: workspace.items
        })
      )
      renameSync(`${file}.next`, file)
      storageError = undefined
    } catch (error) {
      storageError = `Workspace could not be saved: ${error instanceof Error ? error.message : error}`
      scopedLoggers.download.warn(storageError)
    }
  }
  let queueReady = false
  void startDesktopTaskQueue()
    .then(() => {
      queueReady = true
    })
    .catch((error) => scopedLoggers.download.warn('Mixed queue initialization failed', error))
  workspace = new MixedBatch(
    {
      videoInfo: async (url) => chooserInfo(await sizeInfo(url, true)),
      playlist: fetchPlaylistInfo,
      images: scanImages,
      saveImage: async (item, checkpoint, onProgress, signal) => {
        let result = await saveImages({
          checkpoint,
          signal,
          onProgress,
          images: [{ url: item.options.imageUrl, title: item.title }],
          pageUrl: item.pageUrl,
          output: item.options.imageOutput,
          directory: item.options.folder || undefined
        })
        if (!result.saved[0] && item.info && /HTTP 404/.test(result.failed[0]?.error || '')) {
          const info = await fetchVideoInfo(item.sourceUrl)
          const source = new URL(item.sourceUrl)
          const youtubeId = /(^|\.)youtube\.com$/.test(source.hostname)
            ? source.searchParams.get('v')
            : null
          const youtubeFallback =
            youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(youtubeId)
              ? [
                  { url: `https://i.ytimg.com/vi/${youtubeId}/maxresdefault.jpg`, width: 1280 },
                  { url: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`, width: 480 }
                ]
              : []
          const candidates = [...youtubeFallback, ...(info.thumbnails || [])]
            .filter((thumb) => thumb.url && thumb.url !== item.options.imageUrl)
            .sort((a, b) => (b.width || 0) - (a.width || 0))
            .slice(0, 10)
          for (const candidate of candidates) {
            result = await saveImages({
              checkpoint,
              signal,
              onProgress,
              images: [{ url: candidate.url, title: item.title }],
              pageUrl: item.pageUrl,
              output: item.options.imageOutput,
              directory: item.options.folder || undefined
            })
            if (result.saved[0] || !/HTTP 404/.test(result.failed[0]?.error || '')) {
              break
            }
          }
        }
        if (!result.saved[0]) {
          throw new Error(result.failed[0]?.error || 'The image download failed.')
        }
        return result.saved[0].path
      },
      startMedia: async (item) => {
        await startDesktopTaskQueue()
        queueReady = true
        const id = randomUUID()
        downloadEngine.restoreActiveDownloads()
        const input = await prepareDownloadTaskInput(id, {
          ...mixedMediaOptions(item, workspace?.premiereEncoding ?? true),
          downloadSubs: false
        })
        await getDesktopTaskQueue().add({ id, input, priority: 0, maxAttempts: 3 })
        return id
      },
      mediaState: (id) => {
        if (!queueReady) {
          return { status: 'paused', progress: 0 }
        }
        const task = getDesktopTaskQueue().get(id)
        return task
          ? {
              status: task.status,
              progress: Math.min(100, Math.max(0, (task.progress?.percent || 0) * 100)),
              path: task.output?.filePath,
              error: task.lastError?.rawMessage || task.lastError?.uiMessageKey
            }
          : undefined
      },
      cancelMedia: async (id) => {
        await getDesktopTaskQueue().cancel(id)
      },
      pauseMedia: async (id) => {
        await getDesktopTaskQueue().pause(id, 'user')
      },
      resumeMedia: async (id) => {
        await getDesktopTaskQueue().resume(id)
      },
      persist: () => {
        if (!storageTimer) {
          storageTimer = setTimeout(() => {
            storageTimer = undefined
            persistNow()
          }, 300)
          storageTimer.unref()
        }
      }
    },
    saved
  )
  workspace.premiereEncoding = premiereEncoding
  for (const row of saved) {
    if (row.kind === 'image' && row.status === 'completed' && row.filePath) {
      recordSavedImage(row.options.imageUrl || row.sourceUrl, row.filePath, row.title)
    }
  }
  app.once('will-quit', () => {
    if (storageTimer) {
      clearTimeout(storageTimer)
    }
    persistNow()
    workspace?.dispose()
  })
  return workspace
}

export function mixedBatchToken() {
  const batch = getMixedBatch()
  return [batch.revision, batch.paused, batch.concurrency, storageError].join('|')
}

export function mixedBatchSnapshot(page = 0, query = '', status = 'all') {
  return { ...getMixedBatch().snapshot(page, query.slice(0, 500), status), storageError }
}

export async function executeMixedBatch(
  action: MixedBatchAction,
  body: Record<string, unknown> = {}
): Promise<unknown> {
  const batch = getMixedBatch()
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === 'string')
    : undefined
  switch (action) {
    case 'add':
      return batch.add(String(body.text || ''))
    case 'fetch':
      batch.fetch(ids)
      return { accepted: true }
    case 'patch':
      batch.patch(String(body.id || ''), (body.patch || {}) as Partial<MixedOptions>)
      return { changed: 1 }
    case 'bulk':
      return batch.bulk((body.patch || {}) as BatchBulkOptions)
    case 'select':
      batch.select(
        body.ids === 'all' || body.ids === 'none' ? body.ids : ids || [],
        body.selected !== false
      )
      return { selected: true }
    case 'start':
      return batch.start(ids)
    case 'pause':
      return batch.pauseItems(body.paused !== false, ids)
    case 'retry':
      return batch.retry()
    case 'cancel':
      await batch.cancel(ids || batch.items.filter((item) => item.selected).map((item) => item.id))
      return { cancelled: true }
    case 'remove':
      await batch.remove(
        body.finished
          ? batch.items
              .filter((row) => ['completed', 'cancelled'].includes(row.status))
              .map((row) => row.id)
          : ids || []
      )
      return { removed: true }
    case 'createClips':
      return batch.createClips(String(body.id || ''), body.ranges, body.start === true)
    case 'clone':
      batch.clone(String(body.id))
      return { duplicated: true }
    case 'importImages':
      return batch.importImages(body.scan as ImageScan)
    case 'premiereEncoding':
      if (typeof body.enabled !== 'boolean') {
        throw new Error('Invalid encoding preference')
      }
      batch.setPremiereEncoding(body.enabled)
      return { enabled: batch.premiereEncoding }
    case 'concurrency': {
      const count = Number(body.count)
      if (!Number.isInteger(count) || count < 1 || count > 8) {
        throw new Error('Choose 1–8 concurrent jobs.')
      }
      batch.concurrency = count
      return { concurrency: count }
    }
    default:
      throw new Error('Unsupported batch operation.')
  }
}
