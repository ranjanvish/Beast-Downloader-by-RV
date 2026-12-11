'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test, after } = require('node:test')
const esbuild = require('esbuild')
const root = path.resolve(__dirname, '../../..')
const work = fs.mkdtempSync(path.join(root, 'work-temp/preview-tests-'))
const state = {
  items: [],
  info: { id: 'v', title: 'Video', formats: [] },
  reads: 0,
  calls: [],
  handler: undefined,
  private: false
}
globalThis.__previewTest = state
const originalFetch = globalThis.fetch
globalThis.fetch = async (url, options) => {
  state.calls.push({ url, options })
  if (state.transient > 0) {
    state.transient--
    return new Response(null, { status: 403 })
  }
  if (state.blocked?.has(url)) {
    return new Response(null, { status: 403 })
  }
  if (state.expired) {
    state.expired = false
    return new Response(null, { status: 403 })
  }
  if (state.redirect) {
    const target = state.redirect
    state.redirect = undefined
    return new Response(null, { status: 302, headers: { location: target } })
  }
  return new Response('media-bytes', {
    status: 206,
    headers: { 'Content-Range': 'bytes 0-10/100', 'Content-Type': 'video/mp4' }
  })
}
after(() => {
  globalThis.fetch = originalFetch
})
async function build() {
  await esbuild.build({
    entryPoints: [path.join(root, 'apps/desktop/src/main/lib/mixed-preview.ts')],
    outfile: path.join(work, 'preview.cjs'),
    platform: 'node',
    format: 'cjs',
    bundle: true,
    logLevel: 'silent',
    plugins: [
      {
        name: 'preview-host',
        setup(build) {
          build.onResolve(
            {
              filter:
                /^(electron|node:dns\/promises|node:timers\/promises)$|\.\/mixed-batch-host$|\.\/yt-dlp-info$|\.\/download-library$/
            },
            (args) => ({ path: args.path, namespace: 'test' })
          )
          build.onLoad({ filter: /.*/, namespace: 'test' }, (args) => ({
            contents:
              args.path === 'electron'
                ? `exports.protocol={handle:(_scheme,handler)=>globalThis.__previewTest.handler=handler};exports.net={fetch:async(url,options)=>{globalThis.__previewTest.calls.push({url,options});return new Response('media-bytes',{status:206,headers:{'Content-Range':'bytes 0-10/100','Content-Type':'video/mp4'}})}};`
                : args.path === 'node:timers/promises'
                  ? 'exports.setTimeout=async(_ms,_value,{signal})=>{signal.throwIfAborted();globalThis.__previewTest.waits=(globalThis.__previewTest.waits||0)+1}'
                  : args.path === 'node:dns/promises'
                    ? `exports.lookup=async()=>[{family:4,address:globalThis.__previewTest.private?'127.0.0.1':'142.250.1.1'}]`
                    : args.path.endsWith('download-library')
                      ? 'exports.savedDownloadForPreview=async()=>undefined'
                      : args.path.endsWith('mixed-batch-host')
                        ? 'exports.getMixedBatch=()=>({items:globalThis.__previewTest.items});exports.sizeInfo=async()=>{globalThis.__previewTest.reads++;return structuredClone(globalThis.__previewTest.info)}'
                        : 'exports.fetchVideoInfo=async()=>{globalThis.__previewTest.reads++;return structuredClone(globalThis.__previewTest.info)}'
          }))
        }
      }
    ]
  })
  return require(path.join(work, 'preview.cjs'))
}
const modulePromise = build()
test('preview chooses compatible progressive media, separates audio when necessary and ignores storyboards', async () => {
  const api = await modulePromise
  const info = {
    id: 'v',
    title: 'V',
    formats: [
      {
        format_id: 'sb',
        url: 'https://example.com/sb',
        ext: 'mhtml',
        vcodec: 'none',
        acodec: 'none',
        format_note: 'storyboard'
      },
      {
        format_id: 'v',
        url: 'https://example.com/video',
        ext: 'mp4',
        height: 720,
        vcodec: 'h264',
        acodec: 'none'
      },
      {
        format_id: 'a',
        url: 'https://example.com/audio',
        ext: 'm4a',
        vcodec: 'none',
        acodec: 'aac'
      },
      {
        format_id: 'hls',
        url: 'https://example.com/m3u8',
        ext: 'mp4',
        vcodec: 'h264',
        acodec: 'aac',
        protocol: 'm3u8_native'
      }
    ]
  }
  let selected = api.selectPreviewStreams(info)
  assert.equal(selected.video.format_id, 'v')
  assert.equal(selected.audio.format_id, 'a')
  info.formats.push({
    format_id: 'combined',
    url: 'https://example.com/combined',
    ext: 'mp4',
    height: 360,
    vcodec: 'h264',
    acodec: 'aac'
  })
  selected = api.selectPreviewStreams(info)
  assert.equal(selected.video.format_id, 'combined')
  assert.equal(selected.audio, undefined)
})
test('preview URLs belong to workspace entries, refresh expired metadata and preserve range streaming', async () => {
  const api = await modulePromise
  const id = '01234567-1111-4222-8333-012345678901'
  state.items = [
    { id, sourceUrl: 'https://example.com/movie', kind: 'video', options: { output: 'video' } }
  ]
  state.info = {
    id: 'v',
    title: 'V',
    formats: [
      {
        format_id: 'v',
        url: 'https://example.com/video',
        ext: 'mp4',
        height: 720,
        vcodec: 'h264',
        acodec: 'aac'
      }
    ]
  }
  const first = await api.mixedPreview(id)
  assert.equal(first.src, `batch-media://${id}/video?format=v`)
  await api.mixedPreview(id)
  assert.equal(state.reads, 1)
  await api.mixedPreview(id, true)
  assert.equal(state.reads, 2)
  api.registerMixedPreviewProtocol()
  const result = await state.handler(new Request(first.src, { headers: { range: 'bytes=0-10' } }))
  assert.equal(result.status, 206)
  assert.equal(result.headers.get('content-range'), 'bytes 0-10/100')
  assert.equal(result.headers.get('cache-control'), 'no-store')
  assert.equal(state.calls.at(-1).options.headers.get('range'), 'bytes=0-10')
  assert.equal(await result.text(), 'media-bytes')
  const beforeRefresh = state.reads
  state.expired = true
  const recovered = await state.handler(
    new Request(first.src, { headers: { range: 'bytes=10-20' } })
  )
  assert.equal(recovered.status, 206)
  assert.equal(state.reads, beforeRefresh + 1)
  assert.equal(state.calls.at(-1).options.headers.get('range'), 'bytes=10-20')
  const now = Date.now
  try {
    Date.now = () => now() + 300_000
    assert.equal((await state.handler(new Request(first.src))).status, 206)
  } finally {
    Date.now = now
  }
  state.private = true
  assert.equal((await state.handler(new Request(first.src))).status, 502)
  state.private = false
  assert.equal((await state.handler(new Request('batch-media://missing/saved'))).status, 404)
  state.items[0].filePath = path.join(work, 'owned.mp4')
  fs.writeFileSync(state.items[0].filePath, Buffer.alloc(100, 7))
  const local = await api.mixedPreview(id)
  assert.equal(local.src, `batch-media://${id}/saved`)
  const original = await api.mixedPreview(id, false, true)
  assert.equal(original.src, `batch-media://${id}/video?format=v`)
  const savedRange = await state.handler(
    new Request(local.src, { headers: { range: 'bytes=50-60' } })
  )
  assert.equal(savedRange.status, 206)
  assert.equal(savedRange.headers.get('content-range'), 'bytes 50-60/100')
  assert.equal((await savedRange.arrayBuffer()).byteLength, 11)
  assert.equal(savedRange.headers.get('access-control-allow-origin'), '*')
  assert.equal(
    (await state.handler(new Request(local.src, { headers: { range: 'bytes=200-' } }))).status,
    416
  )
  const quality = first.qualities[0]
  await state.handler(new Request(quality.src))
  assert.equal(state.calls.at(-1).url, 'https://example.com/video')
  assert.equal(
    (await state.handler(new Request(`batch-media://${id}/video?format=unknown`))).status,
    404
  )
  await assert.rejects(() => api.mixedPreview('missing'))
})

