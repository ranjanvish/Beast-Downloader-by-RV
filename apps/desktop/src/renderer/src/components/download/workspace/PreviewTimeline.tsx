import { formatClipTime } from '@shared/mixed-download'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export interface PreviewQuality {
  id: string
  label: string
  playable: boolean
  src: string
  audioSrc?: string
}

/** A separate reader samples frames without moving or pausing the visible player. */
export function PreviewTimeline({
  video,
  src,
  seek,
  qualities,
  qualityId,
  changeQuality
}: {
  video: RefObject<HTMLVideoElement | null>
  src: string
  seek: (time: number) => void
  qualities?: PreviewQuality[]
  qualityId?: string
  changeQuality: (quality: PreviewQuality) => void
}) {
  const { t } = useTranslation()
  const [duration, setDuration] = useState(0)
  const [position, setPosition] = useState(0)
  const [hover, setHover] = useState<{ time: number; fraction: number }>()
  const [frame, setFrame] = useState<number>()
  const cache = useRef(new Map<number, string>())
  const [cachedFrame, setCachedFrame] = useState<string>()
  const captureToken = useRef(0)
  const reader = useRef<HTMLVideoElement>(null)
  const desired = useRef<number | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [unavailable, setUnavailable] = useState(false)
  const pump = () => {
    const media = reader.current
    const target = desired.current
    if (!media || target === undefined || media.readyState < 1 || media.seeking || unavailable) {
      return
    }
    if (Math.abs(media.currentTime - target) < 0.01 && media.readyState >= 2) {
      setFrame(target)
    } else {
      media.currentTime = Math.min(target, Math.max(0, media.duration - 0.001))
    }
  }
  const settled = () => {
    const media = reader.current
    const target = desired.current
    if (!media || target === undefined || media.seeking) {
      return
    }
    if (Math.abs(media.currentTime - target) <= 0.1) {
      setFrame(target)
      const token = ++captureToken.current
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (
            token !== captureToken.current ||
            !reader.current ||
            reader.current.seeking ||
            Math.abs(reader.current.currentTime - target) > 0.1
          ) {
            return
          }
          try {
            const canvas = document.createElement('canvas')
            canvas.width = 240
            canvas.height = 135
            canvas.getContext('2d')?.drawImage(reader.current, 0, 0, 240, 135)
            if (cache.current.size >= 180) {
              cache.current.delete(cache.current.keys().next().value ?? -1)
            }
            cache.current.set(target, canvas.toDataURL('image/jpeg', 0.7))
          } catch {
            /* Some sources disallow frame capture; keep live preview available. */
          }
        })
      )
    } else {
      pump()
    }
  }
  // Reset the sampled frames whenever the selected stream changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: src identifies the active preview stream.
  useEffect(() => {
    cache.current.clear()
    setCachedFrame(undefined)
    captureToken.current++
    setFrame(undefined)
    setHover(undefined)
    setUnavailable(false)
    desired.current = undefined
    const media = video.current
    const update = () => {
      setPosition(media?.currentTime || 0)
      setDuration(media && Number.isFinite(media.duration) ? media.duration : 0)
    }
    update()
    for (const event of ['timeupdate', 'loadedmetadata', 'durationchange', 'emptied']) {
      media?.addEventListener(event, update)
    }
    return () => {
      captureToken.current++
      clearTimeout(timer.current)
      for (const event of ['timeupdate', 'loadedmetadata', 'durationchange', 'emptied']) {
        media?.removeEventListener(event, update)
      }
    }
  }, [src, video])
  const leave = () => {
    clearTimeout(timer.current)
    desired.current = undefined
    setHover(undefined)
  }
  return (
    <div className="beast-seek-controls">
      <div
        className="beast-seek-track"
        onPointerLeave={leave}
        onPointerMove={(event) => {
          if (!duration || event.pointerType === 'touch') {
            return
          }
          const bounds = event.currentTarget.getBoundingClientRect()
          const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
          const time = Math.min(
            Math.round(fraction * duration * 2) / 2,
            Math.max(0, duration - 0.001)
          )
          setHover({ time, fraction })
          desired.current = time
          clearTimeout(timer.current)
          const cached = cache.current.get(time)
          setCachedFrame(cached)
          if (!cached) {
            pump()
          }
        }}
      >
        {
          <div
            className="beast-hover-frame"
            role="status"
            style={{
              visibility: hover ? 'visible' : 'hidden',
              left: `clamp(90px, ${(hover?.fraction || 0) * 100}%, calc(100% - 90px))`
            }}
          >
            {!unavailable && (
              <video
                aria-hidden="true"
                className="beast-hover-video"
                crossOrigin="anonymous"
                muted
                onError={() => setUnavailable(true)}
                onLoadedData={pump}
                onSeeked={settled}
                playsInline
                preload="auto"
                ref={reader}
                src={src}
                tabIndex={-1}
              >
                <track kind="captions" />
              </video>
            )}
            {cachedFrame && <img alt="" className="beast-cached-frame" src={cachedFrame} />}
            {!cachedFrame && (frame !== hover?.time || unavailable) && (
              <span className="beast-frame-status">
                {t(unavailable ? 'previewEditor.frameUnavailable' : 'workspace.loading')}
              </span>
            )}
            <time>{formatClipTime(hover?.time || 0)}</time>
          </div>
        }
        <input
          aria-label={t('previewEditor.seek')}
          disabled={!duration}
          max={duration || 0}
          min="0"
          onChange={(event) => {
            seek(Number(event.target.value))
            setPosition(Number(event.target.value))
          }}
          step="0.001"
          type="range"
          value={Math.min(position, duration)}
        />
      </div>
      <div className="beast-playback-settings">
        <time>
          {formatClipTime(position)} / {formatClipTime(duration)}
        </time>
        {!!qualities?.length && (
          <label>
            {t('previewEditor.quality')}
            <select
              onChange={(event) => {
                const quality = qualities.find((item) => item.id === event.target.value)
                if (quality?.playable) {
                  changeQuality(quality)
                }
              }}
              value={qualityId}
            >
              {qualities.map((quality) => (
                <option disabled={!quality.playable} key={quality.id} value={quality.id}>
                  {quality.label}
                  {quality.playable ? '' : ` · ${t('previewEditor.downloadOnly')}`}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          onClick={() => {
            const container = video.current?.closest('.beast-video-player')
            void (
              document.fullscreenElement
                ? document.exitFullscreen()
                : container?.requestFullscreen()
            )?.catch(() => {})
          }}
          type="button"
        >
          {t('previewEditor.fullscreen')}
        </button>
      </div>
    </div>
  )
}
