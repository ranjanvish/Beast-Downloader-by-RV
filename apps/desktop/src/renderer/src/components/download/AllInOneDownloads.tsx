import {
  audioFormats,
  audioOutputs,
  type BatchBulkOptions,
  type BatchSnapshot,
  effectiveAudioOutput,
  type MixedBatchAction,
  type MixedEntry,
  type MixedOptions,
  mp3Bitrates,
  supportsAudioBitrate,
  supportsWebm,
  videoFormats
} from '@shared/mixed-download'
import { Link } from '@tanstack/react-router'
import {
  Brush,
  ChevronDown,
  CircleStop,
  ClipboardPaste,
  Copy,
  Download,
  FileUp,
  Film,
  Image as ImageIcon,
  Link2,
  ListChecks,
  ListX,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  X
} from 'lucide-react'
import { memo, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ItemPreview } from './workspace/ItemPreview'
import { trackLabel } from './workspace/mediaSize'
import { TrimRangeEditor } from './workspace/TrimRangeEditor'
import { useMediaSizes } from './workspace/useMediaSizes'
import { VerifiedSizes } from './workspace/VerifiedSizes'
import './workspace/workspace.css'
import { ipcEvents, ipcServices } from '../../lib/ipc'

function readableDuration(seconds: number) {
  const total = Math.max(0, Math.round(seconds)),
    hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60,
    secs = String(total % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`
}
const audioLanguages = new Intl.DisplayNames(['en'], { type: 'language' })
function advertisedAudioRate(track?: { abr?: number; tbr?: number; vcodec?: string }) {
  const rate = track?.abr || (track?.vcodec === 'none' ? track.tbr : undefined)
  return rate && rate > 0 && Number.isFinite(rate) ? rate : undefined
}
function sourceBitrate(track: { abr?: number; tbr?: number; vcodec?: string }) {
  const rate = advertisedAudioRate(track)
  return rate ? `${Number(rate.toFixed(3))} kbps` : 'Bitrate unavailable'
}
function audioLanguageLabel(code?: string) {
  if (!code || code === 'und') {
    return 'Source audio'
  }
  try {
    return audioLanguages.of(code) || code
  } catch {
    return code
  }
}
function BatchField({
  id,
  value,
  label,
  placeholder,
  commit
}: {
  id: string
  value: string
  label: string
  placeholder: string
  commit: (value: string) => Promise<boolean>
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <input
      aria-label={label}
      className="beast-field block w-full"
      id={id}
      onBlur={async () => {
        if (draft !== value && !(await commit(draft))) {
          setDraft(value)
        }
      }}
      onChange={(event) => setDraft(event.target.value)}
      placeholder={placeholder}
      value={draft}
    />
  )
}

function ClipBuilder({
  entry,
  command
}: {
  entry: MixedEntry
  relink?: (url: string) => void
  command: (action: MixedBatchAction, body?: Record<string, unknown>) => Promise<boolean>
}) {
  const [ranges, setRanges] = useState([{ id: crypto.randomUUID(), start: '', end: '' }])
  const [working, setWorking] = useState(false)
  const addClips = async (start: boolean, onlyId?: string) => {
    setWorking(true)
    const success = await command('createClips', {
      id: entry.id,
      ranges: ranges
        .filter((r) => !onlyId || r.id === onlyId)
        .map(({ start: from, end }) => ({
          start: from || '0',
          end: end || String(entry.info?.duration || '')
        })),
      start
    })
    if (success && !onlyId) {
      setRanges([{ id: crypto.randomUUID(), start: '', end: '' }])
    }
    setWorking(false)
  }
  return (
    <details className="rounded-xl border p-4" data-ui="clip-builder">
      <summary className="cursor-pointer font-semibold">Create multiple clips</summary>
      <p className="mt-2 text-muted-foreground text-sm">
        Set a start and end for each clip. Clips inherit this item's download settings.
      </p>
      <div className="mt-3 space-y-4">
        {ranges.map((range, index) => (
          <div className="quick-trim rounded-lg border p-2" key={range.id}>
            <div className="flex items-center justify-between">
              <strong>Clip {index + 1}</strong>
              <button
                className="rounded bg-primary px-2 py-1 text-primary-foreground text-xs"
                disabled={working}
                onClick={() => void addClips(true, range.id)}
                type="button"
              >
                <Download className="inline" size={13} /> Download clip
              </button>
              {ranges.length > 1 && (
                <button
                  onClick={() => setRanges(ranges.filter((item) => item.id !== range.id))}
                  type="button"
                >
                  Remove
                </button>
              )}
            </div>
            <TrimRangeEditor
              commit={async (patch) => {
                setRanges((current) =>
                  current.map((item) => (item.id === range.id ? { ...item, ...patch } : item))
                )
                return true
              }}
              entry={{
                ...entry,
                options: { ...entry.options, start: range.start, end: range.end }
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2 text-sm">
        <button
          className="rounded border px-3 py-2"
          onClick={() => setRanges([...ranges, { id: crypto.randomUUID(), start: '', end: '' }])}
          type="button"
        >
          Add clip
        </button>
        <button
          className="rounded border px-3 py-2"
          disabled={working}
          onClick={() => void addClips(false)}
          type="button"
        >
          Add clips to queue
        </button>
        <button
          className="rounded bg-primary px-3 py-2 text-primary-foreground"
          disabled={working}
          onClick={() => void addClips(true)}
          type="button"
        >
          Download all clips
        </button>
      </div>
    </details>
  )
}

export function BatchRow({
  relink,
  entry,
  premiereEncoding = true,
  command
}: {
  relink?: (url: string) => void
  entry: MixedEntry
  premiereEncoding?: boolean
  command: (action: MixedBatchAction, body?: Record<string, unknown>) => Promise<boolean>
}) {
  entry = useMediaSizes(entry)
  const { t } = useTranslation()
  const instagramAccessError =
    /^https?:\/\/(?:www\.)?instagram\.com\//i.test(entry.sourceUrl) &&
    /empty media response|login required|redirected to the login page|rate.limit.*anonymously/i.test(
      entry.error || ''
    )
  const [opened, setOpened] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [controlling, setControlling] = useState(false)
  const controlLock = useRef(false)
  const control = async (action: () => Promise<unknown>) => {
    if (controlLock.current) {
      return
    }
    controlLock.current = true
    setControlling(true)
    try {
      await action()
    } finally {
      controlLock.current = false
      setControlling(false)
    }
  }
  const editable = ['pending', 'ready', 'failed', 'cancelled', 'completed'].includes(entry.status)
  const pendingPatch = useRef<Promise<boolean>>(Promise.resolve(true))
  const patch = (value: Partial<MixedOptions>) => {
    const next = pendingPatch.current
      .catch(() => false)
      .then(() => command('patch', { id: entry.id, patch: value }))
    pendingPatch.current = next
    return next
  }
  const startPreviewDownload = async () => {
    if (await pendingPatch.current) {
      await command('start', { ids: [entry.id] })
    }
  }
  const videos = videoFormats(entry.info),
    audios = audioFormats(entry.info)
  const selectedAudio = audios.find((f) => f.format_id === entry.options.audioTrack)
  const originalBitrate = sourceBitrate(selectedAudio || {})
  const chosenAudioOutput = effectiveAudioOutput(entry.options, premiereEncoding)
  const audioCanBitrate = supportsAudioBitrate(chosenAudioOutput)
  const bitrateOptions = audioCanBitrate ? (
    <>
      <option value={0}>
        {t('batch.automaticBitrate', { defaultValue: 'Automatic' })} · {originalBitrate} source
      </option>
      {mp3Bitrates.map((rate) => (
        <option key={rate} value={rate}>
          {rate} kbps
        </option>
      ))}
    </>
  ) : (
    <option value={0}>
      {chosenAudioOutput === 'original' ? `Original · ${originalBitrate}` : 'Lossless'}
    </option>
  )
  const active = ['fetching', 'queued', 'downloading', 'paused'].includes(entry.status)
  const controlsLayout = (durationLabel?: string, editor?: ReactNode) => (
    <div className="quick-download-controls">
      <fieldset className="quick-quality has-dubbing" disabled={!editable}>
        {entry.options.output === 'video' && (
          <label>
            Resolution
            <select
              aria-label="Video resolution"
              className="beast-field"
              onChange={(e) => void patch({ videoFormat: e.target.value })}
              value={entry.options.videoFormat}
            >
              {videos.map((f) => (
                <option key={f.format_id} value={f.format_id}>
                  {f.width && f.height
                    ? `${f.width}×${f.height}`
                    : f.height
                      ? `${f.height}p`
                      : 'Source resolution'}{' '}
                  · {f.ext}
                  {f.fps ? ` · ${f.fps} fps` : ''} · {trackLabel(f, entry.info?.duration)}
                </option>
              ))}
            </select>
          </label>
        )}
        {entry.options.output === 'video' && (
          <label>
            {t('batch.quickAudio')}
            <select
              aria-label="Quick audio language and dubbing"
              className="beast-field"
              disabled={!audios.length}
              onChange={(e) => void patch({ audioTrack: e.target.value })}
              value={entry.options.audioTrack}
            >
              {!audios.length && <option value="">{t('batch.noAudioSource')}</option>}
              {audios.map((f) => (
                <option key={f.format_id} value={f.format_id}>
                  {audioLanguageLabel(f.language)} · {sourceBitrate(f)} · {f.format_note || f.ext} ·{' '}
                  {f.format_id} · {trackLabel(f, entry.info?.duration)}
                </option>
              ))}
            </select>
          </label>
        )}
        {entry.options.output === 'audio' && (
          <label>
            Source audio
            <select
              aria-label="Source audio"
              className="beast-field"
              onChange={(e) => void patch({ audioTrack: e.target.value })}
              value={entry.options.audioTrack}
            >
              {audios.map((f) => (
                <option key={f.format_id} value={f.format_id}>
                  {sourceBitrate(f)} · {f.ext} · Original · {audioLanguageLabel(f.language)} ·{' '}
                  {trackLabel(f, entry.info?.duration)}
                </option>
              ))}
            </select>
          </label>
        )}
        {entry.options.output === 'audio' && (
          <label>
            {audioCanBitrate && chosenAudioOutput === 'mp3'
              ? t('batch.mp3Bitrate', { defaultValue: 'MP3 bitrate' })
              : 'Bitrate'}
            <select
              aria-label="Quick audio bitrate"
              className="beast-field"
              disabled={!audioCanBitrate}
              onChange={(event) => void patch({ audioBitrate: Number(event.target.value) })}
              value={audioCanBitrate ? entry.options.audioBitrate : 0}
            >
              {bitrateOptions}
            </select>
          </label>
        )}
        {entry.options.output === 'image' && (
          <div>
            Image size
            <VerifiedSizes
              choose={(url) => void patch({ imageUrl: url })}
              media={
                entry.image || {
                  url: entry.info?.thumbnail || entry.options.imageUrl,
                  variants: entry.info?.thumbnails || []
                }
              }
              selected={entry.options.imageUrl}
            />
          </div>
        )}
        {entry.options.output === 'image' && (
          <label>
            Image format
            <select
              aria-label="Image format"
              className="beast-field"
              onChange={(e) =>
                void patch({ imageOutput: e.target.value as MixedOptions['imageOutput'] })
              }
              value={entry.options.imageOutput}
            >
              {['original', 'png', 'jpeg', 'webp'].map((format) => (
                <option key={format} value={format}>
                  {format.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        )}
      </fieldset>
      <div className="quick-row-actions">
        {durationLabel && (
          <div className="clip-duration">
            <span>Selected duration</span>
            <output aria-label="Selected duration">{durationLabel}</output>
          </div>
        )}
        {editable && (
          <button
            aria-busy={controlling}
            disabled={
              controlling ||
              Boolean(entry.trimReview && entry.options.output !== 'image') ||
              !['ready', 'failed', 'completed', 'cancelled'].includes(entry.status)
            }
            onClick={() => void control(startPreviewDownload)}
            type="button"
          >
            <Download size={15} /> Download
          </button>
        )}
        {['queued', 'downloading', 'paused'].includes(entry.status) && (
          <button
            aria-busy={controlling}
            disabled={controlling}
            onClick={() =>
              void control(() =>
                command('pause', { ids: [entry.id], paused: entry.status !== 'paused' })
              )
            }
            type="button"
          >
            {entry.status === 'paused' ? <Play size={15} /> : <Pause size={15} />}{' '}
            {entry.status === 'paused' ? 'Resume' : 'Pause'}
          </button>
        )}
      </div>
      {editor && (
        <fieldset className="quick-trim" disabled={!editable}>
          {editor}
        </fieldset>
      )}
    </div>
  )
  const previewControls = (seek?: (seconds: number) => void) => {
    if (entry.info && entry.options.output !== 'image') {
      return (
        <TrimRangeEditor
          commit={patch}
          entry={{
            ...entry,
            options: { ...entry.options, audioOutput: chosenAudioOutput }
          }}
          layout={controlsLayout}
          onPreviewTime={seek}
        />
      )
    }
    return entry.info || entry.image ? controlsLayout() : null
  }
  return (
    <article
      className="beast-media-card rounded-2xl border border-border bg-card p-4"
      data-media-kind={entry.kind}
      data-ui="media-card"
    >
      <button
        aria-label={`${t('batch.remove')}: ${entry.title}`}
        className="beast-row-remove"
        disabled={removing}
        onClick={async () => {
          setRemoving(true)
          try {
            await command('remove', { ids: [entry.id] })
          } finally {
            setRemoving(false)
          }
        }}
        title={t('batch.removeHint')}
        type="button"
      >
        <X aria-hidden="true" size={15} />
      </button>
      <details
        className="beast-item-details"
        data-ui="item-details"
        onToggle={(event) => {
          if (event.currentTarget.open) {
            setOpened(true)
          }
        }}
      >
        <summary
          aria-label={`${entry.title}: ${t('workspace.itemOptions')}`}
          className="beast-item-summary flex items-center gap-4"
        >
          <input
            aria-label={`Select ${entry.title}`}
            checked={entry.selected}
            className="shrink-0"
            onChange={(event) =>
              void command('select', { ids: [entry.id], selected: event.target.checked })
            }
            onClick={(event) => event.stopPropagation()}
            type="checkbox"
          />
          <ItemPreview
            commit={editable ? patch : undefined}
            controls={previewControls}
            entry={entry}
          />
          <div className="min-w-0 flex-1">
            <h3 className="line-clamp-2 font-semibold text-base" title={entry.title}>
              {entry.title}
              {entry.clipNumber ? ` - ${entry.clipNumber}` : ''}
            </h3>
            <p
              className="beast-row-url truncate text-muted-foreground text-xs"
              title={entry.sourceUrl}
            >
              {entry.sourceUrl}
              <button
                aria-label={t('batch.copyLink')}
                className="beast-copy-link"
                onClick={async (event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  try {
                    await ipcServices.app.copyLink(entry.sourceUrl)
                    setCopyStatus(t('batch.linkCopied'))
                  } catch {
                    setCopyStatus(t('batch.copyFailed'))
                  }
                }}
                title={t('batch.copyLink')}
                type="button"
              >
                <Copy size={13} />
                {copyStatus || t('batch.copyLink')}
              </button>
            </p>
            <div className="mt-1 flex flex-wrap gap-2 text-xs">
              <span className="uppercase">{entry.kind}</span>
              <strong className={`beast-status beast-status-${entry.status}`}>
                {entry.status}
              </strong>
              {entry.info?.duration ? <span>{readableDuration(entry.info.duration)}</span> : null}
              {entry.status === 'downloading' && entry.progress > 0 ? (
                <span>{Math.round(entry.progress)}%</span>
              ) : null}
            </div>
            {entry.status === 'downloading' && entry.progress > 0 && (
              <progress className="mt-2 h-1 w-full" max={100} value={entry.progress} />
            )}
            {entry.options.output !== 'image' && (entry.trimReview || entry.trimNotice) && (
              <p className="mt-1 text-xs" role="status">
                {entry.trimReview
                  ? 'Check clip timing: ' +
                    entry.trimReview +
                    ' · Set the trim or reset to full length.'
                  : entry.trimNotice}
              </p>
            )}
            {entry.error && (
              <p className="beast-row-extra mt-2 break-words text-destructive text-xs" role="alert">
                {instagramAccessError ? (
                  <>
                    {t('batch.instagramAccess', {
                      defaultValue:
                        'Instagram did not provide this Reel to the downloader. If it plays while signed in, connect that browser through the Beast extension or import Instagram cookies, then click Refresh. The post may also be restricted or unavailable.'
                    })}{' '}
                    <Link className="underline" search={{ tab: 'cookies' }} to="/settings">
                      {t('batch.connectBrowser', { defaultValue: 'Connect signed-in browser' })}
                    </Link>
                  </>
                ) : (
                  entry.error
                )}
              </p>
            )}
            {entry.filePath && (
              <p
                className="beast-row-extra mt-1 truncate text-muted-foreground text-xs"
                title={entry.filePath}
              >
                {entry.filePath}
              </p>
            )}
          </div>
          <div className="beast-card-tools">
            {entry.info && entry.options.output !== 'image' && (
              <button
                className="beast-card-action"
                disabled={!editable}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  void patch({ start: '', end: '' })
                }}
                type="button"
              >
                {t('workspace.reset')}
              </button>
            )}
            <button
              className="beast-card-action"
              disabled={active || refreshing}
              onClick={async (event) => {
                event.preventDefault()
                event.stopPropagation()
                setRefreshing(true)
                try {
                  await command('fetch', { ids: [entry.id] })
                } finally {
                  setRefreshing(false)
                }
              }}
              title={t('batch.refreshHint')}
              type="button"
            >
              <RotateCcw size={13} />
              {t('batch.refresh')}
            </button>
            {relink && (
              <button
                className="beast-card-action"
                disabled={controlling || removing}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  void control(async () => {
                    if (active && !(await command('cancel', { ids: [entry.id] }))) {
                      return
                    }
                    relink(entry.sourceUrl)
                  })
                }}
                title={t('batch.relinkHint')}
                type="button"
              >
                <Link2 size={13} />
                Relink
              </button>
            )}
          </div>
          <ChevronDown
            aria-hidden="true"
            className="beast-expand-icon h-5 w-5 shrink-0 text-muted-foreground"
          />
        </summary>
        {opened && (
          <div className="beast-item-options space-y-4" data-ui="item-options">
            {editable && !(entry.info || entry.image) && (
              <label className="block text-xs">
                Detect as{' '}
                <select
                  className="beast-field ml-2"
                  onChange={(event) =>
                    void command('patch', { id: entry.id, patch: { kind: event.target.value } })
                  }
                  value={entry.kind}
                >
                  {['auto', 'video', 'audio', 'image'].map((kind) => (
                    <option key={kind}>{kind}</option>
                  ))}
                </select>
              </label>
            )}
            {(entry.info || entry.image) && (
              <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" disabled={!editable}>
                {entry.kind === 'image' && entry.image ? (
                  <>
                    <div className="space-y-1 text-xs">
                      Image size
                      <VerifiedSizes
                        choose={(url) => {
                          if (editable) {
                            void patch({ imageUrl: url })
                          }
                        }}
                        media={entry.image}
                        selected={entry.options.imageUrl}
                      />
                    </div>
                    <label className="space-y-1 text-xs">
                      Image output
                      <select
                        aria-label="Image output"
                        className="beast-field block w-full"
                        onChange={(event) =>
                          patch({ imageOutput: event.target.value as MixedOptions['imageOutput'] })
                        }
                        value={entry.options.imageOutput}
                      >
                        {['original', 'png', 'jpeg', 'webp'].map((format) => (
                          <option key={format}>{format}</option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : (
                  <>
                    <label className="space-y-1 text-xs">
                      Save as
                      <select
                        aria-label="Media output"
                        className="beast-field block w-full"
                        onChange={(event) =>
                          patch({ output: event.target.value as 'video' | 'audio' | 'image' })
                        }
                        value={entry.options.output}
                      >
                        <option disabled={!videos.length} value="video">
                          Video
                        </option>
                        <option disabled={!audios.length} value="audio">
                          Audio only
                        </option>
                        <option disabled={!entry.options.imageUrl} value="image">
                          Thumbnail only
                        </option>
                      </select>
                    </label>
                    <div className="col-span-full grid gap-3 rounded-xl border p-3 sm:grid-cols-3">
                      <h4 className="col-span-full font-semibold">Thumbnail</h4>
                      <div className="space-y-1 text-xs">
                        Thumbnail size
                        <VerifiedSizes
                          choose={(url) => {
                            if (editable) {
                              void patch({ imageUrl: url })
                            }
                          }}
                          media={{
                            url: entry.info?.thumbnail || '',
                            variants: entry.info?.thumbnails || []
                          }}
                          selected={entry.options.imageUrl}
                        />
                      </div>
                      <label className="space-y-1 text-xs">
                        Thumbnail format
                        <select
                          aria-label="Thumbnail format"
                          className="beast-field block w-full"
                          onChange={(event) =>
                            patch({
                              imageOutput: event.target.value as MixedOptions['imageOutput']
                            })
                          }
                          value={entry.options.imageOutput}
                        >
                          {['original', 'png', 'jpeg', 'webp'].map((format) => (
                            <option key={format}>{format}</option>
                          ))}
                        </select>
                      </label>
                      {entry.options.output !== 'image' && (
                        <label className="text-xs">
                          <input
                            checked={Boolean(entry.options.saveThumbnail)}
                            disabled={!entry.options.imageUrl}
                            onChange={(event) => patch({ saveThumbnail: event.target.checked })}
                            type="checkbox"
                          />{' '}
                          Save thumbnail alongside media
                        </label>
                      )}
                    </div>
                    {entry.options.output === 'video' ? (
                      <div className="col-span-full grid gap-3 rounded-xl border p-3 sm:grid-cols-3">
                        <h4 className="col-span-full font-semibold">Video</h4>
                        <label className="space-y-1 text-xs">
                          Resolution
                          <select
                            aria-label="Video resolution"
                            className="beast-field block w-full"
                            onChange={(event) => patch({ videoFormat: event.target.value })}
                            value={entry.options.videoFormat}
                          >
                            {videos.map((f) => (
                              <option key={f.format_id} value={f.format_id}>
                                {f.width && f.height
                                  ? `${f.width}×${f.height}`
                                  : f.height
                                    ? `${f.height}p`
                                    : 'Original resolution'}{' '}
                                · {f.ext}
                                {f.fps ? ` · ${f.fps} fps` : ''} ·{' '}
                                {trackLabel(f, entry.info?.duration)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1 text-xs">
                          Container
                          <select
                            aria-label="Video container"
                            className="beast-field block w-full"
                            onChange={(event) =>
                              patch({ container: event.target.value as MixedOptions['container'] })
                            }
                            value={entry.options.container}
                          >
                            {['auto', 'mp4', 'mkv', 'webm'].map((format) => (
                              <option
                                disabled={format === 'webm' && !supportsWebm(entry)}
                                key={format}
                                value={format}
                              >
                                {format === 'webm' && !supportsWebm(entry)
                                  ? 'webm (incompatible source codecs)'
                                  : format === 'auto'
                                    ? `auto · ${premiereEncoding ? 'mp4' : 'original'}`
                                    : format}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    ) : entry.options.output === 'audio' ? (
                      <div className="col-span-full grid gap-3 rounded-xl border p-3 sm:grid-cols-3">
                        <h4 className="col-span-full font-semibold">Audio</h4>
                        <label className="space-y-1 text-xs">
                          Audio format
                          <select
                            aria-label="Audio format"
                            className="beast-field block w-full"
                            onChange={(event) =>
                              patch(
                                event.target.value === 'auto'
                                  ? { audioOutputOverride: false }
                                  : { audioOutput: event.target.value, audioOutputOverride: true }
                              )
                            }
                            value={
                              entry.options.audioOutputOverride ? entry.options.audioOutput : 'auto'
                            }
                          >
                            <option value="auto">
                              auto · {premiereEncoding ? 'mp3' : 'original'}
                            </option>
                            {audioOutputs.map((format) => (
                              <option key={format}>{format}</option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1 text-xs">
                          Bitrate
                          <select
                            aria-label="Audio bitrate"
                            className="beast-field block w-full"
                            disabled={!audioCanBitrate}
                            onChange={(event) =>
                              patch({ audioBitrate: Number(event.target.value) })
                            }
                            value={audioCanBitrate ? entry.options.audioBitrate : 0}
                          >
                            {bitrateOptions}
                          </select>
                        </label>

                        <label className="space-y-1 text-xs">
                          Audio language / track
                          <select
                            aria-label="Audio track"
                            className="beast-field block w-full"
                            disabled={!audios.length}
                            onChange={(event) => patch({ audioTrack: event.target.value })}
                            value={entry.options.audioTrack}
                          >
                            {!audios.length && <option value="">No advertised audio track</option>}
                            {audios.map((f) => (
                              <option key={f.format_id} value={f.format_id}>
                                {f.language || 'Source audio'} · {sourceBitrate(f)} · {f.ext} ·{' '}
                                {f.format_note || ''} · {f.format_id} ·{' '}
                                {trackLabel(f, entry.info?.duration)}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    ) : null}
                    {entry.options.output === 'video' && (
                      <div className="col-span-full grid gap-3 rounded-xl border p-3 sm:grid-cols-3">
                        <h4 className="col-span-full font-semibold">Audio</h4>
                        <label className="space-y-1 text-xs">
                          Audio language / track
                          <select
                            aria-label="Audio track"
                            className="beast-field block w-full"
                            disabled={!audios.length}
                            onChange={(event) => patch({ audioTrack: event.target.value })}
                            value={entry.options.audioTrack}
                          >
                            {!audios.length && <option value="">No advertised audio track</option>}
                            {audios.map((f) => (
                              <option key={f.format_id} value={f.format_id}>
                                {f.language || 'Source audio'} · {f.format_note || f.ext} ·{' '}
                                {f.format_id} · {trackLabel(f, entry.info?.duration)}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                    <TrimRangeEditor
                      commit={patch}
                      entry={{
                        ...entry,
                        options: {
                          ...entry.options,
                          audioOutput: chosenAudioOutput
                        }
                      }}
                    />
                  </>
                )}
                <label className="space-y-1 text-xs" htmlFor={`${entry.id}-folder`}>
                  Download folder
                  <BatchField
                    commit={(value) => patch({ folder: value })}
                    id={`${entry.id}-folder`}
                    label="Item download folder"
                    placeholder="Default download folder"
                    value={entry.options.folder}
                  />
                </label>
              </fieldset>
            )}
            {entry.info && entry.kind !== 'image' && (
              <ClipBuilder command={command} entry={entry} />
            )}
            <div className="flex flex-wrap gap-2 text-xs">
              {editable && (
                <button
                  className="rounded border px-3 py-1"
                  onClick={() => void command('fetch', { ids: [entry.id] })}
                  type="button"
                >
                  {t('batch.fetchOne', { defaultValue: 'Fetch / refresh' })}
                </button>
              )}
              {['ready', 'failed', 'paused', 'completed'].includes(entry.status) &&
                (entry.info || entry.image) && (
                  <button
                    className="rounded bg-primary px-3 py-1 text-primary-foreground"
                    onClick={() => void command('start', { ids: [entry.id] })}
                    type="button"
                  >
                    {t('batch.downloadOne', { defaultValue: 'Download this item' })}
                  </button>
                )}
              {(entry.info || entry.image) && (
                <button
                  className="rounded border px-3 py-1"
                  onClick={() => void command('clone', { id: entry.id })}
                  type="button"
                >
                  {t('batch.duplicate', { defaultValue: 'Duplicate with other settings' })}
                </button>
              )}
              {active && !(entry.kind === 'image' && entry.status === 'downloading') && (
                <button
                  className="rounded border px-3 py-1"
                  onClick={() => void command('cancel', { ids: [entry.id] })}
                  type="button"
                >
                  {t('batch.cancel', { defaultValue: 'Cancel / skip' })}
                </button>
              )}
              {!active && (
                <button
                  className="rounded border px-3 py-1"
                  onClick={() => void command('remove', { ids: [entry.id] })}
                  type="button"
                >
                  {t('batch.remove', { defaultValue: 'Remove from list' })}
                </button>
              )}
              {entry.filePath && (
                <button
                  className="rounded border px-3 py-1"
                  onClick={() => {
                    if (entry.filePath) {
                      void ipcServices.fs.openFileLocation(entry.filePath)
                    }
                  }}
                  type="button"
                >
                  {t('batch.showFile', { defaultValue: 'Show saved file' })}
                </button>
              )}
            </div>
          </div>
        )}
      </details>
      {previewControls()}
    </article>
  )
}

const QueueRow = memo(BatchRow)

export function AllInOneDownloads() {
  const { t } = useTranslation()
  const relinkRow = useCallback((url: string) => {
    setText(url)
    const field = document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Mixed media URLs"]'
    )
    field?.focus()
    field?.scrollIntoView({ block: 'center' })
  }, [])
  const bulkMenu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (bulkMenu.current?.open && !bulkMenu.current.contains(event.target as Node)) {
        bulkMenu.current.open = false
      }
    }
    const onEscapeKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && bulkMenu.current?.open) {
        bulkMenu.current.open = false
        bulkMenu.current.querySelector('summary')?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', onEscapeKey)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', onEscapeKey)
    }
  }, [])
  const [bulkTab, setBulkTab] = useState('Thumbnail')
  const [text, setText] = useState(''),
    [message, setMessage] = useState('')
  const [snapshot, setSnapshot] = useState<BatchSnapshot | null>(null)
  const [page, setPage] = useState(0),
    [query, setQuery] = useState(''),
    [filter, setFilter] = useState('all')
  const [busy, setBusy] = useState(false)
  const [height, setHeight] = useState(''),
    [audioOutput, setAudioOutput] = useState(''),
    [bitrate, setBitrate] = useState(''),
    [imageOutput, setImageOutput] = useState(''),
    [imageWidth, setImageWidth] = useState(''),
    [output, setOutput] = useState(''),
    [saveThumbnail, setSaveThumbnail] = useState(''),
    [folder, setFolder] = useState('')
  const viewKey = JSON.stringify([page, query, filter])
  const currentView = useRef(viewKey)
  currentView.current = viewKey
  const snapshotRequest = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++snapshotRequest.current
    const result = await ipcServices.batch.snapshot(page, query, filter)
    if (currentView.current === viewKey && request === snapshotRequest.current) {
      setSnapshot(result)
    }
  }, [page, query, filter, viewKey])
  useEffect(() => {
    let current = true
    let loading = false
    let token = ''
    const load = async () => {
      if (loading || document.hidden) {
        return
      }
      loading = true
      try {
        const request = ++snapshotRequest.current
        const result = await ipcServices.batch.changes(page, query, filter, token)
        if (current && result && request === snapshotRequest.current) {
          token = result.token
          setSnapshot(result.snapshot)
        }
      } catch (error) {
        if (current) {
          setMessage(error instanceof Error ? error.message : String(error))
        }
      } finally {
        loading = false
      }
    }
    document.addEventListener('visibilitychange', load)
    void load()
    const timer = setInterval(() => void load(), 1000)
    return () => {
      current = false
      document.removeEventListener('visibilitychange', load)
      clearInterval(timer)
    }
  }, [page, query, filter])
  const command = useCallback(
    async (action: MixedBatchAction, body: Record<string, unknown> = {}) => {
      setBusy(true)
      try {
        const result = (await ipcServices.batch.execute(action, body)) as {
          queued?: number
          changed?: number
          errors?: string[]
        }
        if (result.queued !== undefined) {
          setMessage(`${result.queued} items queued. Pending links must be fetched first.`)
        } else if (result.changed !== undefined) {
          setMessage(
            `${result.changed} items updated.${result.errors?.length ? ` ${result.errors.length} could not use these settings: ${result.errors[0]}` : ''}`
          )
        }
        await refresh()
        return true
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error))
        return false
      } finally {
        setBusy(false)
      }
    },
    [refresh]
  )
  useEffect(() => {
    const receive = async () => {
      try {
        const scan = await ipcServices.images.consumeImported()
        if (scan) {
          await ipcServices.batch.execute('importImages', { scan })
          setPage(0)
          setQuery('')
          setFilter('all')
          await refresh()
          setMessage('Browser images added to the same download list.')
        }
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error))
      }
    }
    void receive()
    const subscription = ipcEvents.on('beast:images-imported', () => void receive())
    return () => ipcEvents.removeListener('beast:images-imported', subscription)
  }, [refresh])
  const fetchQueue = useRef(Promise.resolve())
  const fetchLinks = (input = text) => {
    const task = fetchQueue.current.then(async () => {
      setBusy(true)
      try {
        if (input.trim()) {
          const result = (await ipcServices.batch.execute('add', { text: input })) as {
            added: number
            duplicates: number
            invalid: string[]
          }
          if (result.added > 0) {
            setPage(0)
            setQuery('')
            setFilter('all')
          }
          setMessage(
            `${result.added} added · ${result.duplicates} duplicates skipped · ${result.invalid.length} invalid links.`
          )
          setText((current) => (current === input ? result.invalid.join('\n') : current))
        }
        await ipcServices.batch.execute('fetch')
        await refresh()
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error))
      } finally {
        setBusy(false)
      }
    })
    fetchQueue.current = task.catch(() => {})
    return task
  }
  const clipboardFetch = async () => {
    try {
      const value = await ipcServices.app.readPasteText()
      if (!value.trim()) {
        setMessage(t('batch.clipboardEmpty'))
        return
      }
      await fetchLinks(value)
    } catch {
      setMessage(t('batch.clipboardDenied'))
    }
  }
  const applyBulk = () => {
    const patch: BatchBulkOptions = {}
    if (height !== '') {
      patch.height = Number(height)
    }
    if (output) {
      patch.output = output as 'video' | 'audio' | 'image'
    }
    if (saveThumbnail !== '') {
      patch.saveThumbnail = saveThumbnail === 'yes'
    }
    if (imageWidth !== '') {
      patch.imageWidth = Number(imageWidth)
    }
    if (audioOutput) {
      if (audioOutput === 'auto') {
        patch.audioOutputOverride = false
      } else {
        patch.audioOutput = audioOutput
      }
    }
    if (bitrate !== '') {
      patch.audioBitrate = Number(bitrate)
    }
    if (imageOutput) {
      patch.imageOutput = imageOutput as MixedOptions['imageOutput']
    }
    if (folder) {
      patch.folder = folder
    }
    void command('bulk', { patch })
  }
  return (
    <section
      aria-label="All-in-one downloader"
      className="beast-workspace space-y-5 px-6 pt-2 pb-6"
      onPaste={(event) => {
        const target = event.target as HTMLElement
        if (
          target.closest('input,textarea,[contenteditable="true"]') &&
          target.getAttribute('aria-label') !== 'Mixed media URLs'
        ) {
          return
        }
        const pasted = event.clipboardData.getData('text/plain')
        if (!/https?\\?:\/\//i.test(pasted)) {
          return
        }
        event.preventDefault()
        if (target instanceof HTMLTextAreaElement) {
          const combined =
            target.value.slice(0, target.selectionStart) +
            pasted +
            target.value.slice(target.selectionEnd)
          setText(combined)
          void fetchLinks(combined)
        } else {
          void fetchLinks(pasted)
        }
      }}
    >
      <div className="queue-link-box">
        <button
          className="queue-clipboard-button"
          onClick={() => void clipboardFetch()}
          type="button"
        >
          <ClipboardPaste aria-hidden="true" size={16} />
          {t('batch.clipboardFetch')}
        </button>
        <textarea
          aria-label="Mixed media URLs"
          className="beast-field w-full resize-y"
          onChange={(event) => setText(event.target.value)}
          placeholder={
            'Paste links or a numbered clip list. Optional trim: 00:03–00:15, first 10s, or last 10s.'
          }
          rows={8}
          value={text}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2" data-ui="queue-actions">
        <button
          className="rounded-lg bg-primary px-4 py-2 text-primary-foreground"
          disabled={busy}
          onClick={() => void fetchLinks()}
          type="button"
        >
          <Link2 aria-hidden="true" />
          {t('batch.compact.fetch', { defaultValue: 'Fetch links' })}
        </button>
        <button
          className="rounded-lg bg-primary px-4 py-2 text-primary-foreground"
          disabled={busy || !snapshot?.downloadableSelected}
          onClick={() => void command('start')}
          type="button"
        >
          <Download aria-hidden="true" />
          {t('batch.compact.download', { defaultValue: 'Download' })} (
          {snapshot?.downloadableSelected || 0})
        </button>
        <details className="queue-bulk-menu" data-ui="bulk-settings" ref={bulkMenu}>
          <summary className="queue-bulk-trigger">
            <Settings2 aria-hidden="true" size={15} />
            {t('batch.bulkShort')}
            <ChevronDown aria-hidden="true" size={13} />
          </summary>
          <section aria-label={t('batch.bulk')} className="queue-bulk-panel">
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="text-xs">
                Media output
                <select
                  className="beast-field mt-1 block w-full"
                  onChange={(e) => setOutput(e.target.value)}
                  value={output}
                >
                  <option value="">Keep each type</option>
                  <option value="video">Video where available</option>
                  <option value="audio">Audio only where available</option>
                  <option value="image">Images / thumbnails only</option>
                </select>
              </label>
              <label className="text-xs">
                Folder for selected items
                <div className="mt-1 flex gap-2">
                  <input
                    className="beast-field min-w-0 flex-1"
                    onChange={(e) => setFolder(e.target.value)}
                    placeholder="Leave folders unchanged"
                    value={folder}
                  />
                  <button
                    className="rounded border px-2"
                    onClick={async () => {
                      const picked = await ipcServices.fs.selectDirectory()
                      if (picked) {
                        setFolder(picked)
                      }
                    }}
                    type="button"
                  >
                    Browse
                  </button>
                </div>
              </label>
            </div>
            <fieldset aria-label="Bulk settings category" className="bulk-switch">
              {[
                { name: 'Thumbnail', icon: ImageIcon },
                { name: 'Video', icon: Film },
                { name: 'Audio', icon: Music2 }
              ].map(({ name, icon: Icon }) => (
                <button
                  aria-pressed={bulkTab === name}
                  key={name}
                  onClick={() => setBulkTab(name)}
                  type="button"
                >
                  <Icon aria-hidden="true" size={15} />
                  {name}
                </button>
              ))}
            </fieldset>
            {bulkTab === 'Thumbnail' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-xs">
                  Save thumbnail alongside video / audio
                  <select
                    className="beast-field mt-1 block w-full"
                    onChange={(e) => setSaveThumbnail(e.target.value)}
                    value={saveThumbnail}
                  >
                    <option value="">Keep each choice</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                </label>
                <label className="text-xs">
                  Maximum image width
                  <select
                    className="beast-field mt-1 block w-full"
                    onChange={(e) => setImageWidth(e.target.value)}
                    value={imageWidth}
                  >
                    <option value="">Keep each size</option>
                    <option value="0">Largest advertised</option>
                    {[320, 640, 1280, 1920, 3840].map((width) => (
                      <option key={width} value={width}>
                        {width}px
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  Image format
                  <select
                    className="beast-field mt-1 block w-full"
                    onChange={(e) => setImageOutput(e.target.value)}
                    value={imageOutput}
                  >
                    <option value="">Keep each image format</option>
                    {['original', 'png', 'jpeg', 'webp'].map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {bulkTab === 'Video' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-xs">
                  Maximum video height
                  <select
                    className="beast-field mt-1 block w-full"
                    onChange={(e) => setHeight(e.target.value)}
                    value={height}
                  >
                    <option value="">Keep each resolution</option>
                    {[0, 240, 360, 480, 540, 720, 1080, 1440, 2160, 4320].map((h) => (
                      <option key={h} value={h}>
                        {h ? `${h}p` : 'Highest source quality'}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {bulkTab === 'Audio' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-xs">
                  Audio format
                  <select
                    className="beast-field mt-1 block w-full"
                    onChange={(e) => setAudioOutput(e.target.value)}
                    value={audioOutput}
                  >
                    <option value="">Keep each format</option>
                    <option value="auto">
                      auto · {snapshot?.premiereEncoding ? 'mp3' : 'original'}
                    </option>
                    {audioOutputs.map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  Audio bitrate
                  <select
                    className="beast-field mt-1 block w-full"
                    disabled={Boolean(
                      audioOutput &&
                        !supportsAudioBitrate(
                          audioOutput === 'auto'
                            ? snapshot?.premiereEncoding
                              ? 'mp3'
                              : 'original'
                            : audioOutput
                        )
                    )}
                    onChange={(e) => setBitrate(e.target.value)}
                    value={bitrate}
                  >
                    <option value="">Keep each bitrate</option>
                    {[0, ...mp3Bitrates].map((b) => (
                      <option key={b} value={b}>
                        {b ? `${b} kbps` : 'Automatic'}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <p className="mt-2 text-muted-foreground text-xs">
              Resolution uses the best advertised source at or below the chosen height, or the
              smallest source if none is lower. Images are never enlarged. Review each row before
              downloading.
            </p>
            <button
              className="mt-3 rounded-lg bg-primary px-4 py-2 text-primary-foreground text-sm"
              disabled={busy}
              onClick={applyBulk}
              type="button"
            >
              {t('batch.apply', { defaultValue: 'Apply to selected' })}
            </button>
          </section>
        </details>
        <button
          className="rounded-lg border px-3 py-2 text-sm"
          onClick={() => void command('pause', { paused: !snapshot?.paused })}
          type="button"
        >
          {snapshot?.paused ? <Play /> : <Pause />}
          {snapshot?.paused ? 'Resume' : 'Pause'}
        </button>
        <label className="cursor-pointer rounded-lg border px-3 py-2 text-sm">
          <FileUp aria-hidden="true" />
          {t('batch.compact.importText', { defaultValue: 'Import .txt' })}
          <input
            accept=".txt,text/plain"
            aria-label="Import URL text file"
            className="sr-only"
            onChange={async (event) => {
              const file = event.target.files?.[0]
              if (file) {
                if (file.size > 2_000_000) {
                  setMessage('Import smaller text chunks; you can append them to the same queue.')
                } else {
                  setText(await file.text())
                }
              }
            }}
            type="file"
          />
        </label>
        <button
          className="rounded-lg border px-3 py-2 text-sm"
          disabled={busy}
          onClick={() => void command('select', { ids: 'all' })}
          type="button"
        >
          <ListChecks aria-hidden="true" />
          {t('batch.compact.selectAll', { defaultValue: 'Select all' })}
        </button>
        <button
          className="rounded-lg border px-3 py-2 text-sm"
          disabled={busy}
          onClick={() => void command('select', { ids: 'none' })}
          type="button"
        >
          <ListX aria-hidden="true" />
          {t('batch.compact.selectNone', { defaultValue: 'Deselect' })}
        </button>

        <button
          className="rounded-lg border px-3 py-2 text-sm"
          disabled={!snapshot?.counts.failed}
          onClick={() => void command('retry')}
          type="button"
        >
          <RotateCcw aria-hidden="true" />
          {t('batch.compact.retry', { defaultValue: 'Retry failed' })}
        </button>
        <button
          className="queue-stop-button rounded-lg border px-3 py-2 text-sm"
          disabled={!snapshot?.selected}
          onClick={() => void command('cancel')}
          title="Stops selected queued and media jobs. An image already being written finishes safely."
          type="button"
        >
          <CircleStop aria-hidden="true" />
          {t('batch.compact.cancelSelected', { defaultValue: 'Cancel selected' })}
        </button>
        <button
          className="queue-clear-button rounded-lg border px-3 py-2 text-sm"
          disabled={!(snapshot && snapshot.counts.completed + snapshot.counts.cancelled)}
          onClick={() => void command('remove', { finished: true })}
          title={t('batch.clearHint')}
          type="button"
        >
          <Brush aria-hidden="true" />
          {t('batch.compact.clearFinished', { defaultValue: 'Clear finished' })}
        </button>
      </div>

      <p className="break-words text-sm" role="status">
        {message}
      </p>
      {snapshot?.storageError && (
        <p className="text-destructive text-sm" role="alert">
          {snapshot.storageError}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]" data-ui="queue-filters">
        <input
          aria-label="Search batch"
          className="beast-field min-w-0 flex-1"
          onChange={(e) => {
            setQuery(e.target.value)
            setPage(0)
          }}
          placeholder="Search title or URL"
          value={query}
        />
        <select
          aria-label="Filter batch"
          className="beast-field"
          onChange={(e) => {
            setFilter(e.target.value)
            setPage(0)
          }}
          value={filter}
        >
          {[
            'all',
            'image',
            'audio',
            'video',
            'pending',
            'fetching',
            'ready',
            'queued',
            'downloading',
            'paused',
            'completed',
            'failed',
            'cancelled'
          ].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </div>
      <div className="queue-summary">
        <strong>{snapshot?.total || 0} total</strong>
        <span>{snapshot?.counts.ready || 0} ready</span>
        <span>
          {(snapshot?.counts.downloading || 0) + (snapshot?.counts.queued || 0)} active / queued
        </span>
        <span>{snapshot?.counts.completed || 0} completed</span>
        <span>{snapshot?.counts.failed || 0} failed</span>
        {snapshot?.fetching && <strong>Fetching…</strong>}
        {snapshot?.paused && <strong>Downloads paused. Resume to continue.</strong>}
        <label className="queue-encoding" title={t('batch.encodingHint')}>
          <input
            aria-checked={snapshot?.premiereEncoding ?? true}
            checked={snapshot?.premiereEncoding ?? true}
            disabled={!snapshot}
            onChange={(event) =>
              void command('premiereEncoding', { enabled: event.target.checked })
            }
            role="switch"
            type="checkbox"
          />
          <span aria-hidden="true" className="encoding-track" />
          {t('batch.premiereEncoding')}
        </label>
        <details className="queue-settings">
          <summary>
            <Settings2 aria-hidden="true" size={15} />
            {t('batch.queueSettings')}
          </summary>
          <div>
            <p>{t('batch.concurrentHelp')}</p>
            <label>
              {t('batch.simultaneousDownloads')}{' '}
              <select
                className="beast-field ml-1"
                onChange={(e) => void command('concurrency', { count: Number(e.target.value) })}
                value={snapshot?.concurrency || 3}
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
        </details>
      </div>
      <div className="space-y-3">
        {snapshot?.items.map((entry) => (
          <QueueRow
            command={command}
            entry={entry}
            key={entry.id}
            premiereEncoding={snapshot.premiereEncoding ?? true}
            relink={relinkRow}
          />
        ))}
      </div>
      {!snapshot?.total && (
        <p className="rounded-xl border border-dashed p-6 text-muted-foreground text-sm">
          {t('batch.empty', {
            defaultValue:
              'Add a few links or a large mixed batch. Your choices and results are saved automatically.'
          })}
        </p>
      )}
      {!!snapshot?.total && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <button
            disabled={!snapshot.page}
            onClick={() => setPage(Math.max(0, (snapshot?.page || 0) - 1))}
            type="button"
          >
            Previous
          </button>
          <span>
            {snapshot.filtered} matching · page {snapshot.page + 1} / {snapshot.pages}
          </span>
          <button
            disabled={snapshot.page + 1 >= snapshot.pages}
            onClick={() => setPage(snapshot.page + 1)}
            type="button"
          >
            Next
          </button>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Large batches are queued in this same workspace. Image writes run one at a time alongside
        media jobs. Browser-only or signed-in pages can send selected images here from the
        extension. Clearing rows never deletes saved files.
      </p>
    </section>
  )
}
