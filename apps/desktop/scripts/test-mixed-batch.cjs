'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')
const root = path.resolve(__dirname, '../../..')
const scratch = fs.mkdtempSync(path.join(root, 'work-temp/mixed-batch-tests-'))
esbuild.buildSync({
  entryPoints: [
    path.join(root, 'apps/desktop/src/main/lib/mixed-batch.ts'),
    path.join(root, 'apps/desktop/src/shared/mixed-download.ts'),
    path.join(root, 'apps/desktop/workspace-source-resolve.ts')
  ],
  outdir: scratch,
  outbase: path.join(root, 'apps/desktop'),
  platform: 'node',
  format: 'cjs',
  bundle: true,
  logLevel: 'silent',
  outExtension: { '.js': '.cjs' }
})
const { MixedBatch } = require(path.join(scratch, 'src/main/lib/mixed-batch.cjs'))
const helpers = require(path.join(scratch, 'src/shared/mixed-download.cjs'))
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (predicate) => {
  for (let i = 0; i < 1600; i++) {
    if (predicate()) {
      return
    }
    await delay(5)
  }
  assert.fail('Timed out waiting for batch state')
}
const video = {
  id: 'movie',
  title: 'Test video',
  thumbnail: 'https://example.com/cover.jpg',
  thumbnails: [
    { url: 'https://example.com/cover-small.jpg', width: 320 },
    { url: 'https://example.com/cover.jpg', width: 1280 }
  ],
  duration: 30,
  formats: [
    { format_id: 'v360', ext: 'mp4', width: 640, height: 360, vcodec: 'h264', acodec: 'none' },
    { format_id: 'v720', ext: 'mp4', width: 1280, height: 720, vcodec: 'h264', acodec: 'none' },
    { format_id: 'v1080', ext: 'mp4', width: 1920, height: 1080, vcodec: 'h264', acodec: 'none' },
    { format_id: 'a', ext: 'm4a', vcodec: 'none', acodec: 'aac', language: 'en' }
  ]
}

test('thumbnail-only and optional separate cover obey bulk and individual settings', async () => {
  const { batch, admitted, savedImages, tasks } = make()
  const result = batch.add('https://example.com/first\nhttps://example.com/second')
  batch.fetch(result.ids)
  await waitFor(() => batch.items.every((row) => row.status === 'ready'))
  assert.equal(batch.bulk({ output: 'image', imageOutput: 'png' }).changed, 2)
  batch.patch(result.ids[1], { output: 'video', saveThumbnail: true })
  assert.equal(batch.start(result.ids).queued, 2)
  await waitFor(() => savedImages.length === 2 && admitted.length === 1)
  assert.equal(savedImages[0].options.output, 'image')
  assert.equal(admitted[0].embedAudioCover, false)
  assert.equal(admitted[0].embedVideoCover, false)
  assert.ok(batch.items.find((row) => row.id === result.ids[1]).thumbnailPath)
  for (const task of tasks.values()) {
    task.status = 'completed'
  }
  batch.dispose()
})
const audio = {
  id: 'song',
  title: 'Test audio',
  duration: 30,
  formats: [{ format_id: 'a', ext: 'mp3', vcodec: 'none', acodec: 'mp3' }]
}
const make = (overrides = {}, saved = []) => {
  const tasks = new Map(),
    admitted = [],
    savedImages = []
  const dependencies = {
    videoInfo: async (url) =>
      url.endsWith('.mp3') ? structuredClone(audio) : structuredClone(video),
    images: async (url) => ({
      pageUrl: url,
      images: [
        {
          url,
          title: 'Test image',
          width: 640,
          height: 360,
          variants: [{ url: `${url}?size=large`, width: 1600 }]
        }
      ]
    }),
    saveImage: async (row) => {
      savedImages.push(row)
      return `/saved/${row.id}.png`
    },
    startMedia: async (row) => {
      const id = `task-${row.id}`
      admitted.push(helpers.mixedMediaOptions(row))
      tasks.set(id, { status: 'running', progress: 50 })
      return id
    },
    mediaState: (id) => tasks.get(id),
    cancelMedia: async (id) => {
      tasks.set(id, { status: 'cancelled', progress: 0 })
    },
    resumeMedia: async (id) => {
      tasks.set(id, { status: 'running', progress: 0 })
    },
    persist: () => {},
    ...overrides
  }
  return { batch: new MixedBatch(dependencies, saved), tasks, admitted, savedImages }
}

test('explicit audio formats and bitrate reach downloads with either queue preset and survive restore', async () => {
  const { batch } = make()
  try {
    const { ids } = batch.add('https://example.com/song.mp3')
    batch.fetch(ids)
    await waitFor(() => batch.items[0].status === 'ready')
    for (const audioOutput of helpers.audioOutputs) {
      batch.patch(ids[0], { audioOutput, audioBitrate: 192 })
      for (const preset of [false, true]) {
        const options = helpers.mixedMediaOptions(batch.items[0], preset)
        assert.equal(options.audioFormat, audioOutput === 'original' ? '' : audioOutput)
        assert.equal(
          options.audioBitrate,
          helpers.supportsAudioBitrate(audioOutput) ? 192 : undefined
        )
      }
    }
    const { batch: restored } = make({}, structuredClone(batch.items))
    assert.equal(helpers.mixedMediaOptions(restored.items[0], true).audioFormat, 'ogg')
    restored.dispose()
    batch.patch(ids[0], { audioOutputOverride: false })
    assert.equal(helpers.mixedMediaOptions(batch.items[0], false).audioFormat, '')
    assert.equal(helpers.mixedMediaOptions(batch.items[0], true).audioFormat, 'mp3')
  } finally {
    batch.dispose()
  }
})

