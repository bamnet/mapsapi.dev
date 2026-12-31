import { describe, expect, it, vi } from 'vitest';
import { mapWithConcurrency } from './util';

describe('mapWithConcurrency', () => {
  it('handles an empty array', async () => {
    const worker = vi.fn(async (x: number) => x * 2);
    const results = await mapWithConcurrency([], 4, worker);
    expect(results).toEqual([]);
    expect(worker).not.toHaveBeenCalled();
  });

  it('rejects invalid concurrency values', async () => {
    await expect(mapWithConcurrency([1], 0, async (x) => x)).rejects.toThrow(
      RangeError
    );
    await expect(mapWithConcurrency([1], 1.5, async (x) => x)).rejects.toThrow(
      RangeError
    );
  });

  it('caps in-flight workers and preserves result order', async () => {
    let active = 0;
    let peak = 0;
    const progressCalls: Array<[number, number]> = [];
    const items = [40, 10, 30, 5, 25, 15];

    const results = await mapWithConcurrency(
      items,
      2,
      async (delayMs, index) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        active -= 1;
        return `item-${index}-${delayMs}`;
      },
      (completed, total) => progressCalls.push([completed, total])
    );

    expect(peak).toBeLessThanOrEqual(2);
    expect(results).toEqual(
      items.map((delayMs, index) => ({
        status: 'fulfilled',
        value: `item-${index}-${delayMs}`,
      }))
    );
    expect(progressCalls.map(([c]) => c)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(progressCalls.every(([, total]) => total === 6)).toBe(true);
  });

  it('isolates per-item rejections and still reports progress', async () => {
    const progress: number[] = [];
    const boom = new Error('boom');

    const results = await mapWithConcurrency(
      [1, 2, 3],
      2,
      async (n) => {
        if (n === 2) {
          throw boom;
        }
        return n * 10;
      },
      (completed) => progress.push(completed)
    );

    expect(results).toEqual([
      { status: 'fulfilled', value: 10 },
      { status: 'rejected', reason: boom },
      { status: 'fulfilled', value: 30 },
    ]);
    expect(progress).toEqual([1, 2, 3]);
  });
});
