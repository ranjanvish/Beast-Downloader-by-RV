import { ipcServices } from '@renderer/lib/ipc'
import { Cable, Copy, FolderOpen, Plug, Puzzle, ShieldCheck } from 'lucide-react'
import { useRef, useState } from 'react'
export function BeastExtensions() {
  const [browser, setBrowser] = useState('Chrome'),
    [message, setMessage] = useState(''),
    [folder, setFolder] = useState(''),
    [agentMessage, setAgentMessage] = useState(''),
    [busy, setBusy] = useState(false)
  const checkId = useRef(0)
  const address =
    browser === 'Edge'
      ? 'edge://extensions'
      : browser === 'Brave'
        ? 'brave://extensions'
        : browser === 'Opera'
          ? 'opera://extensions'
          : 'chrome://extensions'
  const install = async (action: 'copy' | 'open') => {
    setBusy(true)
    try {
      const path = await ipcServices.app.installBeastExtension(action)
      setFolder(path)
      setMessage(action === 'copy' ? 'Setup path copied.' : 'Extension folder opened.')
    } catch {
      setMessage('Could not prepare or access the extension folder. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  const test = async () => {
    const id = ++checkId.current
    setMessage(`Checking ${browser}…`)
    try {
      const status = await ipcServices.app.getBeastExtensionStatus(browser)
      if (id !== checkId.current) {
        return
      }
      const presence = {
        installed: `Beast Browser Companion is installed in ${browser}.`,
        disabled: `Beast Browser Companion is installed but disabled in ${browser}.`,
        'not-found': `Beast was not found in the standard ${browser} profiles.`,
        unknown: `Could not verify installation in ${browser}.`
      }
      const activity = status.connected
        ? 'The desktop app received a recent companion request.'
        : 'To verify a live connection, open Beast in your browser and click Check app connection / sync.'
      setMessage(`${presence[status.installation]} ${activity}`)
    } catch {
      if (id !== checkId.current) {
        return
      }
      setMessage('Connection status unavailable. Restart Beast and try again.')
    }
  }
  const copyAgentSetup = async () => {
    try {
      const server = await ipcServices.app.copyBeastAgentSetup()
      setAgentMessage(
        `AI agent configuration copied. Connect it in your agent host; supported hosts do not automatically discover external apps. Server: ${server}`
      )
    } catch {
      setAgentMessage(
        'AI agent configuration is unavailable. Verify your Beast installation and try again.'
      )
    }
  }
  const card = 'min-w-0 rounded-2xl border border-border bg-card p-5 sm:p-6'
  const button =
    'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-primary disabled:opacity-60'
  return (
    <main className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-8">
      <header className="space-y-1">
        <h1 className="font-bold text-2xl">Extensions &amp; browser integration</h1>
        <p className="text-muted-foreground text-sm">
          Connect your browser or AI agent to Beast Downloader.
        </p>
      </header>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
        <section className={card}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="flex items-center gap-2 font-semibold text-lg">
              <Puzzle size={20} /> Beast Browser Companion
            </h2>
            <label className="flex items-center gap-2 text-sm">
              Browser
              <select
                className="rounded-lg border border-border bg-background px-3 py-2"
                onChange={(e) => {
                  checkId.current++
                  setMessage('')
                  setBrowser(e.target.value)
                }}
                value={browser}
              >
                {['Chrome', 'Edge', 'Brave', 'Opera'].map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
          </div>
          <p className="mt-3 text-muted-foreground text-sm">
            Install or reload the local extension to send media to Beast.
          </p>
          <div className="my-5 flex flex-wrap gap-2">
            <button
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-3 py-2 font-medium text-primary-foreground text-sm disabled:opacity-60"
              disabled={busy}
              onClick={() => void install('copy')}
              type="button"
            >
              <Copy size={16} />
              Copy extension setup path
            </button>
            <button
              className={button}
              disabled={busy}
              onClick={() => void install('open')}
              type="button"
            >
              <FolderOpen size={16} />
              Open extension path
            </button>
            <button className={button} onClick={() => void test()} type="button">
              <Cable size={16} />
              Check connection
            </button>
          </div>
          {folder && (
            <p className="mb-3 select-text break-all rounded-lg bg-muted p-3 font-mono text-xs">
              {folder}
            </p>
          )}
          {message && (
            <p className="mb-4 text-sm" role="status">
              {message}
            </p>
          )}
          <div className="space-y-3 border-border border-t pt-5">
            <h3 className="font-semibold">Set up in {browser}</h3>
            <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed">
              <li>
                Copy the extension setup path, then open{' '}
                <strong className="select-text">{address}</strong> in {browser}.
              </li>
              <li>
                Enable <strong>Developer mode</strong>, choose <strong>Load unpacked</strong> and
                select the copied folder.
              </li>
              <li>
                Pin Beast. To show floating download buttons, enable them in the extension and allow
                website access.
              </li>
            </ol>
            <p className="text-muted-foreground text-sm">
              Already installed? Prepare the folder, then click Reload on the browser’s extensions
              page.
            </p>
          </div>
        </section>
        <aside className="grid min-w-0 gap-4">
          <section className={card}>
            <h2 className="flex items-center gap-2 font-semibold">
              <Plug size={18} /> AI agent connection
            </h2>
            <p className="my-3 text-muted-foreground text-sm leading-relaxed">
              Copy the MCP configuration and add it to your agent host.
            </p>
            <button className={button} onClick={() => void copyAgentSetup()} type="button">
              <Copy size={16} />
              Copy AI agent configuration
            </button>
            {agentMessage && (
              <p className="mt-3 break-words text-sm" role="status">
                {agentMessage}
              </p>
            )}
          </section>
          <section className={card}>
            <h2 className="flex items-center gap-2 font-semibold">
              <ShieldCheck size={18} /> Permissions &amp; security
            </h2>
            <p className="mt-3 text-muted-foreground text-sm leading-relaxed">
              Scanning starts on request. Network detection uses optional website access for tabs
              you select. Revoke access in the extension’s privacy panel.
            </p>
            <details className="mt-3 border-border border-t pt-3 text-sm">
              <summary className="cursor-pointer font-medium">Media and account access</summary>
              <p className="mt-2">
                Video and audio use the desktop queue. Images save through browser Downloads. Use
                full view for image batches.
              </p>
              <p className="mt-2">
                Beast uses short-lived, single-use tokens. Manage account cookies in desktop
                settings. Available languages depend on the site; DRM and site restrictions apply.
              </p>
            </details>
          </section>
        </aside>
      </div>
    </main>
  )
}