test('bulk audio format overrides work without changing image outputs; original and lossless ignore bitrate', async () => {
  const { batch } = make()
  try {
    batch.add(
      'https://example.com/song.mp3\nhttps://example.com/video\nhttps://example.com/photo.jpg'
    )
    batch.fetch()
    await waitFor(() => batch.items.every((row) => row.status === 'ready'))
    for (const audioOutput of helpers.audioOutputs) {
      const result = batch.bulk({ output: 'audio', audioOutput, audioBitrate: 320 })
      assert.deepEqual(result, { changed: 3, errors: [] })
      assert.equal(batch.items[2].options.output, 'image')
      for (const row of batch.items.slice(0, 2)) {
        const options = helpers.mixedMediaOptions(row, false)
        assert.equal(options.audioFormat, audioOutput === 'original' ? '' : audioOutput)
        assert.equal(
          options.audioBitrate,
          helpers.supportsAudioBitrate(audioOutput) ? 320 : undefined
        )
      }
    }
    batch.bulk({ audioOutputOverride: false })
    assert.equal(helpers.mixedMediaOptions(batch.items[0], true).audioFormat, 'mp3')
    batch.bulk({ imageWidth: 100, imageOutput: 'webp' })
    assert.equal(batch.items[2].options.imageUrl, 'https://example.com/photo.jpg')
    assert.equal(batch.items[2].options.imageOutput, 'webp')
    batch.bulk({ imageWidth: 0 })
    assert.equal(batch.items[2].options.imageUrl, 'https://example.com/photo.jpg?size=large')
  } finally {
    batch.dispose()
  }
})

test('video containers reach downloads and codec changes cannot leave incompatible WebM selected', async () => {
  const info = structuredClone(video)
  info.formats.push(
    { format_id: 'vp9', width: 1920, height: 1080, ext: 'webm', vcodec: 'vp9', acodec: 'none' },
    { format_id: 'opus', ext: 'webm', acodec: 'opus', vcodec: 'none' }
  )
  const { batch } = make({ videoInfo: async () => info })
  try {
    const { ids } = batch.add('https://example.com/video')
    batch.fetch(ids)
    await waitFor(() => batch.items[0].status === 'ready')
    batch.patch(ids[0], { videoFormat: 'v1080', audioTrack: 'a' })
    assert.equal(helpers.mixedMediaOptions(batch.items[0], false).containerFormat, 'original')
    for (const container of ['auto', 'mp4', 'mkv']) {
      batch.patch(ids[0], { container })
      for (const preset of [false, true]) {
        const options = helpers.mixedMediaOptions(batch.items[0], preset)
        const expected = container === 'auto' ? (preset ? 'mp4' : 'original') : container
        assert.equal(options.containerFormat, expected)
        assert.equal(options.editorCompatible, expected === 'mp4')
      }
      const { batch: restored } = make({}, structuredClone(batch.items))
      assert.equal(restored.items[0].options.container, container)
      restored.dispose()
    }
    assert.throws(() => batch.patch(ids[0], { container: 'webm' }), /WebM requires/)
    batch.patch(ids[0], { videoFormat: 'vp9', audioTrack: 'opus', container: 'webm' })
    assert.equal(helpers.mixedMediaOptions(batch.items[0], true).containerFormat, 'webm')
    batch.patch(ids[0], { videoFormat: 'v720' })
    assert.equal(batch.items[0].options.container, 'auto')
    assert.equal(batch.items[0].options.videoFormat, 'v720')
    batch.patch(ids[0], { videoFormat: 'vp9', audioTrack: 'opus', container: 'webm' })
    assert.deepEqual(batch.bulk({ height: 360 }), { changed: 1, errors: [] })
    assert.equal(batch.items[0].options.container, 'auto')
    assert.equal(batch.items[0].options.videoFormat, 'v360')
  } finally {
    batch.dispose()
  }
})

test('upgrading legacy MP4 defaults keeps the queue original-source policy', () => {
  const row = {
    id: 'old',
    kind: 'video',
    title: 'Old video',
    status: 'ready',
    selected: true,
    sourceUrl: 'https://example.com/video',
    info: video,
    options: {
      ...helpers.emptyMixedOptions(),
      container: 'mp4',
      videoFormat: 'v720',
      audioTrack: 'a'
    }
  }
  const { batch } = make({}, [row])
  assert.equal(batch.items[0].options.container, 'auto')
  assert.equal(helpers.mixedMediaOptions(batch.items[0], false).containerFormat, 'original')
  assert.equal(helpers.mixedMediaOptions(batch.items[0], true).containerFormat, 'mp4')
  batch.dispose()
})

test('restored cancelled video rows recover thumbnail and can be queued individually or in bulk', async () => {
  const saved = Array.from({ length: 7 }, (_, i) => ({
    id: `old-${i}`,
    sourceUrl: `https://example.com/${i}`,
    title: `Video ${i}`,
    kind: 'video',
    status: 'cancelled',
    selected: true,
    progress: 0,
    info: structuredClone(video),
    options: { ...helpers.emptyMixedOptions(), videoFormat: 'v720', audioTrack: 'a', imageUrl: '' }
  }))
  const { batch, savedImages } = make({}, saved)
  assert.ok(batch.items.every((item) => item.options.imageUrl === video.thumbnail))
  assert.equal(batch.bulk({ output: 'image' }).changed, 7)
  assert.equal(batch.start(['old-0']).queued, 1)
  await waitFor(() => batch.items[0].status === 'completed')
  assert.equal(batch.start(saved.slice(1).map((item) => item.id)).queued, 6)
  await waitFor(() => savedImages.length === 7)
  assert.ok(savedImages.every((item) => item.options.imageUrl === video.thumbnail))
  batch.dispose()
})

