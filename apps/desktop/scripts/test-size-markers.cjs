'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { stripTypeScriptTypes } = require('node:module')
const esbuild = require('esbuild')
const dir = fs.mkdtempSync(path.resolve(__dirname, '../../../work-temp/size-markers-'))
for (const [name, file] of Object.entries({
  markers: 'shared/clip-markers',
  labels: 'renderer/src/components/download/workspace/mediaSize'
})) {
  esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, `../src/${file}.ts`)],
    outfile: path.join(dir, `${name}.cjs`),
    bundle: true,
    platform: 'node',
    format: 'cjs'
  })
}
const { markClipBoundary: mark } = require(path.join(dir, 'markers.cjs'))
const { trackBytes, trackLabel } = require(path.join(dir, 'labels.cjs'))
test('end before old start adjusts start to zero and preserves the exact requested end', () => {
  assert.deepEqual(mark('end', 4.902, 35.2404, 35.24, '7.761', '13.144'), {
    start: '00:00:00.000',
    end: '00:00:04.902',
    adjusted: true
  })
})
test('start past old end extends end to full length; existing valid boundaries stay unchanged', () => {
  assert.deepEqual(mark('start', 14.125, 35.2404, 35.24, '7.761', '13.144'), {
    start: '00:00:14.125',
    end: '00:00:35.240',
    adjusted: true
  })
  assert.deepEqual(mark('start', 2.501, 35.24, 35.24, '7.761', '13.144'), {
    start: '00:00:02.501',
    end: '00:00:13.144',
    adjusted: false
  })
})
test('endpoint and millisecond rounding cannot produce zero/reversed or out-of-duration ranges', () => {
  assert.equal(mark('end', 0, 35.24, 35.24, '', ''), null)
  assert.equal(mark('start', 35.2399, 35.24, 35.24, '', ''), null)
  assert.equal(mark('end', Number.NaN, 35, 35, '', ''), null)
  assert.equal(mark('start', 1, Number.POSITIVE_INFINITY, 35, '', ''), null)
  assert.deepEqual(mark('end', 35.2408, 35.2408, 35.2406, '', ''), {
    start: '00:00:00.000',
    end: '00:00:35.240',
    adjusted: false
  })
  assert.deepEqual(mark('end', 1.0001, 35, 35, '1', ''), {
    start: '00:00:00.000',
    end: '00:00:01.000',
    adjusted: true
  })
})
test('source bytes take precedence; audio bitrate estimates are labeled approximate', () => {
  assert.equal(trackBytes({ filesize: 123, filesize_approx: 456 }), 123)
  assert.equal(trackBytes({ filesize: -1, filesize_approx: 456 }), 456)
  assert.equal(trackBytes({ abr: 128, vcodec: 'none' }, 10), 160_000)
  assert.match(trackLabel({ abr: 128, vcodec: 'none' }, 10), /^≈ /)
  assert.doesNotMatch(trackLabel({ filesize: 160_000 }), /≈/)
  assert.equal(trackLabel({}), 'Size determined during download')
})
function cacheHarness(probe) {
  let now = 1000
  const code = stripTypeScriptTypes(
    fs.readFileSync(path.join(__dirname, '../src/main/lib/media-size-cache.ts'), 'utf8')
  )
    .replace(/^import .*$/gm, '')
    .replace(/export /g, '')
  const ctx = { probeMedia: probe, Date: { now: () => now } }
  vm.runInNewContext(`${code};this.cached=cachedMediaSize;this.sizes=formatSizes`, ctx)
  return {
    ...ctx,
    advance: (ms) => {
      now += ms
    }
  }
}
test('shared size cache deduplicates, bounds concurrency to four and retries failures after expiry', async () => {
  let active = 0,
    maximum = 0,
    calls = 0
  const h = cacheHarness(async (url) => {
    calls++
    active++
    maximum = Math.max(maximum, active)
    await new Promise((r) => setTimeout(r, 5))
    active--
    return url === 'fail' ? { available: false } : { available: true, bytes: 500 }
  })
  await Promise.all([
    ...Array.from({ length: 12 }, (_, i) => h.cached(`url${i}`)),
    h.cached('url0')
  ])
  assert.equal(maximum, 4)
  assert.equal(calls, 12)
  await h.cached('fail')
  await h.cached('fail')
  assert.equal(calls, 13)
  h.advance(11_000)
  await h.cached('fail')
  assert.equal(calls, 14)
})
test('manifest bytes never masquerade as video size; exact metadata avoids requests', async () => {
  let calls = 0
  const h = cacheHarness(async () => {
    calls++
    return { available: true, bytes: 1000 }
  })
  const formats = [
    { format_id: 'known', filesize: 500, url: 'https://example.test/v' },
    { format_id: 'hls', protocol: 'm3u8_native', url: 'https://example.test/x' },
    { format_id: 'dash', url: 'https://example.test/media.mpd' },
    { format_id: 'direct', protocol: 'https', url: 'https://example.test/audio.m4a' }
  ]
  const result = await h.sizes(
    { formats },
    formats.map((f) => f.format_id)
  )
  assert.equal(result.known, 500)
  assert.equal(result.hls, undefined)
  assert.equal(result.dash, undefined)
  assert.equal(result.direct, 1000)
  assert.equal(calls, 1)
})
