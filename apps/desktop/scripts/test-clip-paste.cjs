'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const root = path.resolve(__dirname, '../../..')
const temp = fs.mkdtempSync(path.join(root, 'work-temp/clip-paste-'))
require('esbuild').buildSync({
  entryPoints: [path.join(root, 'apps/desktop/src/shared/clip-paste.ts')],
  outfile: path.join(temp, 'parser.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  logLevel: 'silent'
})
const { parseClipPaste, recoverAspectRatioReview } = require(path.join(temp, 'parser.cjs'))
const url = 'https://www.pexels.com/video/intense-cricket-match-on-sunny-day-34985208/'
const hint = (text) => parseClipPaste(`${text}\n${url}`).entries[0]?.hint

test('aspect-ratio labels do not block precise video or audio clip ranges', () => {
  for (const label of [
    '9:16 Vertical',
    '16:9 Landscape',
    'Aspect ratio: 9:16',
    'Portrait (9:16)',
    '4:3 Horizontal',
    '1:1 Square',
    'Ratio 21:9',
    '९:१६ Vertical'
  ]) {
    assert.deepEqual(
      hint(`${label} cricket Clip: 00:03.125–00:06.250`),
      { start: 3.125, end: 6.25 },
      label
    )
  }
})
test('full media means the whole source, including a rounded duration annotation', () => {
  for (const text of [
    '9:16 Vertical Indian Cricket Action (Pexels) Download Part: Full Video (00:00 - 00:07) Link:',
    '9:16 Vertical Gully / Outdoor Cricket (Pexels) Download Part: Full Video (00:00 - 00:07) Link:',
    'Full video',
    'Full audio (00:00–01:00)',
    'पूरा वीडियो (00:00–00:07)'
  ]) {
    assert.deepEqual(hint(text), { full: true })
  }
})
test('real timestamps, contradictory ranges and unclear annotations remain protected', () => {
  assert.deepEqual(hint('Clip: 9:16–9:20'), { start: 556, end: 560 })
  assert.deepEqual(hint('9:16 Vertical Clip: 9:16–9:20'), { start: 556, end: 560 })
  for (const text of [
    '9:16 Clip: 00:00–00:07',
    'Full video (00:03–00:07)',
    'Full video (00:07–00:00)',
    'Full audio start: 3s',
    '9:16 Vertical Clip: 00:10–00:07',
    'Aspect ratio 9:16 Clip: 00:00–00:07, 9:16'
  ]) {
    assert.ok(hint(text)?.review, text)
  }
})
test('saved reviews recover only a single intact aspect-ratio annotation', () => {
  assert.deepEqual(recoverAspectRatioReview('9:16 Vertical Clip: 00:00–00:07'), {
    start: 0,
    end: 7
  })
  for (const text of [
    'Clip: 00:07–00:00',
    '9:16 Vertical Clips: 00:00–00:02, 00:03–00:05',
    `9:16 Vertical Clip: 00:00–00:07 ${'x'.repeat(160)}`
  ]) {
    assert.equal(recoverAspectRatioReview(text), undefined)
  }
})
