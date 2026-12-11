import i18n from 'i18next'

interface Track {
  filesize?: number
  filesize_approx?: number
  tbr?: number
  abr?: number
  vcodec?: string
  sizePending?: boolean
}
export function bytesLabel(bytes: number, estimated = false) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return 'Size unavailable'
  }
  const unit = bytes >= 1_000_000 ? 'MB' : 'KB'
  const value = bytes / (unit === 'MB' ? 1_000_000 : 1000)
  return (
    (estimated ? '≈ ' : '') +
    value.toLocaleString(undefined, { maximumFractionDigits: 3 }) +
    ' ' +
    unit
  )
}
export function trackBytes(track?: Track, seconds = 0) {
  const candidates = [
    track?.filesize,
    track?.filesize_approx,
    (track?.tbr || (track?.vcodec === 'none' ? track.abr : 0) || 0) * 125 * seconds
  ]
  return (
    candidates.find((value) => typeof value === 'number' && Number.isFinite(value) && value > 0) ||
    0
  )
}
export function trackLabel(track: Track, seconds?: number) {
  const bytes = trackBytes(track, seconds)
  return bytes
    ? bytesLabel(bytes, !(Number.isFinite(track.filesize) && (track.filesize || 0) > 0))
    : track.sizePending
      ? i18n.t('mediaSizes.checking') || 'Checking size…'
      : i18n.t('mediaSizes.duringDownload') || 'Size determined during download'
}