test('forbidden advertised preview falls back to a verified format and pins its byte identity', async () => {
  const api = await modulePromise
  const id = 'fallback-video'
  state.items = [
    { id, sourceUrl: 'https://example.com/movie', kind: 'video', options: { output: 'video' } }
  ]
  state.info = {
    id,
    title: 'Video',
    formats: [
      {
        format_id: 'combined',
        url: 'https://example.com/forbidden',
        ext: 'mp4',
        height: 360,
        vcodec: 'h264',
        acodec: 'aac'
      },
      {
        format_id: '720',
        url: 'https://example.com/720',
        ext: 'mp4',
        height: 720,
        vcodec: 'h264',
        acodec: 'none'
      },
      {
        format_id: 'audio',
        url: 'https://example.com/audio',
        ext: 'm4a',
        vcodec: 'none',
        acodec: 'aac'
      }
    ]
  }
  state.blocked = new Set(['https://example.com/forbidden'])
  try {
    const [one, two] = await Promise.all([api.mixedPreview(id), api.mixedPreview(id)])
    assert.equal(one.qualityId, '720')
    assert.equal(one.src, `batch-media://${id}/video?format=720`)
    assert.equal(one.audioSrc, `batch-media://${id}/audio?format=720`)
    assert.deepEqual(one, two)
    state.blocked.add('https://example.com/720')
    await assert.rejects(api.mixedPreview(id, true), /No accessible preview/)
  } finally {
    state.blocked = undefined
  }
})

