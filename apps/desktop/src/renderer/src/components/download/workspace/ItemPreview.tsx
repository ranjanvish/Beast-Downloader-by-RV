import { markClipBoundary } from '@shared/clip-markers'
import { type MixedEntry, type MixedOptions, parseClipTime } from '@shared/mixed-download'
import { AudioLines, ImageIcon, Play, RotateCcw } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ipcServices } from '../../../lib/ipc'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '../../ui/dialog'

import { DownloadProgress } from './DownloadProgress'
import { type PreviewQuality, PreviewTimeline } from './PreviewTimeline'
import {
  cancelWarmPreview,
  preparePreview,
  previewForeground,
  warmPreview
} from './previewPreparation'

const posters = new Map<string, Promise<string>>()
let posterQueue = Promise.resolve()
function loadPoster(url: string): Promise<string> {
  const cached = posters.get(url)
  if (cached) {
    return cached
  }
  const next = posterQueue
    .catch(() => {})
    .then(async () => {
      const value = await ipcServices.images.preview(url)
      if (!value) {
        throw new Error('No thumbnail available')
      }
      return value
    })
  posterQueue = next.then(
    () => {},
    () => {}
  )
  if (posters.size >= 100) {
    posters.delete(posters.keys().next().value || '')
  }
  posters.set(url, next)
  next.catch(() => posters.delete(url))
  return next
}

