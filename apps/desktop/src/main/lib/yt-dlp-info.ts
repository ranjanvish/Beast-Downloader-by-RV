import path from 'node:path'
import { ffmpegManager } from './ffmpeg-manager'
import { runKernelCommand } from './ytdlp-kernel-command'
/**
 * Desktop yt-dlp metadata client (NEX-131 A段).
 *
 * Replaces `downloadEngine.getVideoInfo` / `getVideoInfoWithCommand` /
 * `getPlaylistInfo`, which were the only stateless calls on the legacy
 * download engine. Uses the existing ytdlpManager-bound binary, so
 * cookies/proxy/runtime args stay consistent with the queue executor.
 */

import { retryTransientYtDlpNetworkError } from '@vidbee/downloader-core'
import type { PlaylistInfo, VideoInfo, VideoInfoCommandResult } from '../../shared/types'
import { settingsManager } from '../settings'
import { scopedLoggers } from '../utils/logger'
import { createBoundedTextBuffer } from './bounded-output-buffer'
import { probeConfiguredBrowserCookieAccess } from './browser-cookie-access'
import { buildPlaylistInfoArgs, buildVideoInfoArgs, formatYtDlpCommand } from './command-utils'
import { applyExtensionCookieSettings } from './extension-cookies'
import { createMetadataOutputBuffer } from './metadata-output-buffer'
import { ytdlpManager } from './ytdlp-manager'

/**
 * Return a cookie-permission error when macOS blocks the configured browser.
 */
const cookieAccessError = (): string | null =>
  probeConfiguredBrowserCookieAccess(settingsManager.getAll().browserForCookies)

const logger = scopedLoggers.download

const retryCloudflare = async <T>(run: (impersonate: boolean) => Promise<T>): Promise<T> => {
  try {
    return await run(false)
  } catch (error) {
    if (!(error instanceof Error && /cloudflare anti-bot challenge/i.test(error.message))) {
      throw error
    }
    return run(true)
  }
}

const impersonationArgs = (args: string[], impersonate: boolean): string[] =>
  impersonate ? [...args, '--extractor-args', 'generic:impersonate'] : args

const inflateEstimatedSizes = (info: VideoInfo): VideoInfo => {
  // Generic direct-file extractors put the single format at the top level.
  if (!Array.isArray(info.formats)) {
    const direct = info as VideoInfo & Partial<VideoInfo['formats'][number]>
    const audioOnly = /^(mp3|m4a|aac|wav|flac|oga|opus|aif|aiff)$/i.test(direct.ext || '')
    info.formats =
      direct.url && direct.ext
        ? [
            {
              ...direct,
              format_id: direct.format_id || '0',
              ext: direct.ext,
              vcodec: audioOnly
                ? 'none'
                : direct.vcodec || (direct.video_ext === 'none' ? 'none' : 'unknown'),
              acodec: audioOnly
                ? direct.acodec && direct.acodec !== 'none'
                  ? direct.acodec
                  : 'unknown'
                : direct.acodec || (direct.audio_ext === 'none' ? 'none' : 'unknown')
            }
          ]
        : []
  }
  if (!(Array.isArray(info.formats) && info.duration) || info.duration <= 0) {
    return info
  }
  const duration = info.duration
  for (const format of info.formats) {
    if (
      !(format.filesize || format.filesize_approx) &&
      typeof format.tbr === 'number' &&
      format.tbr > 0
    ) {
      format.filesize_approx = Math.round(((format.tbr * 1000) / 8) * duration)
    }
  }
  return info
}

const parseVideoInfoPayload = (stdout: string): VideoInfo => {
  try {
    return JSON.parse(stdout) as VideoInfo
  } catch (error) {
    const firstLine = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.startsWith('{') || line.startsWith('['))
    if (!firstLine) {
      throw error
    }
    return JSON.parse(firstLine) as VideoInfo
  }
}

/**
 * Run one yt-dlp `-j` probe and parse the resulting video info payload.
 */
