'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const root = path.resolve(__dirname, '../../..')
const scratch = fs.mkdtempSync(path.join(root, 'work-temp/queue-control-'))
require('esbuild').buildSync({
  entryPoints: [
    `${root}/packages/task-queue/src/api/index.ts`,
    `${root}/packages/task-queue/src/persist/memory.ts`
  ],
  outdir: scratch,
  outbase: `${root}/packages/task-queue/src`,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outExtension: { '.js': '.cjs' },
  logLevel: 'silent'
})
const { TaskQueueAPI } = require(`${scratch}/api/index.cjs`)
const { MemoryPersistAdapter } = require(`${scratch}/persist/memory.cjs`)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (predicate) => {
  for (let i = 0; i < 200; i++) {
    if (predicate()) {
      return
    }
    await sleep(5)
  }
  assert.fail('Queue did not reach the expected state')
}
const finish = (ctx, events) =>
  events.onFinish({
    taskId: ctx.taskId,
    attemptId: ctx.attemptId,
    result: { type: 'cancelled' },
    closedAt: Date.now(),
    stdoutTail: '',
    stderrTail: ''
  })
for (const action of ['pause', 'cancel']) {
  test(`${action} during admission prevents spawn and frees capacity for the next job`, async () => {
    const persist = new MemoryPersistAdapter()
    let release,
      entered = false,
      runs = 0
    const original = persist.insertAttempt.bind(persist)
    persist.insertAttempt = async (row) => {
      await original(row)
      entered = true
      await new Promise((resolve) => {
        release = resolve
      })
    }
    const executor = {
      run(ctx, events) {
        runs++
        return { pause: async () => finish(ctx, events), cancel: async () => finish(ctx, events) }
      }
    }
    const queue = new TaskQueueAPI({ persist, executor, idleQueueKickMs: 0, maxConcurrency: 1 })
    await queue.start()
    try {
      const add = queue.add({ id: 'race', input: { kind: 'video', url: 'https://example.com/a' } })
      await waitFor(() => entered)
      await queue[action]('race')
      release()
      await add
      await waitFor(
        () =>
          queue.get('race').status === (action === 'pause' ? 'paused' : 'cancelled') &&
          queue.stats().running === 0
      )
      assert.equal(runs, 0)
      persist.insertAttempt = original
      await queue.add({ id: 'next', input: { kind: 'video', url: 'https://example.com/b' } })
      assert.equal(runs, 1)
      await queue.cancel('next')
      await waitFor(() => queue.stats().running === 0)
    } finally {
      await queue.stop()
    }
  })
}
test('an executor finishing synchronously does not leave a live handle or block the next job', async () => {
  let staleCancels = 0,
    runs = 0
  const queue = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    idleQueueKickMs: 0,
    maxConcurrency: 1,
    executor: {
      run(ctx, events) {
        runs++
        finish(ctx, events)
        return {
          cancel: async () => {
            staleCancels++
          },
          pause: async () => {}
        }
      }
    }
  })
  await queue.start()
  await queue.add({ id: 'first', input: { kind: 'video', url: 'https://example.com/a' } })
  await waitFor(() => queue.stats().running === 0)
  await queue.add({ id: 'second', input: { kind: 'video', url: 'https://example.com/b' } })
  await waitFor(() => queue.stats().running === 0)
  await queue.stop()
  assert.equal(runs, 2)
  assert.equal(staleCancels, 0)
})

test('shutdown does not start the next queued job while releasing the active job', async () => {
  const ran = []
  let closed = false
  const persist = new MemoryPersistAdapter()
  persist.close = () => {
    closed = true
  }
  const original = persist.closeAttempt.bind(persist)
  persist.closeAttempt = async (row) => {
    await sleep(10)
    assert.equal(closed, false)
    return original(row)
  }
  const queue = new TaskQueueAPI({
    persist,
    idleQueueKickMs: 0,
    maxConcurrency: 1,
    executor: {
      run(ctx, events) {
        ran.push(ctx.taskId)
        return { cancel: async () => finish(ctx, events), pause: async () => finish(ctx, events) }
      }
    }
  })
  await queue.start()
  await queue.add({ id: 'active', input: { kind: 'video', url: 'https://example.com/a' } })
  await queue.add({ id: 'waiting', input: { kind: 'video', url: 'https://example.com/b' } })
  await queue.stop()
  assert.deepEqual(ran, ['active'])
  assert.equal(queue.get('waiting').status, 'queued')
  assert.equal(closed, true)
})

test('stalled preparation schedules one retry instead of racing into cancelled', async () => {
  let cancels = 0
  const queue = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    idleQueueKickMs: 0,
    runningIdleMs: 20,
    executor: {
      run(ctx, events) {
        return {
          cancel: async () => {
            cancels++
            finish(ctx, events)
          },
          pause: async () => finish(ctx, events)
        }
      }
    }
  })
  await queue.start()
  try {
    await queue.add({ id: 'stall', input: { kind: 'video', url: 'https://example.com/a' } })
    await waitFor(() => queue.get('stall').status === 'retry-scheduled')
    assert.equal(cancels, 1)
    assert.equal(queue.get('stall').lastError.category, 'stalled')
    await queue.cancel('stall')
  } finally {
    await queue.stop()
  }
})
