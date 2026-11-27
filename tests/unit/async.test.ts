import { describe, expect, it } from "vitest";
import { mapWithConcurrency } from "../../src/core/async.js";

describe("bounded async mapping", () => {
  it("preserves input order while limiting active work", async () => {
    let active = 0;
    let maximumActive = 0;
    const values = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (value) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
      return value * 2;
    });

    expect(values).toEqual([2, 4, 6, 8, 10]);
    expect(maximumActive).toBe(2);
  });

  it("waits for active work after a failure and leaves queued work untouched", async () => {
    const sibling = Promise.withResolvers<void>();
    const error = new Error("worker failed");
    const started: number[] = [];
    let settled = false;
    const result = mapWithConcurrency([1, 2, 3], 2, async (value) => {
      started.push(value);
      if (value === 1) throw error;
      await sibling.promise;
    }).catch((reason: unknown) => {
      settled = true;
      return reason;
    });

    await new Promise<void>((resolve) => setImmediate(resolve));
    const settledBeforeSiblingFinished = settled;
    sibling.resolve();
    expect(await result).toBe(error);
    expect(settledBeforeSiblingFinished).toBe(false);
    expect(started).toEqual([1, 2]);
  });
});
