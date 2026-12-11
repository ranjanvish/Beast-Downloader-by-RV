import type { VideoFormat } from './types'

/** Preserve the chosen language instead of falling back to unrelated source audio. */
export function beastVideoSelector(
  video: VideoFormat,
  audio?: VideoFormat,
  formats: VideoFormat[] = []
): string {
  if (!audio || audio.format_id === video.format_id) {
    return video.format_id
  }
  const separateAudio = !audio.vcodec || audio.vcodec === 'none'
  if (separateAudio) {
    const videoOnly = !video.acodec || video.acodec === 'none'
    const equivalent =
      videoOnly && video.height && video.vcodec && /^[a-zA-Z0-9.]+$/.test(video.vcodec)
        ? `(${video.format_id}/bestvideo[height=${video.height}][ext=${video.ext}][vcodec=${video.vcodec}]${video.fps ? `[fps=${video.fps}]` : ''})`
        : video.format_id
    const matchingVideo = formats.find(
      (format) =>
        format.acodec === 'none' &&
        format.vcodec !== 'none' &&
        format.width === video.width &&
        format.height === video.height &&
        (!video.fps || format.fps === video.fps)
    )
    if (!(videoOnly || matchingVideo)) {
      throw new Error(
        'This resolution includes its own audio. Select its source audio, or choose a video-only format to change the audio track.'
      )
    }
    const videoSelector = videoOnly ? equivalent : matchingVideo?.format_id
    return `${videoSelector}+${audio.format_id}`
  }
  // Muxed formats already contain audio: retain the selected resolution when its language matches.
  if (video.acodec && video.acodec !== 'none' && video.language === audio.language) {
    return video.format_id
  }
  throw new Error(
    'This audio track is embedded in another video format. Select a separate audio track or the video format containing that audio.'
  )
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
