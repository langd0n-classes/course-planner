const BATCH_SIZE = 250;

export function* batches<T>(rows: readonly T[]) {
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    yield rows.slice(start, start + BATCH_SIZE);
  }
}

export async function createInBatches<T>(
  delegate: { createMany(args: { data: T[] }): PromiseLike<unknown> },
  rows: readonly T[],
) {
  for (const data of batches(rows)) await delegate.createMany({ data });
}