test('1,000 links have bounded metadata concurrency, deduplication and pagination; one failure does not stop the rest', async () => {
  let active = 0,
    maximum = 0
  const { batch } = make({
    videoInfo: async (url) => {
      active++
      maximum = Math.max(maximum, active)
      await delay(1)
      active--
      if (url.endsWith('/17')) {
        throw new Error('HTTP 403 Forbidden')
      }
      return structuredClone(video)
    }
  })
  try {
    const urls = Array.from({ length: 1000 }, (_, i) => `https://example.com/${i}`)
    const result = batch.add([...urls, urls[0], 'not a link'].join('\n'))
    assert.equal(result.added, 1000)
    assert.equal(result.duplicates, 1)
    assert.equal(result.invalid.length, 1)
    batch.fetch()
    await waitFor(() => !batch.snapshot().fetching)
    assert.equal(maximum, 3)
    assert.equal(batch.snapshot().counts.ready, 999)
    assert.equal(batch.snapshot().counts.failed, 1)
    assert.equal(batch.snapshot().pages, 50)
    assert.equal(batch.snapshot(49).items.length, 20)
  } finally {
    batch.dispose()
  }
})

test('mixed image/audio/video rows retain separate settings, exact video selection, clips and independent progress', async () => {
  const { batch, tasks, admitted, savedImages } = make()
  try {
    batch.add(
      'https://example.com/photo.png\nhttps://example.com/song.mp3\nhttps://example.com/movie'
    )
    batch.fetch()
    await waitFor(() => !batch.snapshot().fetching)
    assert.deepEqual(
      batch.items.map((row) => row.kind),
      ['image', 'audio', 'video']
    )
    assert.equal(
      batch.bulk({
        height: 720,
        audioOutput: 'mp3',
        audioBitrate: 320,
        imageOutput: 'webp',
        folder: '/saved'
      }).changed,
      3
    )
    const movie = batch.items.find((row) => row.kind === 'video')
    assert.equal(movie.options.videoFormat, 'v720')
    assert.throws(() => batch.patch(movie.id, { start: '00:20', end: '00:10' }), /end after start/)
    batch.patch(movie.id, { start: '00:01', end: '00:02' })
    assert.equal(batch.start().queued, 3)
    await waitFor(() => admitted.length === 2 && savedImages.length === 1)
    assert.equal(savedImages[0].options.imageOutput, 'webp')
    const selected = admitted.find((row) => row.type === 'video')
    assert.equal(selected.format, 'v720+a')
    assert.equal(selected.audioFormat, '')
    assert.equal(selected.startTime, '00:01')
    assert.equal(admitted.find((row) => row.type === 'audio').audioFormat, 'mp3')
    for (const [id] of tasks) {
      tasks.set(id, { status: 'completed', progress: 100, path: `/saved/${id}.mp4` })
    }
    batch.tick()
    await waitFor(() => batch.snapshot().counts.completed === 3)
  } finally {
    batch.dispose()
  }
})

test('gallery expansion, explicit retry and duplication do not lose other entries', async () => {
  let attempts = 0
  const { batch } = make({
    videoInfo: async () => {
      throw new Error('Unsupported URL')
    },
    images: async (url) => ({
      pageUrl: url,
      images: [
        { url: 'https://example.com/a.png', title: 'A', variants: [] },
        { url: 'https://example.com/b.png', title: 'B', variants: [] }
      ]
    }),
    saveImage: async (row) => {
      if (row.title === 'A' && attempts++ === 0) {
        throw new Error('Temporary failure')
      }
      return `/saved/${row.id}.png`
    }
  })
  try {
    batch.add('https://example.com/gallery')
    batch.fetch()
    await waitFor(() => !batch.snapshot().fetching)
    assert.equal(batch.items.length, 2)
    batch.start()
    await waitFor(() => batch.snapshot().counts.failed === 1)
    batch.tick()
    await waitFor(() => batch.snapshot().counts.completed === 1)
    batch.retry()
    await waitFor(() => batch.snapshot().counts.completed === 2)
    batch.clone(batch.items[0].id)
    assert.equal(batch.items.length, 3)
    assert.equal(batch.items[2].status, 'ready')
    assert.notEqual(batch.items[0].id, batch.items[2].id)
  } finally {
    batch.dispose()
  }
})

test('restore never automatically duplicates an interrupted image; a saved paused media task resumes by its original ID', async () => {
  const first = make()
  first.batch.add('https://example.com/image.png')
  first.batch.fetch()
  await waitFor(() => !first.batch.snapshot().fetching)
  const saved = structuredClone(first.batch.items)
  first.batch.dispose()
  saved[0].status = 'downloading'
  const { batch, admitted, tasks } = make({}, saved)
  try {
    assert.equal(batch.items[0].status, 'ready')
    assert.equal(admitted.length, 0)
    batch.items.push({
      ...structuredClone(batch.items[0]),
      id: 'paused-media',
      kind: 'video',
      image: undefined,
      info: video,
      status: 'paused',
      taskId: 'original-task',
      options: { ...helpers.emptyMixedOptions(), videoFormat: 'v720', audioTrack: 'a' }
    })
    tasks.set('original-task', { status: 'paused', progress: 25 })
    batch.start(['paused-media'])
    await delay(1)
    batch.tick()
    assert.equal(admitted.length, 0)
    assert.equal(batch.items[1].taskId, 'original-task')
    assert.equal(tasks.get('original-task').status, 'running')
  } finally {
    batch.dispose()
  }
})

test('build aliases use current translations and scheduler sources rather than copied dependencies', () => {
  const { workspaceSourceAliases } = require(path.join(scratch, 'workspace-source-resolve.cjs'))
  const aliases = workspaceSourceAliases(path.join(root, 'apps/desktop'))
  assert.equal(aliases['@vidbee/i18n'], path.join(root, 'packages/i18n/src/index.ts'))
  assert.equal(
    aliases['@vidbee/task-queue/process'],
    path.join(root, 'packages/task-queue/src/process/index.ts')
  )
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(root, 'packages/i18n/src/locales/en.json'))).imageDownloads
      .images,
    'Images'
  )
})