const execVideoInfo = (url: string, args: string[], signal?: AbortSignal): Promise<VideoInfo> =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const instance = ytdlpManager.getInstance()
    const proc = signal ? instance.exec(args, {}, signal) : instance.exec(args)
    const stdout = createMetadataOutputBuffer()
    const stderr = createBoundedTextBuffer()
    proc.ytDlpProcess?.stdout?.on('data', (d: Buffer) => {
      if (!stdout.append(d)) {
        proc.ytDlpProcess?.kill()
        try {
          stdout.get()
        } catch (error) {
          reject(error)
        }
      }
    })
    proc.ytDlpProcess?.stderr?.on('data', (d: Buffer) => stderr.append(d))
    proc.on('close', (code) => {
      let out: string
      try {
        out = stdout.get()
      } catch (error) {
        reject(error)
        return
      }
      const err = stderr.get()
      if (code === 0 && out) {
        try {
          resolve(inflateEstimatedSizes(parseVideoInfoPayload(out)))
        } catch (error) {
          reject(new Error(`Failed to parse video info: ${error}`))
        }
        return
      }
      logger.error('Failed to fetch video info for:', url, 'exit', code, err)
      reject(new Error(err || 'Failed to fetch video info'))
    })
    proc.on('error', reject)
  })

/**
 * Merge live extension cookies into the current app settings when available.
 *
 * @param url Download or metadata URL.
 */
const settingsForUrl = async (url: string) => {
  const settings = settingsManager.getAll()
  const overlay = await applyExtensionCookieSettings(url, {
    browserForCookies: settings.browserForCookies,
    cookiesPath: settings.cookiesPath
  })
  return overlay ? { ...settings, ...overlay } : settings
}

export const fetchVideoInfo = async (url: string, signal?: AbortSignal): Promise<VideoInfo> => {
  const settings = await settingsForUrl(url)
  if (settings.browserForCookies && settings.browserForCookies !== 'none') {
    const blocked = cookieAccessError()
    if (blocked) {
      throw new Error(blocked)
    }
  }
  const args = buildVideoInfoArgs(url, settings)
  const info = await retryCloudflare((impersonate) =>
    retryTransientYtDlpNetworkError(() =>
      execVideoInfo(url, impersonationArgs(args, impersonate), signal)
    )
  )
  return recoverInstagramDuration(info, signal)
}

export const fetchVideoInfoWithCommand = async (url: string): Promise<VideoInfoCommandResult> => {
  const settings = await settingsForUrl(url)
  const args = buildVideoInfoArgs(url, settings)
  const ytDlpCommand = formatYtDlpCommand(args)
  if (settings.browserForCookies && settings.browserForCookies !== 'none') {
    const blocked = cookieAccessError()
    if (blocked) {
      return { error: blocked, ytDlpCommand }
    }
  }
  try {
    const info = await retryCloudflare((impersonate) =>
      retryTransientYtDlpNetworkError(() =>
        execVideoInfo(url, impersonationArgs(args, impersonate))
      )
    )
    return { info: await recoverInstagramDuration(info), ytDlpCommand }
  } catch (error) {
    return {
      ytDlpCommand,
      error: error instanceof Error ? error.message : 'Failed to fetch video info'
    }
  }
}

interface RawPlaylistEntry {
  id?: string
  title?: string
  url?: string
  webpage_url?: string
  original_url?: string
  ie_key?: string
}

const resolveEntryUrl = (entry: RawPlaylistEntry): string => {
  if (entry.url?.startsWith('http')) {
    return entry.url
  }
  if (entry.webpage_url) {
    return entry.webpage_url
  }
  if (entry.original_url) {
    return entry.original_url
  }
  if (!entry.url) {
    return entry.id ?? ''
  }
  const ie = entry.ie_key?.toLowerCase() ?? ''
  if (ie.includes('youtubemusic')) {
    return `https://music.youtube.com/watch?v=${entry.url}`
  }
  if (ie.includes('youtube')) {
    return `https://www.youtube.com/watch?v=${entry.url}`
  }
  return entry.id ?? ''
}

/**
 * Run one yt-dlp playlist listing probe.
 */
