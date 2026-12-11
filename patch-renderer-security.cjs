'use strict'
const fs = require('node:fs')
let p = 'apps/desktop/src/main/ipc/index.ts',
  s = fs
    .readFileSync(p, 'utf8')
    .replace("import path from 'node:path'\n", '')
    .replace("import { pathToFileURL } from 'node:url'\n", '')
s = s.replace(
  "pathToFileURL(path.join(import.meta.dirname, '../renderer/index.html')).href",
  "'vidbee://renderer/index.html'"
)
fs.writeFileSync(p, s)
p = 'apps/desktop/src/main/index.ts'
s = fs
  .readFileSync(p, 'utf8')
  .replace('webSecurity: false // Allow drag regions to work', 'webSecurity: true')
fs.writeFileSync(p, s)
