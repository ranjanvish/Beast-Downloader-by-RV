'use strict'
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  { stripTypeScriptTypes } = require('node:module')
const src = fs.readFileSync('apps/extension/entrypoints/popup/App.tsx', 'utf8')
const start = src.indexOf('  const saveImages =')
const end = src.indexOf('  useEffect(() => {', start)
const code = `${stripTypeScriptTypes(src.slice(start, end))};this.prepare=saveImages`
async function check(allowed, stale = false) {
  let pending,
    prepared,
    requests = 0
  const url = 'https://i.pinimg.com/test.jpg'
  const context = {
    useEffectEvent: (callback) => callback,
    selected: [url],
    failed: [],
    images: [{ url, title: 'Picture' }],
    imageVariant: {},
    imageKey: 'key',
    currentImageKey: { current: 'key' },
    output: 'original',
    zip: false,
    publicUrl: () => true,
    URL,
    Blob,
    run: (f) => {
      pending = f()
    },
    browser: {
      permissions: {
        contains: async () => allowed,
        request: async () => {
          requests++
          return true
        }
      }
    },
    imageBlob: async () => {
      if (stale) {
        context.currentImageKey.current = 'changed'
      }
      return new Blob(['12345'], { type: 'image/jpeg' })
    },
    safeName: (s) => s,
    setMessage: () => {},
    setFailed: () => {},
    setPrepared: (v) => {
      prepared = v
    },
    makeZip: async () => {
      throw new Error('unexpected ZIP')
    }
  }
  vm.runInNewContext(code, context)
  context.prepare(false, true)
  if (allowed) {
    await pending
    if (stale) {
      assert.equal(prepared, undefined)
    } else {
      assert.equal(prepared.files[0].blob.size, 5)
      assert.equal(prepared.files[0].name, 'Picture.jpg')
    }
  } else {
    await assert.rejects(pending, /access is needed/)
    assert.equal(requests, 0)
  }
}
;(async () => {
  await check(true)
  await check(false)
  await check(true, true)
  console.log(
    'PASS: automatic exact blob size, no background permission prompt, stale selection cannot turn ready.'
  )
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
