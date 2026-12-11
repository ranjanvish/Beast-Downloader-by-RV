import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { YtDlpKernelStatus } from '@shared/types'
import { app, BrowserWindow, clipboard, dialog, shell } from 'electron'
import { type IpcContext, IpcMethod, IpcService } from 'electron-ipc-decorator'
import { syncBeastCompanion } from '../../lib/beast-companion-sync'
import { beastExtensionStatus } from '../../lib/beast-extension'
import { companionInstallation } from '../../lib/companion-installation'
import { ffmpegManager } from '../../lib/ffmpeg-manager'
import { getYtDlpKernelService } from '../../lib/ytdlp-kernel-host'
import { ytdlpManager } from '../../lib/ytdlp-manager'
import { scopedLoggers } from '../../utils/logger'
import { buildSiteIconFallbackUrl, buildSiteIconUrl } from './site-icon-url'

class AppService extends IpcService {
  static readonly groupName = 'app'

  @IpcMethod()
  async componentVersion(_context: IpcContext, component: 'desktop' | 'engine' | 'extension') {
    if (component === 'extension') {
      const source = path.join(process.resourcesPath, 'browser-extension/manifest.json')
      const destination = path.join(path.dirname(process.execPath), 'extension/manifest.json')
      const latest: string = JSON.parse(await readFile(source, 'utf8')).version
      const installed: string = await readFile(destination, 'utf8')
        .then((raw) => JSON.parse(raw).version)
        .catch(() => '')
      return { installed, latest, available: latest !== installed }
    }
    if (component !== 'engine' && component !== 'desktop') {
      throw new Error('Unknown component')
    }
    const engine = component === 'engine'
    const installed = engine ? getYtDlpKernelService().getStatus().ytDlpVersion : app.getVersion()
    if (!installed) {
      throw new Error('Installed version unavailable')
    }
    const repo = engine ? 'yt-dlp/yt-dlp' : 'ranjanvish/Beast-Downloader-by-RV'
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      signal: AbortSignal.timeout(12_000)
    })
    if (!response.ok) {
      throw new Error(
        response.status === 404 ? 'No published release found' : 'Release check failed'
      )
    }
    const latest = String((await response.json()).tag_name).replace(/^v/i, '')
    if (!/^\d+(\.\d+)+$/.test(latest)) {
      throw new Error('Unrecognized release version')
    }
    return {
      installed,
      latest,
      available: latest.localeCompare(installed, 'en', { numeric: true }) > 0
    }
  }

  @IpcMethod()
  async refreshCompanion(_context: IpcContext) {
    await syncBeastCompanion()
  }

  @IpcMethod()
  async updateDownloadEngine(_context: IpcContext) {
    const service = getYtDlpKernelService()
    await service.checkForUpdates()
    return service.getStatus().ytDlpVersion
  }

  @IpcMethod()
  async getBeastExtensionStatus(_context: IpcContext, browser = '') {
    return { ...beastExtensionStatus(), installation: await companionInstallation(browser) }
  }

  @IpcMethod()
  readPasteText(_context: IpcContext): string {
    return clipboard.readText()
  }

  @IpcMethod()
  copyText(_context: IpcContext, text: string): void {
    if (typeof text !== 'string') {
      throw new Error('Invalid clipboard text')
    }
    clipboard.writeText(text)
    if (clipboard.readText() !== text) {
      throw new Error('Clipboard is busy')
    }
  }

  @IpcMethod()
  copyLink(_context: IpcContext, url: string): void {
    if (typeof url !== 'string' || !url.trim()) {
      throw new Error('Missing link')
    }
    clipboard.writeText(url)
    if (clipboard.readText() !== url) {
      throw new Error('Clipboard is busy')
    }
  }

  @IpcMethod()
  copyBeastAgentSetup(_context: IpcContext): string {
    const node = path.join(process.resourcesPath, 'resources', 'node', 'node.exe')
    const server = path.join(process.resourcesPath, 'beast-agent', 'beast-mcp.mjs')
    const config = JSON.stringify(
      { mcpServers: { 'beast-downloader': { command: node, args: [server] } } },
      null,
      2
    )
    clipboard.writeText(config)
    return server
  }

  @IpcMethod()
  async installBeastExtension(
    _context: IpcContext,
    action: 'copy' | 'open' = 'copy'
  ): Promise<string> {
    const destination = await syncBeastCompanion()
    if (action === 'open') {
      const error = await shell.openPath(destination)
      if (error) {
        throw new Error(error)
      }
    } else {
      clipboard.writeText(destination)
    }
    return destination
  }

  @IpcMethod()
  getVersion(_context: IpcContext): string {
    return app.getVersion()
  }

  @IpcMethod()
  getPlatform(_context: IpcContext): string {
    return os.platform()
  }

  @IpcMethod()
  async getDownloaderStatus(
    _context: IpcContext
  ): Promise<{ ytdlpReady: boolean; ffmpegReady: boolean }> {
    const ffmpegReady = await ffmpegManager.isReady()
    return { ytdlpReady: ytdlpManager.isReady(), ffmpegReady }
  }

  /**
   * Return the current yt-dlp and Deno kernel status.
   */
  @IpcMethod()
  getYtDlpKernelStatus(_context: IpcContext): YtDlpKernelStatus {
    return getYtDlpKernelService().getStatus()
  }

  /**
   * Retry local kernel preparation after a fatal startup failure.
   */
  @IpcMethod()
  async retryYtDlpKernelPreparation(_context: IpcContext): Promise<YtDlpKernelStatus> {
    const service = getYtDlpKernelService()
    await service.prepare()
    return service.getStatus()
  }

  @IpcMethod()
  getOsVersion(_context: IpcContext): string {
    const platform = os.platform()
    const platformLabel =
      platform === 'darwin'
        ? 'macOS'
        : platform === 'win32'
          ? 'Windows'
          : platform === 'linux'
            ? 'Linux'
            : platform
    const systemVersion =
      typeof (process as { getSystemVersion?: () => string }).getSystemVersion === 'function'
        ? (process as { getSystemVersion: () => string }).getSystemVersion()
        : typeof os.version === 'function'
          ? os.version()
          : os.release()

    if (platform === 'win32') {
      const buildToken = systemVersion.split('.').at(-1) ?? ''
      const buildNumber = Number.parseInt(buildToken, 10)
      const windowsName =
        Number.isFinite(buildNumber) && buildNumber >= 22_000 ? 'Windows 11' : 'Windows 10'
      return Number.isFinite(buildNumber)
        ? `${windowsName} (build ${buildNumber})`
        : `${platformLabel} ${systemVersion}`.trim()
    }

    return `${platformLabel} ${systemVersion}`.trim()
  }

  @IpcMethod()
  quit(_context: IpcContext): void {
    app.quit()
  }

  @IpcMethod()
  async showMessageBox(
    _context: IpcContext,
    options: Electron.MessageBoxOptions
  ): Promise<Electron.MessageBoxReturnValue> {
    const window = BrowserWindow.getFocusedWindow()
    if (window) {
      return dialog.showMessageBox(window, options)
    }

    return dialog.showMessageBox(options)
  }

  @IpcMethod()
  /**
   * Fetches a site icon and returns it as a data URL.
   */
  async getSiteIcon(_context: IpcContext, domain: string): Promise<string | null> {
    const iconUrls = [buildSiteIconUrl(domain), buildSiteIconFallbackUrl(domain)]
    for (const iconUrl of iconUrls) {
      try {
        const response = await fetch(iconUrl)
        if (!response.ok) {
          continue
        }

        const contentType = response.headers.get('content-type') || 'image/png'
        if (!(contentType.includes('image/') || contentType.includes('icon'))) {
          continue
        }

        const arrayBuffer = await response.arrayBuffer()
        const buffer = Buffer.from(arrayBuffer)
        const base64 = buffer.toString('base64')
        return `data:${contentType};base64,${base64}`
      } catch (error) {
        scopedLoggers.system.error(`Failed to fetch site icon for ${domain}: ${String(error)}`)
      }
    }

    return null
  }
}

export { AppService }
