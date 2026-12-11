export interface Format {
  format_id: string
  ext: string
  width?: number
  height?: number
  fps?: number
  vcodec?: string
  acodec?: string
  language?: string
  format_note?: string
  tbr?: number
  protocol?: string
  filesize_approx?: number
  filesize?: number
}
export interface Info {
  thumbnail?: string
  thumbnails?: { url: string; width?: number; height?: number }[]
  ticket: string
  title: string
  duration?: number
  formats: Format[]
}
export interface Media {
  url: string
  kind: 'video' | 'audio' | 'image'
  width?: number
  height?: number
  title?: string
  variants?: { url: string; width?: number }[]
}
export function publicUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) {
    return false
  }
  try {
    const u = new URL(value)
    return (
      ['http:', 'https:'].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      u.hostname.includes('.') &&
      !u.hostname.includes(':') &&
      !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
        u.hostname
      ) &&
      !u.hostname.endsWith('.localhost')
    )
  } catch {
    return false
  }
}
let appBase: string | undefined
interface Health {
  base: string
  appVersion?: string
  companionVersion?: string
  companionReady?: boolean
}
let pendingHealth: Promise<Health> | undefined
async function probeHealth(port: number): Promise<Health | null> {
  const base = `http://127.0.0.1:${port}`
  try {
    const response = await fetch(`${base}/status`, {
      headers: { 'X-VidBee-Extension': location.origin },
      signal: AbortSignal.timeout(2500)
    })
    const data = await response.json()
    return response.ok && data.capabilities?.extensionSecurity ? { ...data, base } : null
  } catch {
    return null
  }
}
export function appHealth(): Promise<Health> {
  if (pendingHealth) {
    return pendingHealth
  }
  pendingHealth = (async () => {
    const cachedPort = appBase ? Number(new URL(appBase).port) : undefined
    if (cachedPort) {
      const cached = await probeHealth(cachedPort)
      if (cached) {
        return cached
      }
    }
    const ports = Array.from({ length: 21 }, (_, n) => 27_100 + n).filter(
      (port) => port !== cachedPort
    )
    const status = (await Promise.all(ports.map(probeHealth))).find(Boolean)
    if (!status) {
      appBase = undefined
      throw new Error(
        'Desktop app unavailable. Open Beast Downloader and check the connection again. Allow local-network access if your browser requests it.'
      )
    }
    appBase = status.base
    return status
  })().finally(() => {
    pendingHealth = undefined
  })
  return pendingHealth
}
export async function appRequest(
  path: string,
  body: object,
  stage?: (message: string) => void
): Promise<
  Info & {
    queued?: boolean
    folder?: string
    checks?: { id: string; available: boolean; bytes?: number }[]
  }
> {
  stage?.('Connecting to Beast Downloader…')
  let health: Health
  try {
    health = await appHealth()
  } catch (error) {
    if (path === '/beast/folder' && !(body as { choose?: boolean }).choose) {
      throw error
    }
    stage?.('Starting Beast…')
    await browser.runtime.sendMessage({ type: 'start-desktop' })
    health = await appHealth()
  }
  const { base } = health
  stage?.('Connected. Checking secure access…')
  const handshake = await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'X-VidBee-Extension': location.origin },
    signal: AbortSignal.timeout(3000)
  })
  const token = await handshake.json()
  if (!(handshake.ok && token.token)) {
    throw new Error(
      'Connection refused. Reinstall the bundled Beast extension from the desktop Extensions page.'
    )
  }
  stage?.(
    path === '/beast/info'
      ? 'Fetching media information, qualities and audio languages…'
      : 'Sending request to Beast…'
  )
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'Content-Type': body instanceof Blob ? 'application/octet-stream' : 'application/json',
      Authorization: `Bearer ${token.token}`,
      'X-VidBee-Extension': location.origin
    },
    body: body instanceof Blob ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(100_000)
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.error || 'Request failed. Try again.')
  }
  return data
}
export function language(format: Format): string {
  let label = format.language || 'Source audio'
  try {
    if (format.language) {
      label = new Intl.DisplayNames(['en'], { type: 'language' }).of(format.language) || label
    }
  } catch {
    /* Preserve source labels. */
  }
  return `${label}${/original/i.test(format.format_note || '') ? ' · Original' : ''} · ${Math.round(format.tbr || 0) || 'Auto'} kbps · ${format.ext}`
}
