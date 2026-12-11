'use strict'
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { EventEmitter } = require('node:events')
const { stripTypeScriptTypes } = require('node:module')
const code = stripTypeScriptTypes(
  fs.readFileSync(path.join(__dirname, '../src/main/lib/beast-media-probe.ts'), 'utf8')
)
  .replace(/^import .*$/gm, '')
  .replace('export async function', 'async function')
function harness(responses) {
  const requests = []
  function request(_url, options, callback) {
    requests.push(options)
    assert.equal(options.headers.Range, options.method === 'HEAD' ? undefined : 'bytes=0-0')
    assert.equal(options.headers['Accept-Encoding'], 'identity')
    const req = new EventEmitter()
    req.end = () => {
      const fixture = responses.shift()
      assert.ok(fixture, 'unexpected network request')
      const res = new EventEmitter()
      res.statusCode = fixture.status
      res.headers = fixture.headers
      res.destroy = () => {}
      callback(res) // No response body: header-only completion must not hang.
    }
    return req
  }
  const ctx = {
    httpRequest: request,
    httpsRequest: request,
    lookup: async (host) => [
      { address: host === 'private.example' ? '127.0.0.1' : '93.184.216.34', family: 4 }
    ],
    isExtensionSourceUrl: (s) => s.startsWith('https://'),
    URL,
    AbortSignal
  }
  vm.runInNewContext(`${code};this.probe=probeMedia`, ctx)
  return { probe: () => ctx.probe('https://media.example/a'), requests }
}
for (const mime of ['audio/mp4', 'video/mp4', 'image/png', 'image/jpeg']) {
  test(`${mime}: reads exact total from one-byte range headers`, async () => {
    const h = harness([
      {
        status: 206,
        headers: {
          'content-type': mime,
          'content-range': 'bytes 0-0/38302202',
          'content-length': '1'
        }
      }
    ])
    assert.equal((await h.probe()).bytes, 38_302_202)
  })
}
test('servers ignoring Range return their complete size without downloading the body', async () => {
  const h = harness([
    { status: 200, headers: { 'content-type': 'image/png', 'content-length': '2084583' } }
  ])
  assert.equal((await h.probe()).bytes, 2_084_583)
})
test('Range rejection retries HEAD, with no Range header', async () => {
  const h = harness([
    { status: 405, headers: {} },
    { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': '4444' } }
  ])
  assert.equal((await h.probe()).bytes, 4444)
  assert.deepEqual(
    h.requests.map((r) => r.method),
    ['GET', 'HEAD']
  )
})
test('HTML errors, unknown range totals and compressed sizes never become fake exact sizes', async () => {
  for (const response of [
    { status: 200, headers: { 'content-type': 'text/html', 'content-length': '100' } },
    {
      status: 206,
      headers: {
        'content-type': 'video/mp4',
        'content-range': 'bytes 0-0/*',
        'content-length': '1'
      }
    },
    {
      status: 200,
      headers: { 'content-type': 'video/mp4', 'content-length': '400', 'content-encoding': 'gzip' }
    }
  ]) {
    assert.equal((await harness([response]).probe()).bytes, undefined)
  }
})
test('public redirect cannot reach a private IP', async () => {
  const h = harness([{ status: 302, headers: { location: 'https://private.example/a' } }])
  await assert.rejects(h.probe(), /Private/)
  assert.equal(h.requests.length, 1)
})
