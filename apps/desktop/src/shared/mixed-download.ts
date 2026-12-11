import { beastFilenameVariant, beastVideoSelector } from './beast-download'
import type { ClipHint } from './clip-paste'
import type { ImageOutput, ImageScan, ImageSource } from './image-download'
import type { DownloadOptions, VideoFormat, VideoInfo } from './types'

export type MediaKind = 'auto' | 'image' | 'audio' | 'video'
export type BatchStatus =
  | 'pending'
  | 'fetching'
  | 'ready'
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'
export interface MixedOptions {
  output: Exclude<MediaKind, 'auto'>
  maxShortEdge?: number
  videoFormat: string
  audioTrack: string
  audioOutput: string
  audioOutputOverride?: boolean
  audioBitrate: number
  imageOutput: ImageOutput
  imageUrl: string
  editorCompatible?: boolean
  saveThumbnail?: boolean
  container: 'auto' | 'mp4' | 'mkv' | 'webm'
  containerOverride?: boolean
  folder: string
  start: string
  end: string
}
export interface MixedEntry {
  pasteHint?: ClipHint
  pasteKey?: string
  trimReview?: string
  trimNotice?: string
  displayGroup?: number
  id: string
  sourceUrl: string
  pageUrl?: string
  repeatNumber?: number
  clipNumber?: number
  title: string
  kind: MediaKind
  status: BatchStatus
  selected: boolean
  progress: number
  processing?: boolean
  options: MixedOptions
  info?: VideoInfo
  image?: ImageSource
  error?: string
  errorStage?: 'fetch' | 'download'
  taskId?: string
  filePath?: string
  thumbnailPath?: string
}
export interface BatchBulkOptions {
  output?: 'video' | 'audio' | 'image'
  editorCompatible?: boolean
  saveThumbnail?: boolean
  height?: number
  imageWidth?: number
  audioOutput?: string
  audioOutputOverride?: boolean
  audioBitrate?: number
  imageOutput?: ImageOutput
  folder?: string
  container?: MixedOptions['container']
}
export interface BatchSnapshot {
  items: MixedEntry[]
  total: number
  filtered: number
  page: number
  pages: number
  counts: Record<BatchStatus, number>
  selected: number
  downloadableSelected: number
  paused: boolean
  fetching: boolean
  premiereEncoding: boolean
  concurrency: number
  storageError?: string
}
export const emptyMixedOptions = (): MixedOptions => ({
  output: 'video',
  maxShortEdge: 0,
  videoFormat: '',
  audioTrack: '',
  audioOutput: 'original',
  audioBitrate: 0,
  imageOutput: 'original',
  imageUrl: '',
  saveThumbnail: false,
  container: 'auto',
  folder: '',
  start: '',
  end: ''
})

export function parseMixedUrls(text: string, existing: Iterable<string> = []) {
  const seen = new Set(existing)
  const urls: string[] = [],
    invalid: string[] = []
  let duplicates = 0
  for (const line of text.split(/\r?\n|\s+(?=https?:\/\/)/)) {
    const value = line.trim().replace(/^\[[^\]]*\]\((https?:\/\/[^\s]+)\)$/, '$1')
    if (!value) {
      continue
    }
    try {
      const url = new URL(value)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Invalid URL')
      }
      if (seen.has(url.href)) {
        duplicates++
        continue
      }
      seen.add(url.href)
      urls.push(url.href)
    } catch {
      invalid.push(value.slice(0, 200))
    }
  }
  return { urls, duplicates, invalid }
}

export function guessMediaKind(url: string): MediaKind {
  const parsed = new URL(url)
  if (
    /\.(?:png|jpe?g|webp|gif|avif|bmp|tiff?|heic|svg|ico)$/i.test(parsed.pathname) ||
    parsed.searchParams.get('udm') === '2' ||
    parsed.searchParams.get('tbm') === 'isch'
  ) {
    return 'image'
  }
  if (/\.(?:mp3|m4a|aac|wav|flac|ogg|opus|aiff)$/i.test(parsed.pathname)) {
    return 'audio'
  }
  return 'auto'
}

