'use strict'
const path = require('node:path')
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  { stripTypeScriptTypes } = require('node:module')
const s = fs.readFileSync(
  path.resolve(
    __dirname,
    '../../..',
    'apps/desktop/src/renderer/src/components/download/AllInOneDownloads.tsx'
  ),
  'utf8'
)
const code = stripTypeScriptTypes(
  s.slice(s.indexOf('  const fetchQueue ='), s.indexOf('  const applyBulk ='))
)
let calls = [],
  text = '',
  message = '',
  clip = 'https://example.com/c'
const c = {
  useRef: (v) => ({ current: v }),
  text,
  setPage: () => {},
  setQuery: () => {},
  setFilter: () => {},
  setBusy: () => {},
  setText: (f) => {
    text = f(text)
  },
  setMessage: (v) => {
    message = v
  },
  refresh: async () => {},
  t: (k) => k,
  navigator: { clipboard: { readText: async () => clip } },
  ipcServices: {
    app: { readPasteText: async () => clip },
    batch: {
      execute: async (action, body) => {
        calls.push([action, body?.text])
        await new Promise((r) => setTimeout(r, 2))
        return { added: 1, duplicates: 0, invalid: [] }
      }
    }
  }
}
vm.runInNewContext(`${code};this.fetchLinks=fetchLinks;this.clipboardFetch=clipboardFetch`, c)
;(async () => {
  await Promise.all([c.fetchLinks('https://example.com/a'), c.fetchLinks('https://example.com/b')])
  assert.deepEqual(
    calls.map((x) => x[0]),
    ['add', 'fetch', 'add', 'fetch']
  )
  await c.clipboardFetch()
  assert.equal(calls[4][1], clip)
  clip = ''
  await c.clipboardFetch()
  assert.equal(message, 'batch.clipboardEmpty')
  assert.equal(calls.length, 6)
  console.log(
    'PASS: rapid pastes serialized, clipboard fetched, empty clipboard leaves queue unchanged.'
  )
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
