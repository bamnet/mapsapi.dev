/**
 * Runs an async worker across `items` with a bounded concurrency limit,
 * preserving result ordering and isolating per-item errors.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  onProgress?: (completed: number, total: number) => void
): Promise<PromiseSettledResult<R>[]> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be a positive integer');
  }

  const total = items.length;
  const results = new Array<PromiseSettledResult<R>>(total);
  if (total === 0) {
    return results;
  }

  let nextIndex = 0;
  let completed = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < total) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const item = items[currentIndex]!;

      try {
        const value = await worker(item, currentIndex);
        results[currentIndex] = { status: 'fulfilled', value };
      } catch (reason) {
        results[currentIndex] = { status: 'rejected', reason };
      }

      completed += 1;
      onProgress?.(completed, total);
    }
  }

  const workerCount = Math.min(concurrency, total);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
