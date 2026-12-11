'use strict'
const fs = require('node:fs')
let p = 'apps/desktop/src/main/lib/beast-extension.ts',
  s = fs.readFileSync(p, 'utf8')
s = s.replace(
  'audioBitrate: Number(body.bitrate),',
  'audioBitrate: Number(body.bitrate) || undefined,\n      downloadSubs: body.downloadSubs === true,'
)
const pos = s.indexOf('customFilenameTemplate:')
s =
  s.slice(0, pos) +
  s
    .slice(pos)
    .replace("audioFormat: type === 'video' ? '' : undefined,", 'audioFormat: audio.format_id,')
fs.writeFileSync(p, s)
p = 'apps/desktop/src/main/lib/download-facade.ts'
s = fs
  .readFileSync(p, 'utf8')
  .replace(
    'settings: toSharedSettings(settings),',
    'settings: { ...toSharedSettings(settings), downloadSubtitles: options.downloadSubs ?? settings.downloadSubtitles },'
  )
fs.writeFileSync(p, s)
p = 'apps/extension/entrypoints/popup/App.tsx'
s = fs
  .readFileSync(p, 'utf8')
  .replace(
    'const [failed,setFailed]',
    'const [downloadSubs,setDownloadSubs]=useState(false)\n  const [failed,setFailed]'
  )
s = s.replace('bitrate:Number(bitrate),start:', 'bitrate:Number(bitrate),downloadSubs,start:')
s = s.replace(
  '<label><input type="checkbox" checked={clip}',
  '<label><input type="checkbox" checked={downloadSubs} onChange={e=>setDownloadSubs(e.target.checked)}/> Include subtitles (uses desktop language settings; site limits may apply)</label><label><input type="checkbox" checked={clip}'
)
fs.writeFileSync(p, s)