test('playlist URLs expand to individually editable entries and are not re-added on a second paste', async () => {
  const { batch } = make({
    playlist: async () => ({
      entries: [
        { url: 'https://example.com/clip-one' },
        { url: 'https://example.com/clip-two' },
        { url: 'https://example.com/clip-three' }
      ]
    })
  })
  try {
    const url = 'https://www.youtube.com/playlist?list=PL-test'
    batch.add(url)
    batch.fetch()
    await waitFor(() => !batch.snapshot().fetching)
    assert.equal(batch.items.length, 3)
    assert.equal(batch.snapshot().counts.ready, 3)
    assert.equal(batch.add(url).duplicates, 1)
    assert.ok(batch.items.every((row) => row.pageUrl === url))
  } finally {
    batch.dispose()
  }
})

test('audio output choices reach FFmpeg correctly instead of silently forcing MP3', () => {
  const outfile = path.join(scratch, 'audio-args.cjs')
  esbuild.buildSync({
    entryPoints: [path.join(root, 'packages/downloader-core/src/yt-dlp-args.ts')],
    outfile,
    platform: 'node',
    format: 'cjs',
    bundle: true,
    logLevel: 'silent'
  })
  const { buildDownloadArgs } = require(outfile)
  for (const format of ['mp3', 'm4a', 'wav', 'flac', 'opus', 'ogg']) {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/song.mp3',
        type: 'audio',
        format: 'a',
        audioFormat: format,
        audioBitrate: 192
      },
      scratch,
      {}
    )
    assert.equal(args[args.indexOf('--audio-format') + 1], format === 'ogg' ? 'vorbis' : format)
    assert.equal(args.includes('--audio-quality'), !['wav', 'flac'].includes(format))
  }
  const best = buildDownloadArgs(
    { url: 'https://example.com/song.mp3', type: 'audio', format: 'a', audioFormat: 'mp3' },
    scratch,
    {}
  )
  assert.equal(best[best.indexOf('--audio-quality') + 1], '0')
})

