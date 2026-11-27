export async function mapWithConcurrency<T, Result>(
  values: readonly T[],
  concurrency: number,
  mapper: (value: T, index: number) => Promise<Result>,
): Promise<Result[]> {
  const workerCount = Math.max(1, Math.min(Math.floor(concurrency), values.length));
  const results = new Array<Result>(values.length);
  let nextIndex = 0;
  let failure: { reason: unknown } | undefined;

  async function worker(): Promise<void> {
    while (failure === undefined) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= values.length) return;
      try {
        results[index] = await mapper(values[index] as T, index);
      } catch (reason) {
        failure ??= { reason };
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, worker));
  if (failure !== undefined) throw failure.reason;
  return results;
}
