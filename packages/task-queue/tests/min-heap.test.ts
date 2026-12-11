import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MinHeap } from '../src/util/min-heap'

test('heap cancellation and insertion preserve priority order across empty and duplicate values', () => {
  const heap = new MinHeap<number>((a, b) => a - b)
  const expected: number[] = []
  for (let i = 0; i < 200; i++) {
    const value = (i * 37) % 59
    heap.push(value)
    expected.push(value)
    if (i % 3 === 0) {
      const target = (i * 11) % 59
      const index = expected.indexOf(target)
      assert.equal(
        heap.remove((item) => item === target),
        index < 0 ? undefined : target
      )
      if (index >= 0) {
        expected.splice(index, 1)
      }
    }
    assert.equal(heap.size(), expected.length)
    assert.equal(heap.peek(), expected.length ? Math.min(...expected) : undefined)
  }
  expected.sort((a, b) => a - b)
  for (const value of expected) {
    assert.equal(heap.pop(), value)
  }
  assert.equal(heap.pop(), undefined)
  assert.equal(
    heap.remove(() => true),
    undefined
  )
  assert.equal(heap.size(), 0)
})
