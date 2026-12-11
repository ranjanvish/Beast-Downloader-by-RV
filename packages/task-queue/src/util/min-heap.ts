/**
 * Generic min-heap ordered by a comparator. Used for:
 *  - Scheduler ready queue (priority-then-FIFO).
 *  - RetryScheduler timer heap (nextRetryAt asc).
 *
 * Pushed elements are not deduplicated; callers wrap their items so that
 * `remove()` can match by id.
 */
export class MinHeap<T> {
  private readonly data: T[] = []
  private readonly cmp: (a: T, b: T) => number
  constructor(cmp: (a: T, b: T) => number) {
    this.cmp = cmp
  }

  size(): number {
    return this.data.length
  }

  peek(): T | undefined {
    return this.data[0]
  }

  push(item: T): void {
    this.data.push(item)
    this.siftUp(this.data.length - 1)
  }

  pop(): T | undefined {
    if (this.data.length === 0) {
      return undefined
    }
    const top = this.data[0]
    // The non-empty checks above guarantee a popped element, including T = undefined.
    const last = this.data.pop() as T
    if (this.data.length > 0) {
      this.data[0] = last
      this.siftDown(0)
    }
    return top
  }

  /**
   * Remove the first element matching `pred`. O(n). Used for cancel/pause
   * which are rare relative to dispatch.
   */
  remove(pred: (item: T) => boolean): T | undefined {
    const idx = this.data.findIndex(pred)
    if (idx < 0) {
      return undefined
    }
    const removed = this.data[idx]
    // The non-empty checks above guarantee a popped element, including T = undefined.
    const last = this.data.pop() as T
    if (idx < this.data.length) {
      this.data[idx] = last
      this.siftDown(idx)
      this.siftUp(idx)
    }
    return removed
  }

  toArray(): readonly T[] {
    return this.data
  }

  private itemAt(index: number): T {
    if (index < 0 || index >= this.data.length) {
      throw new RangeError('Heap index out of bounds')
    }
    // The bounds check guarantees an element, including when T itself allows undefined.
    return this.data[index] as T
  }

  private siftUp(idx: number): void {
    let i = idx
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2)
      if (this.cmp(this.itemAt(i), this.itemAt(parent)) >= 0) {
        return
      }
      ;[this.data[i], this.data[parent]] = [this.itemAt(parent), this.itemAt(i)]
      i = parent
    }
  }

  private siftDown(idx: number): void {
    const n = this.data.length
    let i = idx
    while (true) {
      const l = i * 2 + 1
      const r = i * 2 + 2
      let smallest = i
      if (l < n && this.cmp(this.itemAt(l), this.itemAt(smallest)) < 0) {
        smallest = l
      }
      if (r < n && this.cmp(this.itemAt(r), this.itemAt(smallest)) < 0) {
        smallest = r
      }
      if (smallest === i) {
        return
      }
      ;[this.data[i], this.data[smallest]] = [this.itemAt(smallest), this.itemAt(i)]
      i = smallest
    }
  }
}