export function isPlaylistUrl(value?: string): boolean {
  if (!value) {
    return false
  }
  try {
    const url = new URL(value)
    return (
      (/(^|\.)youtube\.com$/.test(url.hostname) &&
        url.searchParams.has('list') &&
        !url.searchParams.has('v')) ||
      (/(^|\.)soundcloud\.com$/.test(url.hostname) && url.pathname.includes('/sets/'))
    )
  } catch {
    return false
  }
}

const videoResolution = (f: VideoFormat): number =>
  f.width && f.height ? Math.min(f.width, f.height) : f.height || f.width || 0

export const videoFormats = (info?: VideoInfo): VideoFormat[] =>
  (info?.formats || [])
    .filter((f) => {
      const video = f.vcodec
        ? f.vcodec !== 'none'
        : /^(mp4|mkv|webm|mov|avi|mpeg|mpg|ts|m4v)$/i.test(f.ext || '')
      return video && !f.format_note?.toLowerCase().includes('storyboard')
    })
    .sort(
      (a, b) =>
        videoResolution(b) - videoResolution(a) ||
        (b.fps || 0) - (a.fps || 0) ||
        (b.tbr || 0) - (a.tbr || 0)
    )
export const audioFormats = (info?: VideoInfo): VideoFormat[] =>
  (info?.formats || []).filter(
    (f) => f.acodec && f.acodec !== 'none' && !f.format_note?.toLowerCase().includes('storyboard')
  )

export const mp3Bitrates = [64, 80, 96, 112, 128, 160, 192, 224, 256, 320]

export function bestVideoAt(info: VideoInfo | undefined, height = 1080): string {
  const formats = videoFormats(info)
  const known = formats.filter((format) => videoResolution(format) > 0)
  const last = known.at(-1)
  const smallest = last ? videoResolution(last) : 0
  return (
    (height === 0
      ? formats[0]
      : (known.find((f) => videoResolution(f) <= height) ??
        known.find((f) => videoResolution(f) === smallest) ??
        formats[0])
    )?.format_id || ''
  )
}

/** Prefer the source/default language, then its highest advertised audio quality. */
export function bestAudioFor(info?: VideoInfo, video?: VideoFormat): VideoFormat | undefined {
  if (video?.acodec && video.acodec !== 'none') {
    return video
  }
  const rank = (format: VideoFormat) => {
    const note = format.format_note || ''
    if (video?.language && format.language === video.language) {
      return 3
    }
    if (/\boriginal\b/i.test(note)) {
      return 2
    }
    return /\bdefault\b/i.test(note) ? 1 : 0
  }
  const rate = (format: VideoFormat) =>
    format.abr || (format.vcodec === 'none' ? format.tbr || 0 : 0)
  return audioFormats(info).sort(
    (a, b) =>
      rank(b) - rank(a) ||
      Number(b.vcodec === 'none') - Number(a.vcodec === 'none') ||
      rate(b) - rate(a)
  )[0]
}

export function optionsForImage(image: ImageSource): MixedOptions {
  const choices = [{ url: image.url, width: image.width }, ...image.variants].sort(
    (a, b) => (b.width || 0) - (a.width || 0)
  )
  return { ...emptyMixedOptions(), output: 'image', imageUrl: choices[0]?.url || image.url }
}

export function parseClipTime(text: string): number {
  return /^\d+(?::[0-5]?\d){0,2}(?:\.\d+)?$/.test(text)
    ? text.split(':').reduce((n, part) => n * 60 + Number(part), 0)
    : Number.NaN
}

