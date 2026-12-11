import { ipcServices } from '@renderer/lib/ipc'
import { useEffect, useEffectEvent, useState } from 'react'

type ComponentId = 'desktop' | 'engine' | 'extension'
const releases = 'https://github.com/ranjanvish/Beast-Downloader-by-RV/releases/latest'
function UpdateRow({
  id,
  title,
  description
}: {
  id: ComponentId
  title: string
  description: string
}) {
  const [result, setResult] = useState<{ installed: string; latest: string; available: boolean }>()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const key = `beast-update-reminder-${id}`
  const [until, setUntil] = useState(Number(localStorage.getItem(key)) || 0)
  const refreshReminder = useEffectEvent(() => void run(false))
  useEffect(() => {
    if (!until) {
      return
    }
    const timer = window.setTimeout(
      () => {
        setUntil(0)
        localStorage.removeItem(key)
        refreshReminder()
      },
      Math.max(0, until - Date.now())
    )
    return () => clearTimeout(timer)
  }, [until, key])
  async function run(update: boolean) {
    setBusy(true)
    setNote('')
    try {
      if (update && id === 'engine') {
        await ipcServices.app.updateDownloadEngine()
      }
      if (update && id === 'extension') {
        await ipcServices.app.refreshCompanion()
      }
      const status = await ipcServices.app.componentVersion(id)
      setResult(status)
      setNote(
        update && status.available
          ? 'Update did not complete. Try again.'
          : update && id === 'extension'
            ? 'Synced. Reload the extension in your browser.'
            : ''
      )
    } catch (e) {
      setResult(undefined)
      setNote(
        e instanceof Error ? e.message.replace(/^.*?Error: /, '') : 'Check failed. Try again.'
      )
    } finally {
      setBusy(false)
    }
  }
  const button = 'rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50'
  return (
    <article className="flex flex-wrap items-center justify-between gap-3 border-t py-4">
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold">{title}</h3>
        <p className="text-muted-foreground text-xs">{description}</p>
        <p className="mt-1 text-sm" role="status">
          {note ||
            (until > Date.now()
              ? 'Reminder tomorrow'
              : result
                ? (result.available ? `Update available · ${result.latest}` : 'Up to date') +
                  ' · Installed ' +
                  (result.installed || '—')
                : '')}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          className={button}
          disabled={busy}
          onClick={() => {
            setUntil(0)
            localStorage.removeItem(key)
            void run(false)
          }}
          type="button"
        >
          {busy ? 'Working…' : 'Check for updates'}
        </button>
        {result?.available && until <= Date.now() && (
          <>
            {id === 'desktop' ? (
              <a className={button} href={releases} rel="noreferrer" target="_blank">
                Get release
              </a>
            ) : (
              <button
                className={button}
                disabled={busy}
                onClick={() => void run(true)}
                type="button"
              >
                Update now
              </button>
            )}
            <button
              className={button}
              disabled={busy}
              onClick={() => {
                const time = Date.now() + 86_400_000
                localStorage.setItem(key, String(time))
                setUntil(time)
                setNote('')
              }}
              type="button"
            >
              Remind me tomorrow
            </button>
          </>
        )}
      </div>
    </article>
  )
}
export function About() {
  const [version, setVersion] = useState('…')
  useEffect(() => {
    void ipcServices.app
      .getVersion()
      .then(setVersion)
      .catch(() => {})
  }, [])
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-8">
      <section className="rounded-2xl border border-border bg-card p-6">
        <div className="flex items-center gap-5">
          <img alt="Beast Downloader logo" className="h-20 w-20 rounded-2xl" src="./app-icon.png" />
          <div>
            <h1 className="font-bold text-2xl">Beast Downloader by RV</h1>
            <p className="mt-2 text-muted-foreground">Version {version} · Windows</p>
          </div>
        </div>
        <p className="mt-5 text-sm leading-6">
          Free video and audio downloads, available language tracks, playlists and precise clips.
          Your download library stays on your computer.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <a
            className="rounded-lg border border-border px-4 py-2 text-sm"
            href="https://github.com/ranjanvish/Beast-Downloader-by-RV"
            rel="noopener noreferrer"
            target="_blank"
          >
            Project & source code
          </a>
        </div>
      </section>
      <section className="rounded-2xl border bg-card px-6 pt-5">
        <h2 className="mb-4 font-semibold text-lg">Software updates</h2>
        <UpdateRow
          description="Desktop releases include Electron, Node.js, FFmpeg, ImageMagick and the AI agent bridge."
          id="desktop"
          title="Beast Downloader"
        />
        <UpdateRow
          description="Check yt-dlp for updated website support."
          id="engine"
          title="Download engine"
        />
        <UpdateRow
          description="Compare the local extension with the copy supplied by Beast."
          id="extension"
          title="Browser Companion"
        />
      </section>
      <section className="space-y-3 rounded-2xl border border-border p-6 text-sm leading-6">
        <h2 className="font-semibold">Open-source credits</h2>
        <p>
          Built from{' '}
          <a
            className="text-primary"
            href="https://github.com/nexmoe/VidBee"
            rel="noopener noreferrer"
            target="_blank"
          >
            VidBee by nexmoe
          </a>
          , under the MIT license. Downloads are powered by yt-dlp, with audio/video processing by
          FFmpeg.
        </p>
        <p className="text-muted-foreground">
          The installer includes third-party license notices. Source languages and quality depend on
          the video and the site's downloadable formats.
        </p>
      </section>
    </div>
  )
}
