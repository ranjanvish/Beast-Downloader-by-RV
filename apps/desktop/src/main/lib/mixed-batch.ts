import { randomUUID } from 'node:crypto'
import { parseClipPaste, recoverAspectRatioReview } from '../../shared/clip-paste'
import type { ImageScan } from '../../shared/image-download'
import {
  audioFormats,
  type BatchBulkOptions,
  type BatchSnapshot,
  type BatchStatus,
  bestAudioFor,
  bestVideoAt,
  emptyMixedOptions,
  formatClipTime,
  guessMediaKind,
  isPlaylistUrl,
  type MediaKind,
  type MixedEntry,
  type MixedOptions,
  optionsForImage,
  parseMixedUrls,
  supportsWebm,
  validateMixedOptions,
  videoFormats
} from '../../shared/mixed-download'
import type { VideoInfo } from '../../shared/types'

export interface BatchDependencies {
  playlist?: (url: string) => Promise<{ entries: { url: string }[] }>
  videoInfo: (url: string) => Promise<VideoInfo>
  images: (url: string) => Promise<ImageScan>
  saveImage: (
    entry: MixedEntry,
    checkpoint?: () => Promise<void>,
    onProgress?: (percent: number) => void,
    signal?: AbortSignal
  ) => Promise<string>
  startMedia: (entry: MixedEntry) => Promise<string>
  mediaState: (
    id: string
  ) => { status: string; progress: number; path?: string; error?: string } | undefined
  cancelMedia: (id: string) => Promise<void>
  pauseMedia?: (id: string) => Promise<void>
  resumeMedia: (id: string) => Promise<void>
  persist: (items: MixedEntry[]) => void
}

const editable = new Set<BatchStatus>(['pending', 'ready', 'failed', 'cancelled', 'completed'])
const active = new Set<BatchStatus>(['fetching', 'queued', 'downloading', 'paused'])
const isCancelled = (entry: MixedEntry): boolean => entry.status === 'cancelled'
const isPaused = (entry: MixedEntry): boolean => entry.status === 'paused'

function applyPasteHint(item: MixedEntry) {
  const hint = item.pasteHint
  if (hint && item.kind !== 'image') {
    const length = item.info?.duration || 0
    const start = hint.last && length ? Math.max(0, length - hint.last) : (hint.start ?? 0)
    if (hint.review || (hint.last && !length) || (length > 0 && start >= length)) {
      item.trimReview =
        hint.review || (hint.last ? 'Source duration unavailable' : 'Start exceeds source duration')
    } else {
      const end = hint.last ? length : hint.end
      item.options.start = hint.full ? '' : formatClipTime(start)
      item.options.end =
        hint.full || end === undefined
          ? ''
          : formatClipTime(length > 0 ? Math.min(length, end) : end)
      item.trimNotice =
        !hint.full && length > 0 && end !== undefined && end > length
          ? 'End adjusted to source duration.'
          : undefined
      item.trimReview = undefined
      item.pasteHint = undefined
    }
  } else if (item.kind === 'image') {
    item.pasteHint = undefined
    item.trimReview = undefined
    item.clipNumber = undefined
  }
}

