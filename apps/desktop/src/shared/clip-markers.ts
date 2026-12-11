import { formatClipTime, parseClipTime } from './mixed-download'

/** Keep both boundaries on the same millisecond grid used by the editor and validator. */
export function markClipBoundary(
  edge: 'start' | 'end',
  time: number,
  playbackDuration: number,
  metadataDuration: number | undefined,
  startText: string,
  endText: string
) {
  if (!(Number.isFinite(time) && Number.isFinite(playbackDuration)) || playbackDuration <= 0) {
    return null
  }
  const duration =
    metadataDuration && metadataDuration > 0
      ? Math.min(playbackDuration, metadataDuration)
      : playbackDuration
  const maximum = Math.floor(duration * 1000 + 1e-7)
  const clamp = (value: number) => Math.max(0, Math.min(maximum, Math.round(value * 1000)))
  const point = clamp(time)
  if (maximum < 1 || (edge === 'start' ? point >= maximum : point === 0)) {
    return null
  }
  const parsedStart = parseClipTime(startText || '0')
  const parsedEnd = parseClipTime(endText || String(duration))
  let start = Number.isFinite(parsedStart) ? clamp(parsedStart) : 0
  let end = Number.isFinite(parsedEnd) ? clamp(parsedEnd) : maximum
  let adjusted = false
  if (edge === 'start') {
    start = point
    if (end <= start) {
      end = maximum
      adjusted = true
    }
  } else {
    end = point
    if (start >= end) {
      start = 0
      adjusted = true
    }
  }
  return { start: formatClipTime(start / 1000), end: formatClipTime(end / 1000), adjusted }
}