test('remote previews follow public redirects and revalidate each redirect target', async () => {
  const api = await modulePromise
  state.calls = []
  state.redirect = 'https://example.com/final.mp4'
  const response = await api.fetchPublicPreviewResource(
    'https://example.com/initial.mp4',
    new Headers({ Range: 'bytes=0-10' }),
    new AbortController().signal
  )
  assert.equal(response.status, 206)
  assert.equal(state.calls.length, 2)
  assert.equal(state.calls[1].url, 'https://example.com/final.mp4')
  assert.equal(state.calls[1].options.redirect, 'manual')
  state.redirect = 'http://127.0.0.1/private'
  await assert.rejects(() =>
    api.fetchPublicPreviewResource(
      'https://example.com/initial.mp4',
      new Headers(),
      new AbortController().signal
    )
  )
})

test('fresh YouTube CDN signatures retry the same bytes before refreshing metadata', async () => {
  const api = await modulePromise
  state.calls = []
  state.waits = 0
  state.transient = 2
  const reads = state.reads
  const url = 'https://rr1.googlevideo.com/videoplayback?itag=18'
  const result = await api.fetchPublicPreviewResource(
    url,
    new Headers({ Range: 'bytes=500-' }),
    new AbortController().signal
  )
  assert.equal(result.status, 206)
  assert.equal(state.waits, 2)
  assert.equal(state.reads, reads)
  assert.equal(state.calls.length, 3)
  assert.ok(
    state.calls.every(
      (call) => call.url === url && call.options.headers.get('range') === 'bytes=500-'
    )
  )
  const controller = new AbortController()
  controller.abort()
  state.transient = 1
  await assert.rejects(
    api.fetchPublicPreviewResource(url, new Headers(), controller.signal),
    /abort/i
  )
  state.transient = 0
})
