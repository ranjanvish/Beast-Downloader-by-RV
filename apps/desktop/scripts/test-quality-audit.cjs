'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const esbuild = require('esbuild')
const dir = fs.mkdtempSync(path.resolve(__dirname, '../../../work-temp/quality-audit-'))
for (const file of ['mixed-download', 'beast-download']) {
  esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, `../src/shared/${file}.ts`)],
    outfile: path.join(dir, `${file}.cjs`),
    bundle: true,
    platform: 'node',
    format: 'cjs'
  })
}
const h = require(path.join(dir, 'mixed-download.cjs'))
const { beastVideoSelector } = require(path.join(dir, 'beast-download.cjs'))
const v = (id, w, h, fps = 30, acodec = 'none') => ({
  format_id: id,
  width: w,
  height: h,
  fps,
  acodec,
  vcodec: 'h264',
  ext: 'mp4'
})
const a = (id, abr, language = 'hi', format_note = 'original') => ({
  format_id: id,
  abr,
  language,
  format_note,
  vcodec: 'none',
  acodec: 'aac',
  ext: 'm4a'
})
test('default video caps the short edge at 1080 across portrait and landscape; all sizes remain selectable', () => {
  const formats = [
    v('8k', 7680, 4320),
    v('4k', 3840, 2160),
    v('portrait', 1080, 1920),
    v('720', 1280, 720),
    v('360', 640, 360)
  ]
  const info = { formats }
  assert.equal(h.bestVideoAt(info), 'portrait')
  assert.equal(h.bestVideoAt(info, 720), '720')
  assert.equal(h.bestVideoAt(info, 0), '8k')
  assert.equal(h.videoFormats(info).length, 5)
})
test('only-high-resolution sources keep lowest available resolution with highest fps, never unknown dimensions', () => {
  const formats = [
    v('4k30', 3840, 2160),
    v('4k60', 3840, 2160, 60),
    v('8k', 7680, 4320),
    { format_id: 'unknown', vcodec: 'h264', ext: 'mp4' }
  ]
  assert.equal(h.bestVideoAt({ formats }), '4k60')
  assert.equal(
    h.bestVideoAt({ formats: [{ format_id: 'source', vcodec: 'h264', ext: 'mp4' }] }),
    'source'
  )
})
test('storyboards are not offered as video irrespective of case', () => {
  assert.equal(
    h.videoFormats({ formats: [{ ...v('sb', 320, 180), format_note: 'STORYBOARD' }] }).length,
    0
  )
})
test('default audio prefers original language highest bitrate, not first or louder dub', () => {
  const formats = [a('low', 49), a('dub', 320, 'en', 'dubbed'), a('high', 160), a('medium', 128)]
  assert.equal(h.bestAudioFor({ formats }).format_id, 'high')
  assert.equal(
    h.bestAudioFor({ formats }, { ...v('video', 1920, 1080), language: 'en' }).format_id,
    'dub'
  )
})
test('combined-only sources retain their chosen resolution and own audio', () => {
  const selected = v('combined1080', 1920, 1080, 30, 'aac')
  assert.equal(
    h.bestAudioFor({ formats: [v('combined360', 640, 360, 30, 'aac'), selected] }, selected)
      .format_id,
    'combined1080'
  )
  assert.equal(beastVideoSelector(selected, selected), 'combined1080')
})
test('audio replacement uses matching video dimensions and frame rate', () => {
  const video = { ...v('mux', 1080, 1920, 60, 'aac'), language: 'en' }
  const audio = a('hi', 128)
  const wrong = v('wrong', 1920, 1920, 60)
  const right = v('right', 1080, 1920, 60)
  assert.equal(beastVideoSelector(video, audio, [wrong, right]), 'right+hi')
  assert.throws(() => beastVideoSelector(video, audio, [wrong]), /includes its own audio/)
})
test('embedded audio never silently replaces requested video with another resolution', () => {
  assert.throws(
    () => beastVideoSelector(v('4k', 3840, 2160), v('mux360', 640, 360, 30, 'aac')),
    /embedded/
  )
})
test('selected audio source and requested MP3 bitrate survive option building; original does not upscale', () => {
  const audio = a('source', 128)
  const entry = {
    id: 'test',
    title: 'Test',
    sourceUrl: 'https://example.com/test',
    kind: 'audio',
    info: { formats: [audio] },
    options: { ...h.emptyMixedOptions(), output: 'audio', audioTrack: 'source', audioBitrate: 320 }
  }
  const mp3 = h.mixedMediaOptions(entry, true),
    original = h.mixedMediaOptions(entry, false)
  assert.equal(mp3.format, 'source')
  assert.equal(mp3.audioBitrate, 320)
  assert.equal(mp3.audioFormat, 'mp3')
  assert.equal(original.format, 'source')
  assert.equal(original.audioBitrate, undefined)
  assert.equal(original.audioFormat, '')
})
