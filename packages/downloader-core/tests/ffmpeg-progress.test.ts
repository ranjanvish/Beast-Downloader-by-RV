import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { buildDownloadArgs } from '../src/yt-dlp-args'
import { YtDlpExecutor } from '../src/yt-dlp-executor'
import { DownloadProgressAggregator, parseFfmpegProgress } from '../src/yt-dlp-progress'

test('FFmpeg progress uses the selected duration, preserves milliseconds, and reserves completion', () => {
  assert.equal(
    parseFfmpegProgress('frame=394 size=9728KiB time=00:00:06.68 speed=0.142x', 9.688)?.percent,
    6.68 / 9.688
  )
  assert.equal(parseFfmpegProgress('size=12KiB time=00:00:01.500 speed=2x', 3)?.percent, 0.5)
  assert.equal(parseFfmpegProgress('size=12KiB time=00:00:01.500 speed=2x', 3)?.etaMs, 750)
  assert.equal(parseFfmpegProgress('frame=50 time=00:00:10.00 speed=1x', 10)?.percent, 0.99)
  for (const line of [
    'Duration: 00:00:12.00',
    'size=1KiB time=N/A',
    '[download] Destination: frame=123 time=00:00:10.00.mp4'
  ]) {
    assert.equal(parseFfmpegProgress(line, 12), null)
  }
  assert.equal(parseFfmpegProgress('size=1KiB time=00:00:01.00', 0), null)
})

test('executor parses split carriage-return updates and ignores output after Pause', async () => {
  const child = Object.assign(new EventEmitter(), {
    ytDlpProcess: { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true }
  })
  const progress: number[] = [],
    finishes: unknown[] = [],
    processing: boolean[] = []
  const executor = new YtDlpExecutor({
    defaultDownloadDir: '/unused',
    resolveYtDlpPath: () => 'yt-dlp',
    resolveFfmpegLocation: () => '/unused',
    spawnFn: (_path, _args, signal) => {
      signal?.addEventListener('abort', () => child.emit('close', null), { once: true })
      return child
    }
  })
  const run = executor.run(
    {
      taskId: 'clip',
      attemptId: 'one',
      attemptNumber: 1,
      input: {
        kind: 'video',
        url: 'https://example.com/clip',
        options: { startTime: '00:00:03.000', endTime: '00:00:06.000' }
      }
    },
    {
      onSpawn() {},
      onStd() {},
      onFinish: (e) => finishes.push(e),
      onProgress: (e) => {
        progress.push(e.progress.percent ?? -1)
        processing.push(e.enteredProcessing)
      }
    }
  )
  child.ytDlpProcess.stderr.emit('data', Buffer.from('frame=10 time=00:00:01.'))
  assert.equal(progress.length, 0)
  child.ytDlpProcess.stderr.emit(
    'data',
    Buffer.from('500 speed=1x\rframe=20 time=00:00:02.250 speed=1x\r')
  )
  assert.deepEqual(progress, [0.5, 0.75])
  assert.deepEqual(processing, [true, true])
  child.emit('progress', { percent: 100, totalSize: '512KiB' })
  assert.equal(progress.at(-1), 0.75)
  await run.pause()
  child.ytDlpProcess.stderr.emit('data', Buffer.from('frame=30 time=00:00:03.000 speed=1x\r'))
  child.emit('progress', { percent: 100, totalSize: '12MiB' })
  assert.equal(progress.at(-1), 0.75)
  assert.equal(finishes.length, 1)
})

test('MP4 exact clips use a fast encoder without changing full downloads or other containers', () => {
  const options = {
    url: 'https://example.com/v',
    type: 'video' as const,
    containerFormat: 'mp4' as const,
    startTime: '3.001',
    endTime: '6.015'
  }
  const args = buildDownloadArgs(options, '/unused', {})
  assert.ok(args.includes('--force-keyframes-at-cuts'))
  assert.ok(args.includes('*3.001-6.015'))
  assert.equal(
    args[args.indexOf('--downloader-args') + 1],
    'ffmpeg_o:-c:v libx264 -preset veryfast -crf 23'
  )
  for (const altered of [
    { ...options, startTime: '', endTime: '' },
    { ...options, containerFormat: 'webm' as const },
    { ...options, containerFormat: 'webm' as const, mergeAsMp4: true },
    { ...options, type: 'audio' as const }
  ]) {
    assert.ok(!buildDownloadArgs(altered, '/unused', {}).includes('--downloader-args'))
  }
})

test('small audio and video transfers show real progress without treating cover art as media', () => {
  for (const totalSize of ['75KiB', '350KiB']) {
    const media = new DownloadProgressAggregator()
    assert.equal(media.apply({ percent: 25, totalSize }, true)?.percent, 0.25)
    assert.equal(media.apply({ percent: 75, totalSize }, true)?.percent, 0.75)
    assert.equal(media.apply({ percent: 100, totalSize }, true)?.percent, 1)
  }
  const cover = new DownloadProgressAggregator()
  assert.equal(cover.apply({ percent: 100, totalSize: '30KiB' })?.percent, 0)
})
