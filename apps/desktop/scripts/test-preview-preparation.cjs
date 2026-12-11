'use strict'
const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  esbuild = require('esbuild')
const root = path.resolve(__dirname, '../../..'),
  dir = fs.mkdtempSync(path.join(root, 'work-temp/prewarm-'))
esbuild.buildSync({
  entryPoints: [path.join(root, 'apps/desktop/src/main/lib/preview-buffer.ts')],
  outfile: `${dir}/buffer.cjs`,
  bundle: true,
  platform: 'node'
})
const { bufferPreview, bufferedPreview } = require(`${dir}/buffer.cjs`)
const response = (size, total = size + 100) =>
  new Response(new Uint8Array(size), {
    status: 206,
    headers: { 'content-range': `bytes 0-${size - 1}/${total}`, 'content-type': 'video/mp4' }
  })
test('cached prefixes preserve range identity and never claim the prefix is the full movie', async () => {
  await bufferPreview('a', response(100, 9999), 100)
  const r = bufferedPreview('a', 'bytes=10-')
  assert.equal(r.status, 206)
  assert.equal(r.headers.get('content-range'), 'bytes 10-99/9999')
  assert.equal((await r.arrayBuffer()).byteLength, 90)
  assert.equal(bufferedPreview('a', 'bytes=100-'), undefined)
  await bufferPreview('oversized', response(101), 100)
  assert.equal(bufferedPreview('oversized', 'bytes=0-'), undefined)
  await bufferPreview('ignores-range', new Response(new Uint8Array(100)), 100)
  assert.equal(bufferedPreview('ignores-range', 'bytes=0-'), undefined)
})
test('cache evicts at twelve MiB and expires after two minutes', async () => {
  for (let i = 0; i < 4; i++) {
    await bufferPreview(`large${i}`, response(4 * 1024 * 1024), 4 * 1024 * 1024)
  }
  assert.equal(bufferedPreview('large0', 'bytes=0-'), undefined)
  assert.ok(bufferedPreview('large3', 'bytes=0-'))
  const now = Date.now
  Date.now = () => now() + 120_001
  try {
    assert.equal(bufferedPreview('large3', 'bytes=0-'), undefined)
  } finally {
    Date.now = now
  }
})
test('preparation reuses promises, serializes speculation and stops it for foreground playback', async () => {
  global.document = { hidden: false }
  global.calls = []
  global.requests = []
  await esbuild.build({
    entryPoints: [
      path.join(
        root,
        'apps/desktop/src/renderer/src/components/download/workspace/previewPreparation.ts'
      )
    ],
    outfile: `${dir}/prepare.cjs`,
    bundle: true,
    platform: 'node',
    plugins: [
      {
        name: 'ipc',
        setup(b) {
          b.onResolve({ filter: /\/lib\/ipc$/ }, (a) => ({ path: a.path, namespace: 'mock' }))
          b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
            contents: `export const ipcServices={batch:{preview:async(id)=>{global.calls.push(id);return {kind:'video',src:'batch-media://'+id+'/video'}}}}`
          }))
        }
      }
    ]
  })
  const fetch = global.fetch
  global.fetch = async (url) => {
    global.requests.push(url)
    return new Response(null, { status: 204 })
  }
  try {
    const p = require(`${dir}/prepare.cjs`)
    const a = p.preparePreview('a', true)
    assert.equal(a, p.preparePreview('a', true))
    await a
    assert.deepEqual(global.calls, ['a'])
    p.warmPreview('b', true)
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(global.requests.length, 1)
    p.previewForeground(true)
    p.warmPreview('c', true, true)
    await new Promise((r) => setTimeout(r, 10))
    assert.ok(!global.calls.includes('c'))
    p.previewForeground(false)
    document.hidden = true
    p.warmPreview('d', true)
    assert.ok(!global.calls.includes('d'))
  } finally {
    global.fetch = fetch
    Reflect.deleteProperty(global, 'document')
  }
})
