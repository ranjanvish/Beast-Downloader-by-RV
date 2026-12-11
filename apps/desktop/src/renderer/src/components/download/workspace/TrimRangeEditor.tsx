import {
  audioFormats,
  formatClipTime,
  type MixedEntry,
  type MixedOptions,
  parseClipTime,
  videoFormats
} from '@shared/mixed-download'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { bytesLabel, trackBytes } from './mediaSize'

/** Both editing methods submit the same atomic range to the existing queue validator. */
export function TrimRangeEditor({
  entry,
  commit,
  onPreviewTime,
  layout
}: {
  entry: MixedEntry
  layout?: (durationLabel: string, editor: ReactNode) => ReactNode
  onPreviewTime?: (seconds: number) => void
  commit: (patch: Partial<MixedOptions>) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const duration = entry.info?.duration || 0
  const [start, setStart] = useState(entry.options.start)
  const [end, setEnd] = useState(entry.options.end)
  const [error, setError] = useState(false)
  useEffect(() => {
    setStart(entry.options.start)
    setEnd(entry.options.end)
    setError(false)
  }, [entry.options.start, entry.options.end])
  const from = start ? parseClipTime(start) : 0
  const to = end ? parseClipTime(end) : duration
  const valid =
    Number.isFinite(from) &&
    from >= 0 &&
    (!end || (Number.isFinite(to) && to > from)) &&
    (!duration || (from < duration && to <= duration))
  const video = videoFormats(entry.info).find((f) => f.format_id === entry.options.videoFormat)
  const audio = audioFormats(entry.info).find((f) => f.format_id === entry.options.audioTrack)
  const audioOnly = entry.options.output === 'audio'
  const videoBytes = trackBytes(video, duration)
  const audioBytes = trackBytes(audio, duration)
  const sourceBytes =
    video?.acodec === 'none' ? (videoBytes && audioBytes ? videoBytes + audioBytes : 0) : videoBytes
  const startMs = Math.round(from * 1000)
  const endMs = Math.round(to * 1000)
  const maxMs = Math.floor(duration * 1000 + 1e-7)
  const seconds = (endMs - startMs) / 1000
  const durationLabel = valid && seconds > 0 ? formatClipTime(seconds) : '—'
  const estimate = audioOnly
    ? entry.options.audioOutput === 'original'
      ? duration
        ? (audioBytes * seconds) / duration
        : 0
      : ['wav', 'flac'].includes(entry.options.audioOutput)
        ? 0
        : entry.options.audioBitrate * 125 * seconds
    : duration
      ? (sourceBytes * seconds) / duration
      : 0
  const save = async () => {
    if (!valid) {
      setStart(entry.options.start)
      setEnd(entry.options.end)
      setError(true)
      return
    }
    const saved = await commit({ start, end })
    if (!saved) {
      setStart(entry.options.start)
      setEnd(entry.options.end)
    }
    setError(!saved)
  }
  const editor = (
    <div className="beast-trim sm:col-span-2 lg:col-span-3" data-ui="trim-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold text-sm">{t('workspace.trim')}</h4>
        <span className="text-muted-foreground text-xs">
          {valid && to > from
            ? `${formatClipTime(to - from)} ${t('workspace.selected')}`
            : t('workspace.fullLength')}
        </span>
      </div>
      {valid && entry.options.output !== 'image' && (
        <small>
          {estimate > 0
            ? `Estimated clip size · ${bytesLabel(estimate, true)}`
            : 'Clip size available after export'}
        </small>
      )}
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <label className="space-y-2 text-xs">
          {t('workspace.start')}
          <input
            aria-label="Start time"
            className="beast-field font-mono"
            onBlur={() => void save()}
            onChange={(e) => {
              setStart(e.target.value)
              setError(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void save()
              }
            }}
            placeholder="00:00:00.000"
            value={start}
          />
          {maxMs > 0 && (
            <input
              aria-label="Trim start slider"
              aria-valuetext={formatClipTime(Number.isFinite(from) ? from : 0)}
              className="beast-range"
              max={maxMs}
              min={0}
              onChange={(e) => {
                const value =
                  Math.min(
                    Number(e.target.value),
                    Math.max(0, (Number.isFinite(endMs) ? Math.min(maxMs, endMs) : maxMs) - 1)
                  ) / 1000
                setStart(formatClipTime(value))
                onPreviewTime?.(value)
                setError(false)
              }}
              onKeyUp={() => void save()}
              onPointerUp={() => void save()}
              step={1}
              type="range"
              value={Number.isFinite(startMs) ? startMs : 0}
            />
          )}
        </label>
        <label className="space-y-2 text-xs">
          {t('workspace.end')}
          <input
            aria-label="End time"
            className="beast-field font-mono"
            onBlur={() => void save()}
            onChange={(e) => {
              setEnd(e.target.value)
              setError(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void save()
              }
            }}
            placeholder={t('workspace.fullLength')}
            value={end}
          />
          {maxMs > 0 && (
            <input
              aria-label="Trim end slider"
              aria-valuetext={formatClipTime(Number.isFinite(to) ? to : duration)}
              className="beast-range"
              max={maxMs}
              min={0}
              onChange={(e) => {
                const value =
                  Math.max(
                    Number(e.target.value),
                    Math.min(maxMs, (Number.isFinite(startMs) ? startMs : 0) + 1)
                  ) / 1000
                setEnd(formatClipTime(value))
                onPreviewTime?.(value)
                setError(false)
              }}
              onKeyUp={() => void save()}
              onPointerUp={() => void save()}
              step={1}
              type="range"
              value={Number.isFinite(endMs) ? Math.min(maxMs, endMs) : maxMs}
            />
          )}
        </label>
      </div>
      {duration > 0 && valid && (
        <div aria-hidden="true" className="beast-trim-track">
          <span
            style={{
              left: `${(from / duration) * 100}%`,
              width: `${((to - from) / duration) * 100}%`
            }}
          />
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span
          className={error || !valid ? 'text-destructive' : 'text-muted-foreground'}
          role={error || !valid ? 'alert' : undefined}
        >
          {error || !valid
            ? t('workspace.invalidRange')
            : duration > 0
              ? t('workspace.timeHint')
              : t('workspace.durationUnknown')}
        </span>
        <button
          className="rounded-lg border px-3 py-1"
          onClick={async () => {
            if (await commit({ start: '', end: '' })) {
              setStart('')
              setEnd('')
              setError(false)
            }
          }}
          type="button"
        >
          {t('workspace.reset')}
        </button>
      </div>
    </div>
  )
  return layout ? layout(durationLabel, editor) : editor
}