export function formatClipTime(seconds: number): string {
  const value = Math.max(0, Math.round(seconds * 1000))
  const hours = Math.floor(value / 3_600_000)
  const minutes = Math.floor(value / 60_000) % 60
  const remainder = (value % 60_000) / 1000
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${remainder.toFixed(3).padStart(6, '0')}`
}

export function validateMixedOptions(entry: MixedEntry, options: MixedOptions): void {
  if (
    typeof options.folder !== 'string' ||
    (options.folder.trim() && !/^(?:[a-z]:[\\/]|[\\/])/i.test(options.folder.trim()))
  ) {
    throw new Error('Choose an absolute download folder path, or leave it empty for the default.')
  }
  if (entry.kind === 'image' && options.output !== 'image') {
    throw new Error('Images must use an image output format.')
  }
  if (entry.kind !== 'image' && options.output === 'image' && !options.imageUrl) {
    throw new Error('This source does not advertise a thumbnail.')
  }
  if (!['original', 'mp3', 'm4a', 'wav', 'flac', 'opus', 'ogg'].includes(options.audioOutput)) {
    throw new Error('Unsupported audio output format.')
  }
  if (
    options.audioOutputOverride !== undefined &&
    typeof options.audioOutputOverride !== 'boolean'
  ) {
    throw new Error('Choose whether to use the queue default audio format.')
  }
  if (options.audioBitrate !== 0 && !mp3Bitrates.includes(options.audioBitrate)) {
    throw new Error('Choose a supported audio bitrate.')
  }
  if (!['original', 'png', 'jpeg', 'webp'].includes(options.imageOutput)) {
    throw new Error('Unsupported image output format.')
  }
  if (!['auto', 'mp4', 'mkv', 'webm'].includes(options.container)) {
    throw new Error('Unsupported video container.')
  }
  if (options.output === 'video' && options.container === 'webm' && !supportsWebm(entry, options)) {
    throw new Error(
      'WebM requires VP8, VP9 or AV1 video and Opus or Vorbis audio. Choose MP4 or MKV for this source.'
    )
  }
  if (entry.info && options.output === 'audio' && !audioFormats(entry.info).length) {
    throw new Error('This source does not advertise an audio track.')
  }
  if (
    entry.info &&
    options.output === 'video' &&
    !videoFormats(entry.info).some((f) => f.format_id === options.videoFormat)
  ) {
    throw new Error('Choose a video resolution available from this source.')
  }
  if (
    options.audioTrack &&
    !audioFormats(entry.info).some((f) => f.format_id === options.audioTrack)
  ) {
    throw new Error('Choose an audio track available from this source.')
  }
  if (
    entry.image &&
    ![entry.image.url, ...entry.image.variants.map((v) => v.url)].includes(options.imageUrl)
  ) {
    throw new Error('Choose an image size advertised by this source.')
  }
  if (
    entry.info &&
    options.imageUrl &&
    ![entry.info.thumbnail, ...(entry.info.thumbnails || []).map((v) => v.url)].includes(
      options.imageUrl
    )
  ) {
    throw new Error('Choose a thumbnail advertised by this source.')
  }
  if (entry.info && options.saveThumbnail && !options.imageUrl) {
    throw new Error('This source does not advertise a thumbnail.')
  }
  const start = options.start ? parseClipTime(options.start) : 0
  const end = options.end ? parseClipTime(options.end) : undefined
  if (!Number.isFinite(start) || (end !== undefined && (!Number.isFinite(end) || end <= start))) {
    throw new Error('Enter a valid start/end range, with end after start.')
  }
  if (
    entry.info?.duration &&
    (start >= entry.info.duration || (end !== undefined && end > entry.info.duration))
  ) {
    throw new Error('The selected range exceeds this media duration.')
  }
}

export const audioOutputs = ['original', 'mp3', 'm4a', 'wav', 'flac', 'opus', 'ogg'] as const
export function effectiveAudioOutput(options: MixedOptions, premiereEncoding: boolean): string {
  return options.audioOutputOverride ? options.audioOutput : premiereEncoding ? 'mp3' : 'original'
}
export function supportsAudioBitrate(format: string): boolean {
  return ['mp3', 'm4a', 'opus', 'ogg'].includes(format)
}
export function supportsWebm(entry: MixedEntry, options = entry.options): boolean {
  const video = videoFormats(entry.info).find((f) => f.format_id === options.videoFormat)
  const audio = audioFormats(entry.info).find((f) => f.format_id === options.audioTrack)
  const codec = video?.acodec && video.acodec !== 'none' ? video.acodec : audio?.acodec
  return (
    /^(vp0?8|vp0?9|av01|av1)/i.test(video?.vcodec || '') &&
    (!codec || codec === 'none' || /^(opus|vorbis)/i.test(codec))
  )
}

export function mixedMediaOptions(entry: MixedEntry, premiereEncoding = true): DownloadOptions {
  validateMixedOptions(entry, entry.options)
  const o = entry.options
  const type = o.output === 'audio' ? 'audio' : 'video'
  const audioOutput = effectiveAudioOutput(o, premiereEncoding)
  const container = o.container === 'auto' ? (premiereEncoding ? 'mp4' : 'original') : o.container
  const video = videoFormats(entry.info).find((f) => f.format_id === o.videoFormat)
  const audio = audioFormats(entry.info).find((f) => f.format_id === o.audioTrack)
  const format =
    type === 'video'
      ? video
        ? video.acodec === 'none' && audio && (!audio.vcodec || audio.vcodec === 'none')
          ? `${video.format_id}+${audio.format_id}`
          : beastVideoSelector(video, audio, entry.info?.formats)
        : 'bestvideo+bestaudio/best'
      : audio?.format_id || 'bestaudio/best'
  return {
    url: entry.sourceUrl,
    type,
    format,
    premiereEncoding,
    // A Matroska merger rejects untimestamped H.264 packets in some Shorts.
    // MP4 can reconstruct their timestamps while keeping both source streams.
    mergeAsMp4:
      type === 'video' &&
      video?.ext === 'mp4' &&
      /^(avc|h264|hev|hvc|av01|vp09)/i.test(video.vcodec || '') &&
      /^(mp4a|aac|opus|mp3|ac-3|ec-3)/i.test(audio?.acodec || ''),
    audioFormat:
      type === 'audio'
        ? audioOutput === 'original'
          ? audio?.vcodec && audio.vcodec !== 'none'
            ? 'best'
            : ''
          : audioOutput
        : '',
    audioBitrate:
      type === 'audio' && supportsAudioBitrate(audioOutput)
        ? o.audioBitrate || undefined
        : undefined,
    embedAudioCover: false,
    embedVideoCover: false,
    customDownloadPath: o.folder || undefined,
    editorCompatible: type === 'video' && container === 'mp4',
    containerFormat: container,
    maxShortEdge: o.maxShortEdge,
    startTime: o.start || undefined,
    endTime: o.end || undefined,
    title: entry.repeatNumber ? `${entry.title} (${entry.repeatNumber})` : entry.title,
    thumbnail: entry.info?.thumbnail,
    duration: entry.info?.duration,
    selectedFormat: type === 'video' ? video : audio,
    customFilenameTemplate: beastFilenameVariant({
      type,
      format,
      clipNumber: entry.clipNumber,
      videoId: `${entry.info?.id || ''}-${entry.id}`,
      audioFormat: `${audioOutput}-${audio?.format_id || ''}`,
      startTime: o.start,
      endTime: o.end,
      bitrate: type === 'audio' ? o.audioBitrate : undefined
    })
  }
}

export type MixedBatchAction =
  | 'add'
  | 'fetch'
  | 'patch'
  | 'bulk'
  | 'select'
  | 'start'
  | 'pause'
  | 'retry'
  | 'cancel'
  | 'remove'
  | 'clone'
  | 'createClips'
  | 'importImages'
  | 'premiereEncoding'
  | 'concurrency'
export type ImportedBatchImages = ImageScan
