'use strict'
const fs = require('node:fs')
let p = 'apps/desktop/electron.vite.config.ts',
  s = fs.readFileSync(p, 'utf8')
const at = s.indexOf('    preload:')
const end = s.indexOf('    renderer:', at)
const section = s
  .slice(at, end)
  .replace(/externalizeDeps: \{\s*exclude: bundledWorkspacePackages\s*\}/, 'externalizeDeps: false')
s = s.slice(0, at) + section + s.slice(end)
fs.writeFileSync(p, s)
p = 'apps/extension/entrypoints/background.ts'
s = fs
  .readFileSync(p, 'utf8')
  .replace('target?: string)', 'target?: string, kind?: string)')
  .replace(
    "'&target='+encodeURIComponent(target):''",
    "'&target='+encodeURIComponent(target)+'&kind='+encodeURIComponent(kind||''):''"
  )
  .replace('info.srcUrl||info.linkUrl)', 'info.srcUrl||info.linkUrl,info.mediaType)')
fs.writeFileSync(p, s)
p = 'apps/extension/entrypoints/popup/App.tsx'
s = fs
  .readFileSync(p, 'utf8')
  .replace(
    'if(publicUrl(target))setUrl(target);',
    "if(publicUrl(target)){setUrl(target);if(param.get('kind')==='image'){setMode('images');setMedia([{url:target,kind:'image'}]);setSelected([target])}}"
  )
fs.writeFileSync(p, s)
