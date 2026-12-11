import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { app } from 'electron'
import { beastExtensionId } from './extension-origin'

export async function companionInstallation(browser: string) {
  const local = process.env.LOCALAPPDATA
  if (process.platform !== 'win32' || !local) {
    return 'unknown'
  }
  const roots = new Map([
    ['Brave', path.join(local, 'BraveSoftware/Brave-Browser/User Data')],
    ['Chrome', path.join(local, 'Google/Chrome/User Data')],
    ['Edge', path.join(local, 'Microsoft/Edge/User Data')],
    ['Opera', path.join(app.getPath('appData'), 'Opera Software/Opera Stable')]
  ])
  const root = roots.get(browser)
  if (!root) {
    return 'unknown'
  }
  let disabled = false
  let readable = false
  let incomplete = false
  try {
    const entries = await readdir(root, { withFileTypes: true })
    const profiles = entries
      .filter((e) => e.isDirectory() && /^(Default|Profile \d+)$/.test(e.name))
      .map((e) => path.join(root, e.name))
    if (browser === 'Opera') {
      profiles.push(root)
    }
    for (const profile of profiles) {
      for (const file of ['Secure Preferences', 'Preferences']) {
        try {
          const prefs = JSON.parse(await readFile(path.join(profile, file), 'utf8'))
          readable = true
          const entry = prefs.extensions?.settings?.[beastExtensionId]
          if (!(entry && (entry.path || entry.manifest || entry.first_install_time))) {
            continue
          }
          const reasons = entry.disable_reasons
          if (
            entry.state === 0 ||
            (Array.isArray(reasons) ? reasons.length > 0 : Number(reasons) > 0)
          ) {
            disabled = true
            break
          }
          return 'installed'
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            incomplete = true
          }
        }
      }
    }
  } catch {
    return 'unknown'
  }
  if (disabled) {
    return 'disabled'
  }
  return readable && !incomplete ? 'not-found' : 'unknown'
}