export function ItemPreview({
  entry,
  commit,
  controls
}: {
  entry: MixedEntry
  commit?: (patch: Partial<MixedOptions>) => Promise<boolean>
  controls?: (seek: (seconds: number) => void) => ReactNode
}) {
  const { t } = useTranslation()
  const editingSource = Boolean(controls)
  const tile = useRef<HTMLButtonElement>(null)
  const hasInfo = Boolean(entry.info)
  useEffect(() => {
    if (entry.kind === 'image' || !hasInfo || !tile.current) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new IntersectionObserver(([event]) => {
      clearTimeout(timer)
      if (event.isIntersecting) {
        timer = setTimeout(() => warmPreview(entry.id, editingSource), 500)
      } else {
        cancelWarmPreview(entry.id, editingSource)
      }
    })
    observer.observe(tile.current)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      cancelWarmPreview(entry.id, editingSource)
    }
  }, [entry.id, entry.kind, hasInfo, editingSource])
  const [poster, setPoster] = useState<string>()
  const [failedLocalPoster, setFailedLocalPoster] = useState<string>()
  const localPoster =
    entry.kind === 'image' && entry.filePath ? `batch-media://${entry.id}/saved` : undefined
  const showLocalPoster = localPoster && failedLocalPoster !== localPoster
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const recovered = useRef(false)
  const [media, setMedia] = useState<{
    src: string
    kind: string
    audioSrc?: string
    qualities?: PreviewQuality[]
    qualityId?: string
  }>()
  const restore = useRef<
    { time: number; paused: boolean; rate: number; volume: number; muted: boolean } | undefined
  >(undefined)
  const changeQuality = (quality: PreviewQuality) => {
    const current = video.current
    if (!current || quality.id === media?.qualityId) {
      return
    }
    restore.current = {
      time: current.currentTime,
      paused: current.paused,
      rate: current.playbackRate,
      volume: current.volume,
      muted: current.muted
    }
    current.pause()
    audio.current?.pause()
    setMedia(
      (previous) =>
        previous && {
          ...previous,
          src: quality.src,
          audioSrc: quality.audioSrc,
          qualityId: quality.id
        }
    )
  }
  const [error, setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const player = useRef<HTMLMediaElement | null>(null)
  const selectionPlaying = useRef(false)
  const [marking, setMarking] = useState(false)
  const [selectionError, setSelectionError] = useState('')
  const [selectionNotice, setSelectionNotice] = useState<{ start: string; end: string }>()
  const [playback, setPlayback] = useState({ time: 0, duration: 0 })
  // biome-ignore lint/correctness/useExhaustiveDependencies: Editing either boundary clears an earlier commit error.
  useEffect(() => {
    setSelectionError('')
  }, [entry.options.start, entry.options.end])
  const rangeAt = (edge: 'start' | 'end', time: number, duration: number) =>
    markClipBoundary(
      edge,
      time,
      duration,
      entry.info?.duration,
      entry.options.start,
      entry.options.end
    )
  const seek = (seconds: number) => {
    const current = player.current
    if (!(current && Number.isFinite(current.duration))) {
      return
    }
    selectionPlaying.current = false
    current.currentTime = Math.max(0, Math.min(current.duration, seconds))
  }
  const play = () => {
    void player.current?.play().catch(() => setError(t('workspace.playbackError')))
  }
  const mark = async (edge: 'start' | 'end') => {
    const current = player.current
    if (!(current && commit) || marking || !Number.isFinite(current.duration)) {
      return
    }
    const range = rangeAt(edge, current.currentTime, current.duration)
    if (!range) {
      return
    }
    setMarking(true)
    setSelectionNotice(undefined)
    try {
      const saved = await commit({ start: range.start, end: range.end })
      setSelectionError(saved ? '' : t('workspace.invalidRange'))
      if (saved && range.adjusted) {
        setSelectionNotice(range)
      }
    } catch {
      setSelectionError(t('workspace.invalidRange'))
    } finally {
      setMarking(false)
    }
  }
  const previewSelection = () => {
    const current = player.current
    if (!(current && Number.isFinite(current.duration))) {
      return
    }
    seek(parseClipTime(entry.options.start || '0'))
    selectionPlaying.current = true
    play()
  }
  const updateTime = () => {
    syncAudio()
    const current = player.current
    const end = parseClipTime(entry.options.end || String(current?.duration || 0))
    if (current && selectionPlaying.current && current.currentTime >= end) {
      current.pause()
      current.currentTime = end
      selectionPlaying.current = false
    }
    if (current) {
      setPlayback({ time: current.currentTime, duration: current.duration })
    }
  }
  useEffect(() => {
    if (!open) {
      return
    }
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (
        target.closest('input, select, textarea, button, [contenteditable="true"], [role="slider"]')
      ) {
        return
      }
      const current = player.current
      if (!current) {
        return
      }
      if (![' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'm', 'M'].includes(event.key)) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.key === ' ') {
        if (event.repeat) {
          return
        }
        if (current.paused) {
          void current.play().catch(() => setError(t('workspace.playbackError')))
        } else {
          current.pause()
        }
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        selectionPlaying.current = false
        if (Number.isFinite(current.duration)) {
          current.currentTime = Math.max(
            0,
            Math.min(
              current.duration,
              current.currentTime + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 10 : 5)
            )
          )
        }
      } else if (event.key === 'm' || event.key === 'M') {
        current.muted = !current.muted
      } else {
        current.volume = Math.max(
          0,
          Math.min(1, current.volume + (event.key === 'ArrowUp' ? 0.05 : -0.05))
        )
      }
    }
    document.addEventListener('keydown', keydown, true)
    return () => document.removeEventListener('keydown', keydown, true)
  }, [open, t])
  const imageUrl =
    entry.kind === 'image'
      ? entry.image?.previewUrl || entry.options.imageUrl || entry.image?.url
      : entry.info?.thumbnail
  useEffect(() => {
    let active = true
    setPoster(undefined)
    if (imageUrl && !showLocalPoster) {
      void loadPoster(imageUrl)
        .then((value) => {
          if (active) {
            setPoster(value)
          }
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [imageUrl, showLocalPoster])
  useEffect(() => {
    let active = true
    setMedia(undefined)
    restore.current = undefined
    setError('')
    if (open) {
      previewForeground(true)
      void preparePreview(entry.id, editingSource, attempt > 0)
        .then((value) => {
          if (active) {
            setMedia(value)
          }
        })
        .catch((value) => {
          if (active) {
            setError(String(value))
          }
        })
    }
    return () => {
      active = false
      audio.current?.pause()
      player.current?.pause()
      selectionPlaying.current = false
      if (open) {
        previewForeground(false)
      }
    }
  }, [open, entry.id, attempt, editingSource])
  const syncAudio = () => {
    if (
      audio.current &&
      video.current &&
      Math.abs(audio.current.currentTime - video.current.currentTime) > 0.3
    ) {
      audio.current.currentTime = video.current.currentTime
    }
  }
  const failed = () => {
    if (!recovered.current) {
      recovered.current = true
      setAttempt((value) => value + 1)
      return
    }
    setError(t('workspace.playbackError'))
  }
  const playAudio = () => {
    syncAudio()
    if (audio.current && video.current) {
      audio.current.playbackRate = video.current.playbackRate
      audio.current.volume = video.current.volume
      audio.current.muted = video.current.muted
    }
    void audio.current?.play().catch((reason: unknown) => {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) {
        failed()
      }
    })
  }
  return (
    <>
      <button
        aria-label={`${t('workspace.preview')}: ${entry.title}`}
        className="beast-preview-tile"
        data-ui="media-preview"
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          recovered.current = false
          setAttempt(0)
          setOpen(true)
        }}
        onFocus={() => entry.kind !== 'image' && warmPreview(entry.id, editingSource, true)}
        onPointerEnter={() => entry.kind !== 'image' && warmPreview(entry.id, editingSource, true)}
        ref={tile}
        type="button"
      >
        {showLocalPoster || poster ? (
          <img
            alt=""
            loading="lazy"
            onError={() => showLocalPoster && setFailedLocalPoster(localPoster)}
            src={showLocalPoster ? localPoster : poster}
          />
        ) : (
          <span className="beast-preview-placeholder">
            {entry.kind === 'audio' ? (
              <AudioLines size={30} />
            ) : entry.kind === 'image' ? (
              <ImageIcon size={30} />
            ) : (
              <Play size={30} />
            )}
            <small>{entry.kind}</small>
          </span>
        )}
        <span className="beast-preview-play">
          {entry.kind === 'image' ? <ImageIcon size={18} /> : <Play size={18} />}
        </span>
      </button>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="beast-preview-dialog sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle className="pr-8">{entry.title}</DialogTitle>
            <DialogDescription>
              {!editingSource && <>{t('workspace.previewHint')} · </>}
              {t('previewEditor.shortcuts', {
                defaultValue:
                  'Space: play/pause · ←/→: 5 seconds · Shift + ←/→: 10 seconds · ↑/↓: volume · M: mute'
              })}
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <div className="space-y-3 rounded-xl bg-muted p-5" role="alert">
              <p>{error}</p>
              <button
                className="inline-flex items-center gap-2 rounded-lg border px-3 py-2"
                onClick={() => setAttempt((value) => value + 1)}
                type="button"
              >
                <RotateCcw size={16} />
                {t('workspace.retryPreview')}
              </button>
            </div>
          ) : media ? (
            media.kind === 'image' ? (
              <img
                alt={entry.title}
                className="beast-full-preview"
                onError={failed}
                src={media.src}
              />
            ) : media.kind === 'audio' ? (
              <div className="beast-audio-player">
                <AudioLines size={60} />
                <audio
                  aria-label={entry.title}
                  autoPlay
                  controls
                  onError={failed}
                  onLoadedMetadata={updateTime}
                  onTimeUpdate={updateTime}
                  preload="auto"
                  ref={(element) => {
                    player.current = element
                  }}
                  src={media.src}
                >
                  <track kind="captions" />
                </audio>
              </div>
            ) : (
              <div className="beast-video-player">
                <video
                  aria-label={entry.title}
                  controls
                  onEnded={() => audio.current?.pause()}
                  onError={failed}
                  onLoadedMetadata={() => {
                    const saved = restore.current
                    const current = video.current
                    if (saved && current) {
                      restore.current = undefined
                      current.currentTime = Math.min(
                        saved.time,
                        Number.isFinite(current.duration) ? current.duration : saved.time
                      )
                      current.playbackRate = saved.rate
                      current.volume = saved.volume
                      current.muted = saved.muted
                      if (!saved.paused) {
                        void current.play().catch(failed)
                      }
                    }
                    if (!saved && current) {
                      void current.play().catch(() => {})
                    }
                    updateTime()
                  }}
                  onPause={() => audio.current?.pause()}
                  onPlaying={playAudio}
                  onRateChange={() => {
                    if (audio.current && video.current) {
                      audio.current.playbackRate = video.current.playbackRate
                    }
                  }}
                  onSeeked={() => {
                    if (video.current && !video.current.paused) {
                      playAudio()
                    }
                  }}
                  onSeeking={() => {
                    audio.current?.pause()
                    syncAudio()
                  }}
                  onTimeUpdate={updateTime}
                  onVolumeChange={() => {
                    if (audio.current && video.current) {
                      audio.current.volume = video.current.volume
                      audio.current.muted = video.current.muted
                    }
                  }}
                  onWaiting={() => audio.current?.pause()}
                  playsInline
                  poster={poster}
                  preload="auto"
                  ref={(element) => {
                    video.current = element
                    player.current = element
                  }}
                  src={media.src}
                >
                  <track kind="captions" />
                </video>
                <PreviewTimeline
                  changeQuality={changeQuality}
                  qualities={media.qualities}
                  qualityId={media.qualityId}
                  seek={seek}
                  src={media.src}
                  video={video}
                />
                {media.audioSrc && (
                  <audio onError={failed} preload="metadata" ref={audio} src={media.audioSrc}>
                    <track kind="captions" />
                  </audio>
                )}
              </div>
            )
          ) : (
            <div className="p-12 text-center" role="status">
              {t('workspace.loading')}
            </div>
          )}
          {media && media.kind !== 'image' && controls && !error && (
            <div className="beast-preview-tools">
              <button onClick={previewSelection} type="button">
                {t('previewEditor.playSelection', { defaultValue: 'Play selected range' })}
              </button>
              <button
                disabled={!commit || marking || !rangeAt('start', playback.time, playback.duration)}
                onClick={() => void mark('start')}
                type="button"
              >
                {t('previewEditor.markStart', { defaultValue: 'Set start here' })}
              </button>
              <button
                disabled={!commit || marking || !rangeAt('end', playback.time, playback.duration)}
                onClick={() => void mark('end')}
                type="button"
              >
                {t('previewEditor.markEnd', { defaultValue: 'Set end here' })}
              </button>
              <label>
                {t('previewEditor.speed', { defaultValue: 'Speed' })}
                <select
                  defaultValue="1"
                  onChange={(event) => {
                    if (player.current) {
                      player.current.playbackRate = Number(event.target.value)
                    }
                  }}
                >
                  {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}×
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {selectionError && (
            <p className="text-destructive" role="alert">
              {selectionError}
            </p>
          )}
          {selectionNotice &&
            selectionNotice.start === entry.options.start &&
            selectionNotice.end === entry.options.end && (
              <p className="text-muted-foreground text-sm" role="status">
                {t('workspace.start')}: {selectionNotice.start} · {t('workspace.end')}:{' '}
                {selectionNotice.end}
              </p>
            )}
          {controls && <div className="beast-preview-options">{controls(seek)}</div>}
          {controls && <DownloadProgress entry={entry} />}
        </DialogContent>
      </Dialog>
    </>
  )
}