const execPlaylistInfo = (
  url: string,
  args: string[],
  signal?: AbortSignal
): Promise<PlaylistInfo> =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const instance = ytdlpManager.getInstance()
    const proc = signal ? instance.exec(args, {}, signal) : instance.exec(args)
    const stdout = createMetadataOutputBuffer()
    const stderr = createBoundedTextBuffer()
    proc.ytDlpProcess?.stdout?.on('data', (d: Buffer) => {
      if (!stdout.append(d)) {
        proc.ytDlpProcess?.kill()
        try {
          stdout.get()
        } catch (error) {
          reject(error)
        }
      }
    })
    proc.ytDlpProcess?.stderr?.on('data', (d: Buffer) => stderr.append(d))
    proc.on('close', (code) => {
      let out: string
      try {
        out = stdout.get()
      } catch (error) {
        reject(error)
        return
      }
      const err = stderr.get()
      if (code === 0 && out) {
        try {
          const parsed = JSON.parse(out) as {
            id?: string
            title?: string
            entries?: RawPlaylistEntry[]
          }
          const rawEntries = Array.isArray(parsed.entries) ? parsed.entries : []
          const entries = rawEntries
            .map((entry, i) => ({
              id: entry.id || `${i}`,
              title: entry.title || `Entry ${i + 1}`,
              url: resolveEntryUrl(entry),
              index: i + 1
            }))
            .filter((e) => e.url.length > 0)
          resolve({
            id: parsed.id || url,
            title: parsed.title || 'Playlist',
            entries,
            entryCount: entries.length
          })
          return
        } catch (error) {
          reject(new Error(`Failed to parse playlist info: ${error}`))
          return
        }
      }
      logger.error('Failed to fetch playlist info for:', url, 'exit', code, err)
      reject(new Error(err || 'Failed to fetch playlist info'))
    })
    proc.on('error', reject)
  })

export const fetchPlaylistInfo = async (
  url: string,
  signal?: AbortSignal
): Promise<PlaylistInfo> => {
  const settings = await settingsForUrl(url)
  if (settings.browserForCookies && settings.browserForCookies !== 'none') {
    const blocked = cookieAccessError()
    if (blocked) {
      throw new Error(blocked)
    }
  }
  const args = buildPlaylistInfoArgs(url, settings)
  return retryCloudflare((impersonate) =>
    retryTransientYtDlpNetworkError(() =>
      execPlaylistInfo(url, impersonationArgs(args, impersonate), signal)
    )
  )
}

async function recoverInstagramDuration(info: VideoInfo, signal?: AbortSignal): Promise<VideoInfo> {
  if (typeof info.duration === 'number' && Number.isFinite(info.duration) && info.duration > 0) {
    return info
  }
  const candidate = info.formats?.find((f) => {
    try {
      const u = new URL(f.url || '')
      return (
        u.protocol === 'https:' &&
        /\.(cdninstagram\.com|fbcdn\.net)$/.test(u.hostname) &&
        f.vcodec !== 'none'
      )
    } catch {
      return false
    }
  })
  if (!candidate?.url) {
    return info
  }
  try {
    const ffmpeg = await ffmpegManager.ensureInitialized()
    const executable = path.join(
      path.dirname(ffmpeg),
      process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
    )
    const result = await runKernelCommand(
      executable,
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'https,tls,tcp',
        '-rw_timeout',
        '8000000',
        '-probesize',
        '1000000',
        '-analyzeduration',
        '2000000',
        '-show_entries',
        'format=duration:stream=duration',
        '-of',
        'json',
        candidate.url
      ],
      { signal, timeoutMs: 12_000 }
    )
    const data = JSON.parse(result.stdout)
    const duration = Number(
      data.format?.duration ||
        data.streams?.find((s: { duration?: string }) => Number(s.duration) > 0)?.duration
    )
    if (Number.isFinite(duration) && duration > 0) {
      info.duration = duration
    }
  } catch {
    /* Keep manual range entry available when the source cannot be probed. */
  }
  return inflateEstimatedSizes(info)
}
