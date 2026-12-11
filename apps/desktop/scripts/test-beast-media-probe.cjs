'use strict'
const path = require('node:path')
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  { EventEmitter } = require('node:events'),
  { stripTypeScriptTypes } = require('node:module')
let hits = 0,
  fixture
function request(_url, options, callback) {
  hits++
  assert.equal(options.headers.Range, 'bytes=0-0')
  const req = new EventEmitter()
  req.end = () => {
    const res = new EventEmitter()
    res.statusCode = fixture.status
    res.headers = fixture.headers
    res.destroy = () => {}
    callback(res)
    queueMicrotask(() => res.emit('data', Buffer.from('x')))
  }
  return req
}
const code = stripTypeScriptTypes(
  fs.readFileSync(
    path.resolve(__dirname, '../../..', 'apps/desktop/src/main/lib/beast-media-probe.ts'),
    'utf8'
  )
)
  .replace(/^import .*$/gm, '')
  .replace('export async function', 'async function')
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
;(async () => {
  fixture = {
    status: 206,
    headers: { 'content-type': 'audio/mp4', 'content-range': 'bytes 0-0/123456' }
  }
  let r = await ctx.probe('https://media.example/a')
  assert.equal(r.available, true)
  assert.equal(r.bytes, 123_456)
  fixture = { status: 200, headers: { 'content-type': 'text/html', 'content-length': '100' } }
  r = await ctx.probe('https://media.example/a')
  assert.equal(r.available, false)
  fixture = {
    status: 206,
    headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-0/*' }
  }
  r = await ctx.probe('https://media.example/a')
  assert.equal(r.available, true)
  assert.equal(r.bytes, undefined)
  fixture = { status: 302, headers: { location: 'https://private.example/a' } }
  const before = hits
  await assert.rejects(ctx.probe('https://media.example/a'), /Private/)
  assert.equal(hits, before + 1)
  console.log(
    'PASS: exact range size, HTML rejection, unknown size honesty, public DNS pinning and private redirect rejection.'
  )
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