test('the real chooser shows type-specific options and current translated labels in one workspace', async () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const entry = path.join(scratch, 'chooser-entry.tsx')
  fs.writeFileSync(
    entry,
    `import { AllInOneDownloads, BatchRow } from ${JSON.stringify(path.join(root, 'apps/desktop/src/renderer/src/components/download/AllInOneDownloads.tsx'))}; import { initSharedI18n } from ${JSON.stringify(path.join(root, 'packages/i18n/src/index.ts'))}; import i18n from 'i18next'; import { initReactI18next } from 'react-i18next'; export { AllInOneDownloads, BatchRow, i18n }; export const initialize = () => initSharedI18n(i18n, initReactI18next);`
  )
  await esbuild.build({
    entryPoints: [entry],
    outfile: path.join(scratch, 'chooser.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    logLevel: 'silent',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'react-i18next', 'i18next'],
    alias: { '@shared': path.join(root, 'apps/desktop/src/shared') },
    plugins: [
      {
        name: 'headless-ipc',
        setup(build) {
          build.onResolve({ filter: /\/lib\/ipc$/ }, (args) => ({
            path: args.path,
            namespace: 'headless'
          }))
          build.onLoad({ filter: /.*/, namespace: 'headless' }, () => ({
            contents: 'exports.ipcServices={images:{},batch:{},fs:{}};exports.ipcEvents={};'
          }))
        }
      }
    ]
  })
  const ui = require(path.join(scratch, 'chooser.cjs'))
  await ui.initialize()
  assert.equal(ui.i18n.t('imageDownloads.images'), 'Images')
  assert.equal(ui.i18n.t('batch.title'), 'All-in-one downloader')
  const html = renderToStaticMarkup(React.createElement(ui.AllInOneDownloads))
  assert.equal((html.match(/<textarea/g) || []).length, 1)
  assert.ok(html.includes('All-in-one downloader'))
  assert.ok(html.includes('Download'))
  assert.ok(!html.includes('imageDownloads.media'))
  const { batch } = make()
  try {
    batch.add(
      'https://example.com/photo.png\nhttps://example.com/song.mp3\nhttps://example.com/movie'
    )
    batch.fetch()
    await waitFor(() => !batch.snapshot().fetching)
    for (const row of batch.items) {
      const rendered = renderToStaticMarkup(
        React.createElement(ui.BatchRow, { entry: row, command: async () => true })
      )
      if (row.kind === 'image') {
        assert.ok(!rendered.includes('aria-label="Selected duration"'))
      } else {
        for (const [start, end, expected] of [
          ['3', '6', '00:00:03.000'],
          ['3.999', '4.000', '00:00:00.001'],
          ['0.111', '5.797', '00:00:05.686']
        ]) {
          const entry = { ...row, options: { ...row.options, start, end } }
          const marked = renderToStaticMarkup(
            React.createElement(ui.BatchRow, { entry, command: async () => true })
          )
          assert.ok(marked.includes(`aria-label="Selected duration">${expected}</output>`))
          assert.match(marked, /aria-label="Trim start slider"[^>]+step="1"[^>]+value="/)
        }
      }
      if (row.kind === 'image') {
        assert.ok(rendered.includes('aria-label="Image size"'))
        assert.ok(!rendered.includes('aria-label="Video resolution"'))
      } else if (row.kind === 'audio') {
        assert.ok(rendered.includes('aria-label="Source audio"'))
        for (const rate of [64, 80, 96, 112, 128, 160, 192, 224, 256, 320]) {
          assert.ok(rendered.includes(`value="${rate}"`))
        }
        const sample = {
          ...row,
          info: {
            ...row.info,
            formats: [
              { format_id: '251', ext: 'webm', vcodec: 'none', acodec: 'opus', abr: 139.241 }
            ]
          },
          options: { ...row.options, audioTrack: '251', audioOutput: 'mp3', audioBitrate: 320 }
        }
        const off = renderToStaticMarkup(
          React.createElement(ui.BatchRow, {
            entry: sample,
            premiereEncoding: false,
            command: async () => true
          })
        )
        assert.ok(off.includes('Original · 139.241 kbps'))
        assert.ok(!off.includes('value="320"'))
        const on = renderToStaticMarkup(
          React.createElement(ui.BatchRow, {
            entry: sample,
            premiereEncoding: true,
            command: async () => true
          })
        )
        assert.ok(on.includes('139.241 kbps source'))
        assert.ok(on.includes('value="320" selected="">320 kbps'))
        assert.ok(!on.includes('320 kbps · Original'))
        assert.ok(!rendered.includes('aria-label="Image output"'))
      } else {
        assert.ok(rendered.includes('aria-label="Video resolution"'))
        assert.ok(rendered.includes('1920×1080'))
      }
    }
  } finally {
    batch.dispose()
  }
})

test('clip times round-trip milliseconds, reject invalid ranges and exclude silent storyboards from audio', () => {
  for (const seconds of [0, 0.01, 5.125, 59.999, 60, 3599.995, 3600, 3661.25]) {
    assert.ok(Math.abs(helpers.parseClipTime(helpers.formatClipTime(seconds)) - seconds) < 0.001)
  }
  assert.equal(helpers.parseClipTime('1:02.5'), 62.5)
  assert.equal(helpers.parseClipTime('12.25'), 12.25)
  assert.ok(Number.isNaN(helpers.parseClipTime('1:99')))
  const info = structuredClone(video)
  info.formats.push({
    format_id: 'sb2',
    ext: 'mhtml',
    vcodec: 'none',
    acodec: 'none',
    format_note: 'storyboard'
  })
  assert.deepEqual(
    helpers.audioFormats(info).map((f) => f.format_id),
    ['a']
  )
  const saved = {
    id: 'restore-storyboard',
    sourceUrl: 'https://example.com/video',
    kind: 'video',
    status: 'ready',
    selected: true,
    progress: 0,
    title: 'Restored video',
    info,
    options: { ...helpers.emptyMixedOptions(), videoFormat: 'v720', audioTrack: 'sb2' }
  }
  const { batch } = make({}, [saved])
  try {
    assert.equal(batch.items[0].options.audioTrack, 'a')
    const item = batch.items[0]
    assert.throws(() =>
      helpers.validateMixedOptions(item, { ...item.options, start: '20', end: '10' })
    )
    assert.throws(() => helpers.validateMixedOptions(item, { ...item.options, end: '31' }))
    helpers.validateMixedOptions(item, {
      ...item.options,
      start: '00:00:02.125',
      end: '00:00:15.750'
    })
    const options = helpers.mixedMediaOptions({
      ...item,
      options: { ...item.options, start: '2.125', end: '15.75' }
    })
    assert.equal(options.startTime, '2.125')
    assert.equal(options.endTime, '15.75')
    assert.equal(options.selectedFormat.format_id, 'v720')
  } finally {
    batch.dispose()
  }
})

test('multiple clips validate atomically and start independently', async () => {
  const { batch, admitted } = make()
  batch.add('https://example.com/video')
  batch.fetch()
  await waitFor(() => batch.items[0].status === 'ready')
  const id = batch.items[0].id
  assert.throws(() =>
    batch.createClips(
      id,
      [
        { start: '3', end: '5' },
        { start: '9', end: '2' }
      ],
      true
    )
  )
  assert.equal(batch.items.length, 1)
  const ranges = Array.from({ length: 20 }, (_, index) => ({
    start: String(index),
    end: String(index + 1)
  }))
  assert.equal(batch.createClips(id, ranges, true).queued, 20)
  await waitFor(() => admitted.length === 3)
  assert.equal(batch.items.length, 21)
  assert.deepEqual(
    admitted.map((item) => item.startTime),
    ['0', '1', '2']
  )
  assert.equal(batch.items[0].status, 'ready')
  batch.dispose()
})

test('pause all and individual media preserve task IDs and resume existing tasks', async () => {
  let tasks
  const setup = make({
    pauseMedia: async (id) => {
      tasks.get(id).status = 'paused'
    }
  })
  tasks = setup.tasks
  const batch = setup.batch
  batch.add('https://example.com/a\nhttps://example.com/b')
  batch.fetch()
  await waitFor(() => batch.items.every((x) => x.status === 'ready'))
  batch.start()
  await waitFor(() => batch.items.every((x) => x.taskId))
  const ids = batch.items.map((x) => x.taskId)
  await batch.pauseItems(true)
  assert(batch.items.every((x) => x.status === 'paused'))
  await batch.pauseItems(false)
  assert.deepEqual(
    batch.items.map((x) => x.taskId),
    ids
  )
  assert(batch.items.every((x) => x.status === 'downloading'))
  await batch.pauseItems(true, [batch.items[0].id])
  assert.equal(batch.items[0].status, 'paused')
  assert.equal(batch.items[1].status, 'downloading')
})

test('image pause holds preparation and resumes the same image operation', async () => {
  let reached = false,
    finished = false
  const { batch } = make({
    saveImage: async (_row, checkpoint) => {
      reached = true
      await delay(60)
      await checkpoint()
      finished = true
      return '/saved/image.png'
    }
  })
  batch.add('https://example.com/photo.png')
  batch.fetch()
  await waitFor(() => batch.items[0].status === 'ready')
  batch.start()
  await waitFor(() => reached)
  await batch.pauseItems(true)
  await delay(180)
  assert.equal(finished, false)
  assert.equal(batch.items[0].status, 'paused')
  await batch.pauseItems(false)
  await waitFor(() => finished)
  assert.equal(batch.items[0].status, 'completed')
})

test('new paste groups appear first while paste order and scheduler order remain stable', () => {
  const { batch } = make()
  batch.add('https://example.com/old-a\nhttps://example.com/old-b')
  batch.add('https://example.com/new-a\nhttps://example.com/new-b')
  assert.deepEqual(
    batch.snapshot().items.map((x) => x.sourceUrl),
    [
      'https://example.com/new-a',
      'https://example.com/new-b',
      'https://example.com/old-a',
      'https://example.com/old-b'
    ]
  )
  assert.equal(batch.items[0].sourceUrl, 'https://example.com/old-a')
  batch.add('https://example.com/new-a')
  assert.equal(batch.snapshot().items[0].sourceUrl, 'https://example.com/new-a')
  const restored = make({}, structuredClone(batch.items)).batch
  assert.deepEqual(
    restored.snapshot().items.map((x) => x.id),
    batch.snapshot().items.map((x) => x.id)
  )
})

test('completed media can be trimmed and downloaded again from cached info', async () => {
  const { batch, tasks, admitted } = make()
  batch.add('https://example.com/movie')
  batch.fetch()
  await waitFor(() => batch.items[0].status === 'ready')
  const row = batch.items[0]
  batch.start([row.id])
  await waitFor(() => row.taskId)
  tasks.get(row.taskId).status = 'completed'
  batch.tick()
  assert.equal(row.status, 'completed')
  batch.patch(row.id, { start: '1', end: '5' })
  assert.equal(batch.start([row.id]).queued, 1)
  await waitFor(() => admitted.length === 2)
  assert.equal(admitted[1].title, `${row.title} (1)`)
  assert.equal(row.options.end, '5')
})

test('remove deletes a ready row and stops active media without clearing other rows', async () => {
  const { batch, tasks } = make()
  batch.add('https://example.com/one\nhttps://example.com/two')
  batch.fetch()
  await waitFor(() => batch.items.every((row) => row.status === 'ready'))
  const first = batch.items[0],
    second = batch.items[1]
  batch.start([first.id])
  batch.tick()
  await waitFor(() => Boolean(first.taskId))
  await batch.remove([first.id])
  assert.equal(tasks.get(first.taskId).status, 'cancelled')
  assert.deepEqual(
    batch.items.map((row) => row.id),
    [second.id]
  )
  await batch.remove([second.id])
  assert.equal(batch.items.length, 0)
})

test('100 clips preserve settings and drain the concurrency queue', async () => {
  const { batch, tasks, admitted } = make()
  batch.add('https://example.com/100')
  batch.fetch()
  await waitFor(() => batch.items[0].status === 'ready')
  const parent = batch.items[0]
  parent.info.duration = 100
  const expected = { ...parent.options }
  const ranges = Array.from({ length: 100 }, (_, i) => ({ start: String(i), end: String(i + 1) }))
  assert.equal(batch.createClips(parent.id, ranges, true).queued, 100)
  for (const row of batch.items.slice(1)) {
    assert.equal(row.options.audioTrack, expected.audioTrack)
    assert.equal(row.options.videoFormat, expected.videoFormat)
  }
  for (let i = 0; i < 150 && admitted.length < 100; i++) {
    await delay(5)
    for (const task of tasks.values()) {
      task.status = 'completed'
      task.progress = 100
    }
    batch.tick()
  }
  assert.equal(admitted.length, 100)
  assert.equal(new Set(batch.items.map((x) => x.id)).size, 101)
})

test('refresh replaces missing duration with newly fetched metadata', async () => {
  let count = 0
  const { batch } = make({
    videoInfo: async () => ({
      ...structuredClone(video),
      duration: ++count === 1 ? undefined : 18.294_467
    })
  })
  batch.add('https://example.com/refresh')
  batch.fetch()
  await waitFor(() => batch.items[0].status === 'ready')
  const id = batch.items[0].id
  assert.equal(batch.items[0].info.duration, undefined)
  batch.fetch([id])
  await waitFor(() => batch.items[0].status === 'ready')
  assert.equal(batch.items[0].info.duration, 18.294_467)
  assert.equal(batch.items.length, 1)
})

test('resetting one trimmed item restores full source duration for export', async () => {
  const { batch } = make()
  try {
    batch.add('https://example.com/movie\nhttps://example.com/other')
    batch.fetch()
    await waitFor(() => batch.items.every((row) => row.status === 'ready'))
    const [first, second] = batch.items
    for (const row of batch.items) {
      batch.patch(row.id, { start: '1', end: '5' })
    }
    batch.patch(first.id, { start: '', end: '' })
    const options = helpers.mixedMediaOptions(first)
    assert.equal(options.startTime, undefined)
    assert.equal(options.endTime, undefined)
    assert.equal(second.options.start, '1')
    assert.equal(second.options.end, '5')
  } finally {
    batch.dispose()
  }
})

test('numbered escaped Shorts apply distinct trim ranges and user reset survives refresh', async () => {
  const { batch } = make()
  try {
    const input = String.raw`01\. [Real Dwarf Reed Snake (Clip: 00:00–00:10)]\
https\://www\.youtube.com/shorts/P0fojfuswRA\
\
02\. [Slow-Motion Lab Track Rolling 13 km/h (Clip: 00:03–00:15)]\
https\://www\.youtube.com/shorts/4WAUrddo654`
    assert.equal(batch.add(input).added, 2)
    assert.equal(batch.add(input).duplicates, 2)
    batch.fetch()
    await waitFor(() => batch.items.every((i) => i.status === 'ready'))
    const [one, two] = batch.items
    assert.equal(one.options.end, helpers.formatClipTime(10))
    assert.equal(two.options.start, helpers.formatClipTime(3))
    assert.equal(two.options.end, helpers.formatClipTime(15))
    batch.patch(two.id, { start: '', end: '' })
    batch.fetch([two.id])
    await waitFor(() => two.status === 'ready')
    assert.equal(two.options.end, '')
  } finally {
    batch.dispose()
  }
})

test('bulk trim handles units, Hindi, chapters, duration, clamping, ambiguity, images and duplicates', async () => {
  const { batch } = make()
  try {
    const examples = [
      ['v1', '३ सेकंड से १५ सेकंड तक', 3, 15],
      ['v2', 'start 0.3s, duration 12s', 0.3, 12.3],
      ['v3', 'last 10s', 20, 30],
      ['v4', '00:03–01:15', 3, 30],
      ['v5', 'End: 15s, Start: 3s', 3, 15],
      ['v6', 'पहले 10 सेकंड', 0, 10],
      ['song.mp3', '0:01 to 0:05', 1, 5]
    ]
    for (const [url, note] of examples) {
      batch.add(`https://example.com/${url} ${note}`)
    }
    batch.add('https://example.com/bad Trim: 00:16–00:03')
    batch.add('https://example.com/pic.png first 10s')
    batch.add('https://example.com/long Clips: 00:00–00:10, 00:15–00:20')
    batch.add('https://example.com/title Clip 2 - 2024–2025, 13 km/h')
    batch.add('https://example.com/a\n00:02–00:04\nhttps://example.com/b')
    batch.fetch()
    await waitFor(() => batch.items.every((i) => i.status === 'ready'))
    for (const [url, , lo, hi] of examples) {
      const r = batch.items.find((i) => i.sourceUrl.endsWith(`/${url}`))
      assert.equal(r.options.start, helpers.formatClipTime(lo))
      assert.equal(r.options.end, helpers.formatClipTime(hi))
    }
    assert.equal(batch.items.filter((i) => i.trimReview).length, 3)
    assert.equal(batch.items.filter((i) => i.sourceUrl.endsWith('/long')).length, 2)
    assert.equal(batch.items.find((i) => i.kind === 'image').options.end, '')
    assert.equal(batch.items.find((i) => i.sourceUrl.endsWith('/title')).options.start, '')
    const bad = batch.items.find((i) => i.trimReview)
    assert.equal(batch.start([bad.id]).queued, 0)
    batch.patch(bad.id, { start: '2', end: '5' })
    assert.equal(batch.start([bad.id]).queued, 1)
  } finally {
    batch.dispose()
  }
})

test('Pexels portrait annotations enable downloads and full video never trims rounded duration', async () => {
  const { batch, admitted } = make({
    videoInfo: async () => ({
      ...structuredClone(video),
      duration: 7.107,
      formats: [
        {
          format_id: 'p1080',
          ext: 'mp4',
          width: 1080,
          height: 1920,
          vcodec: 'h264',
          acodec: 'none'
        }
      ]
    })
  })
  try {
    batch.add(
      '01. 9:16 Vertical Indian Cricket Action (Pexels) Download Part: Full Video (00:00 - 00:07) Link:\nhttps://www.pexels.com/video/intense-cricket-match-on-sunny-day-34985208/\n\n02. 9:16 Vertical Gully / Outdoor Cricket (Pexels) Download Part: Full Video (00:00 - 00:07) Link:\nhttps://www.pexels.com/video/amateur-cricket-match-on-sunny-day-36088024/'
    )
    batch.fetch()
    await waitFor(
      () => batch.items.length === 2 && batch.items.every((row) => row.status === 'ready')
    )
    assert.equal(batch.snapshot().downloadableSelected, 2)
    for (const row of batch.items) {
      assert.equal(row.trimReview, undefined)
      assert.equal(row.options.start, '')
      assert.equal(row.options.end, '')
      assert.equal(row.options.audioTrack, '')
    }
    assert.equal(batch.start(batch.items.map((row) => row.id)).queued, 2)
    await waitFor(() => admitted.length === 2)
    for (const options of admitted) {
      assert.equal(options.startTime, undefined)
      assert.equal(options.endTime, undefined)
    }
  } finally {
    batch.dispose()
  }
})

test('restored aspect-ratio reviews recover without changing manual trims or ambiguous requests', async () => {
  const first = make()
  first.batch.add('https://example.com/a\nhttps://example.com/b\nhttps://example.com/c')
  first.batch.fetch()
  await waitFor(() => first.batch.items.every((row) => row.status === 'ready'))
  const saved = structuredClone(first.batch.items)
  first.batch.dispose()
  for (const row of saved) {
    row.trimReview = '9:16 Vertical Download Part: Full Video (00:00 - 00:07) Link:'
    row.pasteHint = { review: row.trimReview }
  }
  saved[1].options.start = '1'
  saved[1].options.end = '3'
  saved[2].trimReview = '9:16 Vertical Clip: 00:07–00:00'
  saved[2].pasteHint = { review: saved[2].trimReview }
  let persisted = 0
  const { batch } = make(
    {
      persist: () => {
        persisted++
      }
    },
    saved
  )
  try {
    assert.equal(batch.items[0].trimReview, undefined)
    assert.equal(batch.items[0].pasteHint, undefined)
    assert.equal(batch.items[0].options.end, '')
    assert.equal(batch.items[1].options.start, '1')
    assert.equal(batch.items[1].options.end, '3')
    assert.ok(batch.items[1].trimReview)
    assert.ok(batch.items[2].trimReview)
    assert.equal(persisted, 1)
    assert.equal(batch.snapshot().downloadableSelected, 1)
    assert.equal(
      batch.add(
        `9:16 Vertical Download Part: Full Video (00:00 - 00:07) Link:\n${saved[0].sourceUrl}`
      ).duplicates,
      1
    )
  } finally {
    batch.dispose()
  }
})

test('cancelled image stays cancelled even when an in-flight save resolves late', async () => {
  let finishSave,
    saving = false
  const { batch } = make({
    saveImage: async () => {
      saving = true
      return new Promise((resolve) => {
        finishSave = resolve
      })
    }
  })
  try {
    const { ids } = batch.add('https://example.com/image.jpg')
    batch.fetch(ids)
    await waitFor(() => batch.items[0]?.status === 'ready')
    batch.start(ids)
    await waitFor(() => saving)
    await batch.cancel(ids)
    assert.equal(batch.items[0].status, 'cancelled')
    assert.equal(
      batch.start(ids).queued,
      0,
      'Do not reuse an item while its old save is still resolving'
    )
    finishSave('/saved/image.jpg')
    await delay(15)
    assert.equal(batch.items[0].status, 'cancelled')
    assert.equal(batch.snapshot().downloadableSelected, 1)
  } finally {
    batch.dispose()
  }
})

test('cancel wins over a delayed pause acknowledgement', async () => {
  let finishPause
  const { batch } = make({
    pauseMedia: async () =>
      new Promise((resolve) => {
        finishPause = resolve
      })
  })
  try {
    const { ids } = batch.add('https://example.com/one')
    batch.fetch(ids)
    await waitFor(() => batch.items[0]?.status === 'ready')
    batch.start(ids)
    await waitFor(() => batch.items[0]?.taskId)
    const pause = batch.pauseItems(true, ids)
    await waitFor(() => finishPause)
    await batch.cancel(ids)
    finishPause()
    await pause
    batch.tick()
    assert.equal(batch.items[0].status, 'cancelled')
  } finally {
    batch.dispose()
  }
})

test('a removed pending admission cancels its late backend task without affecting its replacement', async () => {
  let release,
    entered = false
  const cancelled = []
  const { batch } = make({
    startMedia: async () => {
      entered = true
      return new Promise((resolve) => {
        release = resolve
      })
    },
    cancelMedia: async (id) => {
      cancelled.push(id)
    }
  })
  try {
    const { ids } = batch.add('https://example.com/late')
    batch.fetch(ids)
    await waitFor(() => batch.items[0]?.status === 'ready')
    batch.start(ids)
    await waitFor(() => entered)
    await batch.remove(ids)
    const replacement = batch.add('https://example.com/late')
    release('old-task')
    await waitFor(() => cancelled.length === 1)
    assert.deepEqual(cancelled, ['old-task'])
    assert.equal(batch.items.length, 1)
    assert.equal(batch.items[0].id, replacement.ids[0])
    assert.equal(batch.items[0].status, 'pending')
  } finally {
    batch.dispose()
  }
})

test('cancelling an image aborts a request that has not delivered any bytes', async () => {
  let observedSignal
  const { batch } = make({
    saveImage: async (_row, _checkpoint, _progress, signal) => {
      observedSignal = signal
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      )
    }
  })
  try {
    const { ids } = batch.add('https://example.com/slow.jpg')
    batch.fetch(ids)
    await waitFor(() => batch.items[0]?.status === 'ready')
    batch.start(ids)
    await waitFor(() => observedSignal)
    await batch.cancel(ids)
    assert.equal(observedSignal.aborted, true)
    await delay(5)
    assert.equal(batch.items[0].status, 'cancelled')
  } finally {
    batch.dispose()
  }
})

