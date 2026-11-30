import type { VideoFormat } from './types'

/** Preserve the chosen language instead of falling back to unrelated source audio. */
export function beastVideoSelector(video: VideoFormat, audio?: VideoFormat): string {
  if (!audio) {
    return video.format_id
  }
  const separateAudio = !audio.vcodec || audio.vcodec === 'none'
  if (separateAudio) {
    const videoOnly = !video.acodec || video.acodec === 'none'
    const equivalent =
      videoOnly && video.height && video.vcodec && /^[a-zA-Z0-9.]+$/.test(video.vcodec)
        ? `(${video.format_id}/bestvideo[height=${video.height}][ext=${video.ext}][vcodec=${video.vcodec}]${video.fps ? `[fps=${video.fps}]` : ''})`
        : video.format_id
    const videoSelector = videoOnly ? equivalent : `bestvideo[height=${video.height || 2160}]`
    return `${videoSelector}+${audio.format_id}`
  }
  // Muxed formats already contain audio: retain the selected resolution when its language matches.
  if (video.acodec && video.acodec !== 'none' && video.language === audio.language) {
    return video.format_id
  }
  return audio.format_id
}

/** Use the source title and distinguish explicitly requested clips. */
export function beastFilenameVariant(options: {
  type: 'video' | 'audio'
  format: string
  videoId?: string
  clipNumber?: number
  audioFormat?: string
  language?: string
  bitrate?: number
  startTime?: string
  endTime?: string
}): string {
  let suffix = ''
  if (options.clipNumber) {
    suffix = ` - ${options.clipNumber}`
  } else if (options.startTime || options.endTime) {
    const start = (options.startTime || '0').replace(/:/g, '-')
    const end = (options.endTime || 'end').replace(/:/g, '-')
    suffix = ` - ${start} to ${end}`
  }
  return `%(title,id)s${suffix}.%(ext)s`
}
