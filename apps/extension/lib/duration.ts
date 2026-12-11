import { publicUrl } from './media'

export function formatDuration(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return 'Unavailable'
  }
  const ms = Math.round(seconds * 1000)
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor(ms / 60_000) % 60
  const whole = Math.floor(ms / 1000) % 60
  const fraction = ms % 1000
  return `${hours ? `${hours}:` : ''}${String(minutes).padStart(2, '0')}:${String(whole).padStart(2, '0')}${fraction ? `.${String(fraction).padStart(3, '0')}` : ''}`
}

/** Reads the actual file metadata on demand; never plays audio or estimates time from bitrate. */
export function readAudioDuration(source: string): Promise<number | undefined> {
  if (!publicUrl(source)) {
    return Promise.resolve(undefined)
  }
  return new Promise((resolve) => {
    const player = new Audio()
    let finished = false
    const finish = () => {
      if (finished) {
        return
      }
      finished = true
      clearTimeout(timer)
      const value = player.duration
      player.removeEventListener('loadedmetadata', finish)
      player.removeEventListener('error', finish)
      player.removeAttribute('src')
      player.load()
      resolve(Number.isFinite(value) && value > 0 ? value : undefined)
    }
    const timer = setTimeout(finish, 8000)
    player.addEventListener('loadedmetadata', finish)
    player.addEventListener('error', finish)
    player.preload = 'metadata'
    player.src = source
  })
}