/** A paginated, persistent workspace; batches have no fixed item-count cap. */
export class MixedBatch {
  readonly items: MixedEntry[]
  revision = 0
  paused = false
  premiereEncoding = true
  concurrency = 3
  private fetching = false
  private fetchCursor = 0
  private readonly fetchRequests = new WeakMap<MixedEntry, object>()
  private activeImages = 0
  private readonly imageRequests = new Map<string, AbortController>()
  private readonly timer: ReturnType<typeof setInterval>
  private readonly dependencies: BatchDependencies
  constructor(dependencies: BatchDependencies, saved: MixedEntry[] = []) {
    this.dependencies = dependencies
    this.items = saved.map((item) => ({
      ...item,
      options:
        item.info &&
        item.options.audioTrack &&
        !audioFormats(item.info).some((f) => f.format_id === item.options.audioTrack)
          ? {
              ...item.options,
              imageUrl:
                item.options.imageUrl ||
                item.info.thumbnail ||
                item.info.thumbnails?.at(-1)?.url ||
                '',
              audioTrack:
                bestAudioFor(
                  item.info,
                  videoFormats(item.info).find((f) => f.format_id === item.options.videoFormat)
                )?.format_id || ''
            }
          : {
              ...item.options,
              imageUrl:
                item.options.imageUrl ||
                item.info?.thumbnail ||
                item.info?.thumbnails?.at(-1)?.url ||
                ''
            },
      status:
        ['fetching', 'queued', 'downloading'].includes(item.status) && !item.taskId
          ? item.info || item.image
            ? 'ready'
            : 'pending'
          : item.status
    }))
    // Earlier versions stored MP4 for every row but ignored it in favour of the queue preset.
    // Keep that default on upgrade; new explicit selections carry their own marker.
    for (const item of this.items) {
      if (item.options.container === 'mp4' && item.options.containerOverride === undefined) {
        item.options.container = 'auto'
      }
    }
    let recovered = false
    for (const item of this.items) {
      if (
        item.status !== 'ready' ||
        !item.info ||
        item.kind === 'image' ||
        item.taskId ||
        !item.trimReview ||
        item.pasteHint?.review !== item.trimReview ||
        item.options.start ||
        item.options.end
      ) {
        continue
      }
      const hint = recoverAspectRatioReview(item.trimReview)
      if (!hint) {
        continue
      }
      item.pasteHint = hint
      item.pasteKey = JSON.stringify(hint)
      applyPasteHint(item)
      recovered = true
    }
    if (recovered) {
      this.changed()
    }
    this.timer = setInterval(() => this.tick(), 750)
    this.timer.unref?.()
  }
  dispose() {
    clearInterval(this.timer)
  }
  setPremiereEncoding(enabled: boolean) {
    this.premiereEncoding = enabled
    this.changed()
  }
  private changed() {
    this.revision++
    this.dependencies.persist(this.items)
  }
  private append(...entries: MixedEntry[]) {
    const group =
      this.items.reduce((latest, item) => Math.max(latest, item.displayGroup || 0), Date.now()) + 1
    this.items.push(...entries.map((item) => ({ ...item, displayGroup: group })))
  }
  private entry(url: string): MixedEntry {
    return {
      id: randomUUID(),
      sourceUrl: url,
      title: url,
      kind: 'auto',
      selected: true,
      status: 'pending',
      progress: 0,
      options: emptyMixedOptions()
    }
  }
  add(text: string) {
    if (typeof text !== 'string' || text.length > 2_000_000) {
      throw new Error('Paste a smaller text chunk; you can append more links to the same batch.')
    }
    const parsed = parseClipPaste(text)
    const seen = new Set(
      this.items.flatMap((item) => [
        JSON.stringify([item.sourceUrl, item.pasteKey || '']),
        ...(item.image ? [JSON.stringify([item.image.url, ''])] : []),
        ...(item.pageUrl && isPlaylistUrl(item.pageUrl) ? [JSON.stringify([item.pageUrl, ''])] : [])
      ])
    )
    const entries: MixedEntry[] = []
    const numbers = new Map<string, number>()
    for (const row of this.items) {
      numbers.set(row.sourceUrl, Math.max(numbers.get(row.sourceUrl) || 0, row.clipNumber || 0))
    }
    let duplicates = 0
    for (const { url, hint } of parsed.entries) {
      const pasteKey = hint ? JSON.stringify(hint) : ''
      const key = JSON.stringify([url, pasteKey])
      if (seen.has(key)) {
        duplicates++
        continue
      }
      seen.add(key)
      const item = this.entry(url)
      if (hint) {
        item.pasteKey = pasteKey
        item.pasteHint = hint
        item.clipNumber = (numbers.get(url) || 0) + 1
        numbers.set(url, item.clipNumber)
      }
      entries.push(item)
    }
    this.append(...entries)
    this.changed()
    return {
      added: entries.length,
      ids: entries.map((entry) => entry.id),
      duplicates,
      invalid: parsed.invalid
    }
  }
  importImages(scan: ImageScan) {
    const first = this.items.length
    let added = 0
    const seen = new Set(this.items.map((item) => item.image?.url))
    for (const image of scan.images) {
      if (seen.has(image.url)) {
        continue
      }
      seen.add(image.url)
      this.append({
        ...this.entry(image.url),
        kind: 'image',
        status: 'ready',
        title: image.title || image.url,
        image,
        pageUrl: scan.pageUrl,
        options: optionsForImage(image)
      })
      added++
    }
    const group = this.items[first]?.displayGroup
    for (let i = first; i < this.items.length; i++) {
      this.items[i].displayGroup = group
    }
    this.changed()
    return { added }
  }
  private setMedia(item: MixedEntry, info: VideoInfo, force?: MediaKind) {
    if (
      info.formats?.length &&
      info.formats.every((format) =>
        /^(png|jpe?g|webp|gif|avif|bmp|svg|tiff?|heic|ico)$/i.test(format.ext)
      )
    ) {
      throw new Error('No video: this source is an image.')
    }
    const video = videoFormats(info)
    if (!info.formats.length) {
      throw new Error('This source did not expose downloadable media formats.')
    }
    const previous = item.info
    const previousVideo = videoFormats(previous).find(
      (f) => f.format_id === item.options.videoFormat
    )
    const selectedVideo =
      (previous && video.find((f) => f.format_id === item.options.videoFormat)) ||
      (previousVideo &&
        video.find(
          (f) =>
            f.width === previousVideo.width &&
            f.height === previousVideo.height &&
            f.fps === previousVideo.fps
        )) ||
      video.find((f) => f.format_id === bestVideoAt(info))
    const selectedAudio =
      previous && audioFormats(info).find((f) => f.format_id === item.options.audioTrack)
    item.info = info
    item.kind = video.length ? 'video' : 'audio'
    item.title = info.title
    item.options = {
      ...item.options,
      imageUrl: info.thumbnail || info.thumbnails?.at(-1)?.url || '',
      output: video.length
        ? previous
          ? item.options.output
          : force === 'audio'
            ? 'audio'
            : 'video'
        : 'audio',
      videoFormat: selectedVideo?.format_id || '',
      audioTrack:
        (
          selectedAudio ||
          bestAudioFor(
            info,
            (previous ? item.options.output : force) === 'audio' ? undefined : selectedVideo
          )
        )?.format_id || ''
    }
  }
  private async fetchOne(item: MixedEntry) {
    const request = {}
    this.fetchRequests.set(item, request)
    const current = () =>
      this.fetchRequests.get(item) === request &&
      item.status === 'fetching' &&
      this.items.includes(item)
    const requested = item.kind
    item.status = 'fetching'
    item.error = undefined
    this.changed()
    try {
      if (requested !== 'image' && isPlaylistUrl(item.sourceUrl) && this.dependencies.playlist) {
        const parent = item.sourceUrl
        const playlist = await this.dependencies.playlist(parent)
        if (!current()) {
          return
        }
        const seen = new Set(
          this.items.filter((row) => row.id !== item.id).map((row) => row.sourceUrl)
        )
        const urls = parseMixedUrls(
          playlist.entries.map((entry) => entry.url).join('\n'),
          seen
        ).urls
        if (!urls.length) {
          throw new Error('This playlist is empty, unavailable, or already included in the queue.')
        }
        item.sourceUrl = urls[0]
        item.pageUrl = parent
        this.append(
          ...urls.slice(1).map((url) => ({ ...this.entry(url), kind: requested, pageUrl: parent }))
        )
      }
      const guess = requested === 'auto' ? guessMediaKind(item.sourceUrl) : requested
      let images: ImageScan | undefined
      if (guess === 'image') {
        const refreshPage = item.pageUrl?.startsWith('https://commons.wikimedia.org/wiki/File:')
        const scan = await this.dependencies.images(
          refreshPage && item.pageUrl ? item.pageUrl : item.image?.url || item.sourceUrl
        )
        if (item.image && refreshPage) {
          const current = scan.images.find((image) => image.url === item.image?.url)
          if (!current) {
            throw new Error('The selected image is no longer available on its source page.')
          }
          images = { ...scan, images: [current] }
        } else {
          images = scan
        }
      } else {
        try {
          const info = await this.dependencies.videoInfo(item.sourceUrl)
          if (!current()) {
            return
          }
          this.setMedia(item, info, guess)
        } catch (error) {
          if (!current()) {
            return
          }
          if (guess !== 'auto') {
            throw error
          }
          if (
            !/unsupported URL|no video|no formats|did not expose|does not contain|unsupported media/i.test(
              error instanceof Error ? error.message : String(error)
            )
          ) {
            throw error
          }
          try {
            images = await this.dependencies.images(item.sourceUrl)
          } catch {
            throw error
          }
        }
      }
      if (!current()) {
        return
      }
      if (images) {
        if (!images.images.length) {
          throw new Error(
            'No images were readable in this page HTML. Use the browser extension to send images from the open page.'
          )
        }
        const first = images.images[0]
        const old = item.options
        item.image = first
        item.kind = 'image'
        item.title = first.title || first.url
        item.pageUrl = images.pageUrl
        item.options = {
          ...optionsForImage(first),
          imageOutput: old.imageOutput,
          folder: old.folder
        }
        if (images.images.length > 1) {
          this.importImages({ ...images, images: images.images.slice(1) })
        }
      }
      applyPasteHint(item)
      item.status = 'ready'
      item.progress = 0
    } catch (error) {
      if (current()) {
        item.status = 'failed'
        item.errorStage = 'fetch'
        const message = error instanceof Error ? error.message : String(error)
        item.error =
          /instagram/i.test(item.sourceUrl) && /content isn't available to everyone/i.test(message)
            ? `Instagram restricted access to this reel. Sign in to an Instagram account that can view it, connect the browser extension or configure browser cookies in Settings, then fetch again.

${message}`
            : message
      }
    }
    this.changed()
  }
  fetch(ids?: string[]) {
    this.fetchCursor = 0
    if (ids) {
      for (const item of this.items) {
        if (ids.includes(item.id) && editable.has(item.status)) {
          item.status = 'pending'
          item.error = undefined
          item.taskId = undefined
        }
      }
    }
    if (this.fetching) {
      return
    }
    this.fetching = true
    const worker = async () => {
      for (;;) {
        let item: MixedEntry | undefined
        while (this.fetchCursor < this.items.length) {
          const candidate = this.items[this.fetchCursor++]
          if (candidate.status === 'pending') {
            item = candidate
            break
          }
        }
        if (!item) {
          return
        }
        await this.fetchOne(item)
      }
    }
    void Promise.all([worker(), worker(), worker()]).finally(() => {
      this.fetching = false
      this.changed()
      if (this.items.some((item) => item.status === 'pending')) {
        this.fetch()
      }
    })
  }
  patch(id: string, patch: Partial<MixedOptions> & { kind?: MediaKind }) {
    const item = this.items.find((row) => row.id === id)
    if (!(item && editable.has(item.status))) {
      throw new Error('Wait for this item or prepare it again before changing options.')
    }
    if (patch.kind) {
      if (!['auto', 'video', 'audio', 'image'].includes(patch.kind)) {
        throw new Error('Unsupported media type.')
      }
      item.kind = patch.kind
      item.info = undefined
      item.image = undefined
      item.status = 'pending'
    }
    const options = { ...item.options, ...patch }
    if (patch.container !== undefined) {
      options.containerOverride = patch.container !== 'auto'
    }
    if (patch.audioOutput !== undefined && patch.audioOutputOverride === undefined) {
      options.audioOutputOverride = true
    }
    if (patch.videoFormat !== undefined) {
      options.maxShortEdge = undefined
      if (patch.audioTrack === undefined) {
        const video = videoFormats(item.info).find((f) => f.format_id === options.videoFormat)
        const audio = audioFormats(item.info).find((f) => f.format_id === options.audioTrack)
        if (
          options.audioTrack === item.options.videoFormat ||
          (video?.acodec && video.acodec !== 'none' && video.language === audio?.language)
        ) {
          options.audioTrack = bestAudioFor(item.info, video)?.format_id || ''
        }
      }
    }
    if (item.info || item.image) {
      if (
        options.output === 'video' &&
        options.container === 'webm' &&
        !supportsWebm(item, options)
      ) {
        if (patch.container === 'webm') {
          throw new Error(
            'WebM requires VP8, VP9 or AV1 video and Opus or Vorbis audio. Choose MP4 or MKV for this source.'
          )
        }
        options.container = 'auto'
      }
      validateMixedOptions(item, options)
    }
    item.options = options
    if (patch.start !== undefined || patch.end !== undefined) {
      item.pasteHint = undefined
      item.trimReview = undefined
      item.trimNotice = undefined
    }
    this.changed()
  }
  bulk(patch: BatchBulkOptions) {
    let changed = 0
    const errors: string[] = []
    for (const item of this.items) {
      if (!(item.selected && editable.has(item.status) && (item.info || item.image))) {
        continue
      }
      const options = { ...item.options }
      if (patch.imageWidth !== undefined) {
        const candidates = item.image
          ? [{ url: item.image.url, width: item.image.width }, ...item.image.variants]
          : item.info?.thumbnails || []
        const known = candidates
          .filter((candidate) => candidate.width)
          .sort((a, b) => (b.width || 0) - (a.width || 0))
        const limit = patch.imageWidth
        const chosen =
          limit === 0
            ? known[0]
            : known.find((candidate) => (candidate.width || 0) <= limit) || known.at(-1)
        if (chosen) {
          options.imageUrl = chosen.url
        }
      }
      if (patch.folder !== undefined) {
        options.folder = patch.folder
      }
      if (item.kind === 'image') {
        if (patch.imageOutput) {
          options.imageOutput = patch.imageOutput
        }
      } else {
        if (patch.output) {
          options.output = patch.output
        }
        if (options.output === 'video' && typeof patch.editorCompatible === 'boolean') {
          options.editorCompatible = patch.editorCompatible
        }
        if (patch.saveThumbnail !== undefined) {
          options.saveThumbnail = patch.saveThumbnail
        }
        if (patch.imageOutput) {
          options.imageOutput = patch.imageOutput
        }
        if (patch.height !== undefined && videoFormats(item.info).length) {
          options.videoFormat = bestVideoAt(item.info, patch.height)
          options.maxShortEdge = patch.height || undefined
          const video = videoFormats(item.info).find((f) => f.format_id === options.videoFormat)
          const audio = audioFormats(item.info).find((f) => f.format_id === options.audioTrack)
          if (
            options.audioTrack === item.options.videoFormat ||
            (video?.acodec && video.acodec !== 'none' && video.language === audio?.language)
          ) {
            options.audioTrack = bestAudioFor(item.info, video)?.format_id || ''
          }
        }
        if (patch.audioOutput) {
          options.audioOutput = patch.audioOutput
          options.audioOutputOverride = true
        }
        if (patch.audioOutputOverride !== undefined) {
          options.audioOutputOverride = patch.audioOutputOverride
        }
        if (patch.audioBitrate !== undefined) {
          options.audioBitrate = patch.audioBitrate
        }
        if (patch.container) {
          options.container = patch.container
          options.containerOverride = patch.container !== 'auto'
        }
      }
      try {
        if (
          options.output === 'video' &&
          options.container === 'webm' &&
          patch.container !== 'webm' &&
          !supportsWebm(item, options)
        ) {
          options.container = 'auto'
        }
        validateMixedOptions(item, options)
        item.options = options
        changed++
      } catch (error) {
        errors.push(`${item.title}: ${error instanceof Error ? error.message : error}`)
      }
    }
    this.changed()
    return { changed, errors }
  }
  select(ids: string[] | 'all' | 'none', selected = true) {
    for (const item of this.items) {
      if (ids === 'all' || ids === 'none' || ids.includes(item.id)) {
        item.selected = ids === 'none' ? false : selected
      }
    }
    this.changed()
  }
  async pauseItems(paused: boolean, ids?: string[]) {
    if (!ids) {
      this.paused = paused
    }
    const targets = this.items.filter((item) => (ids ? ids.includes(item.id) : true))
    for (const item of targets) {
      if (paused && ['queued', 'downloading'].includes(item.status)) {
        if (item.taskId && this.dependencies.pauseMedia) {
          await this.dependencies.pauseMedia(item.taskId)
          if (!isCancelled(item)) {
            item.status = 'paused'
          }
        } else if (!item.taskId) {
          item.status = 'paused'
        }
      } else if (!paused && item.status === 'paused') {
        if (item.taskId) {
          await this.dependencies.resumeMedia(item.taskId)
          if (!isCancelled(item)) {
            item.status = 'downloading'
          }
        } else {
          item.status = this.starting.has(item.id) ? 'downloading' : 'queued'
        }
      }
    }
    this.changed()
    this.tick()
    return { paused: this.paused }
  }
  start(ids?: string[]) {
    let queued = 0
    for (const item of this.items) {
      if (!(ids ? ids.includes(item.id) : item.selected)) {
        continue
      }
      if (item.status === 'paused' && !item.taskId) {
        item.status = this.starting.has(item.id) ? 'downloading' : 'queued'
        queued++
        continue
      }
      if (this.starting.has(item.id)) {
        continue
      }
      if (item.trimReview && item.options.output !== 'image') {
        continue
      }
      if (item.status === 'paused' && item.taskId) {
        item.status = 'downloading'
        void this.dependencies.resumeMedia(item.taskId).catch((error) => {
          if (isCancelled(item)) {
            return
          }
          item.status = 'failed'
          item.error = String(error)
          this.changed()
        })
        queued++
        continue
      }
      if (
        item.status !== 'completed' &&
        item.status !== 'ready' &&
        item.status !== 'cancelled' &&
        !(item.status === 'failed' && item.errorStage === 'download')
      ) {
        continue
      }
      try {
        validateMixedOptions(item, item.options)
        if (item.status === 'completed') {
          item.repeatNumber = (item.repeatNumber || 0) + 1
          item.thumbnailPath = undefined
        }
        item.status = 'queued'
        item.progress = 0
        item.processing = false
        item.error = undefined
        item.taskId = undefined
        queued++
      } catch (error) {
        item.error = error instanceof Error ? error.message : String(error)
      }
    }
    this.paused = false
    this.changed()
    this.tick()
    return { queued }
  }
  retry() {
    const fetch: string[] = [],
      download: string[] = []
    for (const item of this.items) {
      if (item.status === 'failed' && item.selected) {
        if (item.errorStage === 'fetch') {
          fetch.push(item.id)
        } else {
          download.push(item.id)
        }
      }
    }
    if (fetch.length) {
      this.fetch(fetch)
    }
    if (download.length) {
      this.start(download)
    }
    return { fetching: fetch.length, downloading: download.length }
  }
  async cancel(ids: string[]) {
    for (const item of this.items) {
      if (ids.includes(item.id)) {
        if (item.status === 'completed') {
          continue
        }
        const taskId = active.has(item.status) ? item.taskId : undefined
        item.status = 'cancelled'
        this.imageRequests.get(item.id)?.abort()
        this.changed()
        if (taskId) {
          await this.dependencies.cancelMedia(taskId)
        }
      }
    }
    this.changed()
  }
  async remove(ids: string[]) {
    const targets = new Set(ids)
    for (const item of this.items.filter((row) => targets.has(row.id))) {
      const taskId = active.has(item.status) ? item.taskId : undefined
      item.status = 'cancelled'
      this.imageRequests.get(item.id)?.abort()
      this.changed()
      if (taskId) {
        await this.dependencies.cancelMedia(taskId)
      }
      const index = this.items.indexOf(item)
      if (index >= 0) {
        this.items.splice(index, 1)
        if (index < this.fetchCursor) {
          this.fetchCursor--
        }
      }
    }
    this.changed()
  }
  createClips(id: string, value: unknown, start: boolean) {
    const source = this.items.find((row) => row.id === id)
    if (!(source?.info && source.kind !== 'image' && Array.isArray(value) && value.length)) {
      throw new Error('Fetch a video or audio source and add at least one clip.')
    }
    const clips = value.map((range: unknown, index: number) => {
      if (
        !range ||
        typeof range !== 'object' ||
        !('start' in range) ||
        !('end' in range) ||
        typeof range.start !== 'string' ||
        typeof range.end !== 'string' ||
        !range.start.trim() ||
        !range.end.trim()
      ) {
        throw new Error('Each clip needs a start and end time.')
      }
      const options = { ...source.options, start: range.start, end: range.end }
      validateMixedOptions(source, options)
      return {
        ...structuredClone(source),
        id: randomUUID(),
        clipNumber: index + 1,
        options,
        taskId: undefined,
        filePath: undefined,
        status: 'ready' as const,
        progress: 0,
        error: undefined,
        errorStage: undefined,
        selected: true
      }
    })
    this.append(...clips)
    this.changed()
    return start ? this.start(clips.map((clip) => clip.id)) : { created: clips.length }
  }
  clone(id: string) {
    const item = this.items.find((row) => row.id === id)
    if (!(item && (item.info || item.image))) {
      throw new Error('Fetch this item before duplicating it.')
    }
    this.append({
      ...structuredClone(item),
      id: randomUUID(),
      clipNumber: undefined,
      taskId: undefined,
      filePath: undefined,
      status: 'ready',
      progress: 0,
      error: undefined,
      selected: true
    })
    this.changed()
  }
  private readonly starting = new Set<string>()
  private async run(item: MixedEntry) {
    this.starting.add(item.id)
    item.status = 'downloading'
    item.progress = 0
    const isImage = item.options.output === 'image'
    const imageRequest = new AbortController()
    this.imageRequests.set(item.id, imageRequest)
    if (isImage) {
      this.activeImages++
    }
    try {
      if (isImage) {
        item.filePath = await this.dependencies.saveImage(
          structuredClone(item),
          async () => {
            while (!isCancelled(item) && (item.status === 'paused' || this.paused)) {
              await new Promise((resolve) => setTimeout(resolve, 100))
            }
            if (isCancelled(item)) {
              throw new Error('Removed from queue')
            }
          },
          (percent) => {
            if (!isCancelled(item) && item.progress !== percent) {
              item.progress = percent
              this.revision++
            }
          },
          imageRequest.signal
        )
        if (isCancelled(item)) {
          return
        }
        item.status = 'completed'
        item.progress = 100
      } else {
        if (item.options.saveThumbnail && !item.thumbnailPath) {
          item.thumbnailPath = await this.dependencies.saveImage(
            structuredClone(item),
            undefined,
            undefined,
            imageRequest.signal
          )
        }
        if (isCancelled(item)) {
          return
        }
        const id = await this.dependencies.startMedia(structuredClone(item))
        item.taskId = id
        if (!isCancelled(item) && (this.paused || isPaused(item)) && this.dependencies.pauseMedia) {
          await this.dependencies.pauseMedia(id)
          item.status = 'paused'
        }
        if (isCancelled(item)) {
          await this.dependencies.cancelMedia(id)
        }
      }
    } catch (error) {
      if (!isCancelled(item)) {
        item.status = 'failed'
        item.errorStage = 'download'
        item.error = error instanceof Error ? error.message : String(error)
      }
    } finally {
      this.starting.delete(item.id)
      this.imageRequests.delete(item.id)
      if (isImage) {
        this.activeImages--
      }
      this.changed()
    }
  }
  tick() {
    for (const item of this.items) {
      if (!(item.taskId && ['queued', 'downloading', 'paused'].includes(item.status))) {
        continue
      }
      const task = this.dependencies.mediaState(item.taskId)
      if (!task) {
        item.status = 'failed'
        item.errorStage = 'download'
        item.error = 'The queued task was removed. Retry to create a new task.'
        this.changed()
        continue
      }
      const processing = task.status === 'processing'
      if (item.progress !== task.progress || !!item.processing !== processing) {
        this.revision++
      }
      item.processing = processing
      item.progress = task.progress
      if (task.status === 'completed') {
        item.status = 'completed'
        item.filePath = task.path
        item.progress = 100
        this.changed()
      } else if (task.status === 'failed' || task.status === 'cancelled') {
        item.status = task.status
        item.error = task.error
        item.errorStage = 'download'
        this.changed()
      } else {
        const status = task.status === 'paused' ? 'paused' : 'downloading'
        if (item.status !== status) {
          this.revision++
        }
        item.status = status
      }
    }
    if (this.paused) {
      return
    }
    let available =
      this.concurrency - this.items.filter((item) => item.status === 'downloading').length
    for (const item of this.items) {
      if (available <= 0) {
        break
      }
      if (
        item.status !== 'queued' ||
        item.taskId ||
        (item.options.output === 'image' && this.activeImages > 0)
      ) {
        continue
      }
      available--
      void this.run(item)
    }
  }
  snapshot(page = 0, query = '', status = 'all'): BatchSnapshot {
    const counts: BatchSnapshot['counts'] = {
      pending: 0,
      fetching: 0,
      ready: 0,
      queued: 0,
      downloading: 0,
      paused: 0,
      completed: 0,
      failed: 0,
      cancelled: 0
    }
    for (const item of this.items) {
      counts[item.status]++
    }
    const filtered = this.items.filter(
      (item) =>
        (status === 'all' || item.status === status || item.kind === status) &&
        `${item.title} ${item.sourceUrl}`.toLowerCase().includes(query.toLowerCase())
    )
    filtered.sort((a, b) => (b.displayGroup || 0) - (a.displayGroup || 0))
    const pages = Math.max(1, Math.ceil(filtered.length / 20))
    const current = Math.max(0, Math.min(Number.isFinite(page) ? Math.floor(page) : 0, pages - 1))
    return {
      items: filtered.slice(current * 20, current * 20 + 20),
      page: current,
      pages,
      total: this.items.length,
      filtered: filtered.length,
      counts,
      selected: this.items.filter((item) => item.selected).length,
      downloadableSelected: this.items.filter(
        (item) =>
          item.selected &&
          (!item.trimReview || item.options.output === 'image') &&
          (item.status === 'ready' ||
            item.status === 'completed' ||
            item.status === 'cancelled' ||
            item.status === 'paused' ||
            (item.status === 'failed' && item.errorStage === 'download'))
      ).length,
      paused: this.paused,
      fetching: this.fetching,
      premiereEncoding: this.premiereEncoding,
      concurrency: this.concurrency
    }
  }
}
