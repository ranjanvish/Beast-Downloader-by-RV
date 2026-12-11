import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** Prefer current workspace sources over stale copied workspace dependencies. */
export function workspaceSourceAliases(desktopRoot: string): Record<string, string> {
  const aliases: [string, string][] = []
  for (const name of [
    'db',
    'i18n',
    'logger',
    'downloader-core',
    'task-queue',
    'subscriptions-core',
    'transcription',
    'ui'
  ]) {
    const directory = resolve(desktopRoot, '../../packages', name)
    const manifest = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8'))
    for (const [key, target] of Object.entries(manifest.exports)) {
      if (typeof target !== 'string') {
        continue
      }
      if (key.endsWith('/*')) {
        aliases.push([
          `@vidbee/${name}${key.slice(1, -2)}`,
          resolve(directory, target.slice(0, target.lastIndexOf('/')))
        ])
        continue
      }
      aliases.push([
        `@vidbee/${name}${key === '.' ? '' : key.slice(1)}`,
        resolve(directory, target)
      ])
    }
  }
  return Object.fromEntries(aliases.sort(([a], [b]) => b.length - a.length))
}