test('late metadata cannot overwrite a refreshed item after cancellation', async () => {
  const pending = []
  const { batch } = make({
    videoInfo: async (url) => new Promise((resolve) => pending.push({ url, resolve }))
  })
  try {
    const { ids } = batch.add('https://example.com/first\nhttps://example.com/second')
    batch.fetch(ids)
    await waitFor(() => pending.length === 2)
    await batch.cancel([ids[0]])
    batch.fetch([ids[0]])
    pending[1].resolve(structuredClone(video))
    await waitFor(() => pending.length === 3)
    pending[2].resolve({ ...structuredClone(video), title: 'Fresh metadata' })
    await waitFor(() => batch.items[0].status === 'ready')
    pending[0].resolve({ ...structuredClone(video), title: 'Stale metadata' })
    await delay(10)
    assert.equal(batch.items[0].title, 'Fresh metadata')
    assert.equal(batch.items[0].status, 'ready')
  } finally {
    batch.dispose()
  }
})
test('changing between muxed and separate video resolutions updates source audio without losing selected resolution', async () => {
  const mux = {
    format_id: 'mux360',
    width: 640,
    height: 360,
    fps: 30,
    vcodec: 'h264',
    acodec: 'aac',
    ext: 'mp4',
    language: 'en'
  }
  const info = { ...video, formats: [...video.formats, mux] }
  const { batch } = make({ videoInfo: async () => structuredClone(info) })
  try {
    const added = batch.add('https://example.com/quality')
    batch.fetch(added.ids)
    await waitFor(() => batch.items[0].status === 'ready')
    const row = batch.items[0]
    batch.patch(row.id, { videoFormat: 'mux360' })
    assert.equal(row.options.audioTrack, 'mux360')
    assert.equal(helpers.mixedMediaOptions(row).format, 'mux360')
    batch.patch(row.id, { videoFormat: 'v720' })
    assert.equal(row.options.audioTrack, 'a')
    assert.equal(helpers.mixedMediaOptions(row).format, 'v720+a')
    batch.bulk({ height: 360 })
    assert.equal(row.options.videoFormat, 'mux360')
    assert.equal(row.options.audioTrack, 'mux360')
  } finally {
    batch.dispose()
  }
})
test('refresh preserves manually selected video resolution, audio track and audio output mode', async () => {
  const { batch } = make()
  try {
    const added = batch.add('https://example.com/refresh-quality')
    batch.fetch(added.ids)
    await waitFor(() => batch.items[0].status === 'ready')
    const row = batch.items[0]
    batch.patch(row.id, { videoFormat: 'v360', audioTrack: 'a', output: 'audio' })
    batch.fetch([row.id])
    await waitFor(() => batch.items[0].status === 'ready')
    assert.equal(row.options.videoFormat, 'v360')
    assert.equal(row.options.audioTrack, 'a')
    assert.equal(row.options.output, 'audio')
  } finally {
    batch.dispose()
  }
})
