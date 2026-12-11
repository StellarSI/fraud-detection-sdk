/** Unit tests for batch checkpointing (issue #59). */

import { describe, expect, it, vi } from "vitest";
import {
  MemoryCheckpointStore,
  checkpointId,
  resumeBatch,
  type CheckpointKey,
  type CheckpointStore,
} from "./checkpoint.js";

const keys: CheckpointKey[] = [
  { accountId: "A", windowId: "jan" },
  { accountId: "B", windowId: "jan" },
  { accountId: "C", windowId: "jan" },
];

describe("batch checkpointing (issue #59)", () => {
  it("records completed items and skips them on resume", async () => {
    const store = new MemoryCheckpointStore();
    const work = vi.fn(async (key: CheckpointKey) => key.accountId.toUpperCase());

    const first = await resumeBatch(keys.slice(0, 2), work, { store });
    expect(first.processed).toEqual(["A", "B"]);
    expect(first.skipped).toEqual([]);
    expect(await store.completed()).toHaveLength(2);

    const second = await resumeBatch(keys, work, { store });
    expect(second.processed).toEqual(["C"]);
    expect(second.skipped).toEqual(keys.slice(0, 2));
    expect(work).toHaveBeenCalledTimes(3);
  });

  it("retries failed items and is idempotent under duplicate keys", async () => {
    const store = new MemoryCheckpointStore();
    const work = vi.fn(async (key: CheckpointKey) => {
      if (key.accountId === "B") throw new Error("transient");
      return key.accountId;
    });

    const first = await resumeBatch(keys, work, { store });
    expect(first.failed).toHaveLength(1);
    expect(first.failed[0].error).toBe("transient");
    expect(await store.completed()).toHaveLength(2);

    const retryWork = vi.fn(async (key: CheckpointKey) => key.accountId);
    const second = await resumeBatch(keys, retryWork, { store });
    expect(second.processed).toEqual(["B"]);
    expect(retryWork).toHaveBeenCalledTimes(1);

    const duplicate = await resumeBatch([keys[0], keys[0]], retryWork, { store });
    expect(duplicate.processed).toEqual([]);
    expect(duplicate.skipped).toHaveLength(1);
  });

  it("supports injectable stores and stable ids", async () => {
    const store: CheckpointStore = {
      has: vi.fn(async () => false),
      markCompleted: vi.fn(async () => undefined),
      completed: vi.fn(async () => []),
    };
    const result = await resumeBatch(
      [{ accountId: "A" }],
      async (key) => key.accountId,
      { store, windowId: "jan", now: () => "2026-01-01T00:00:00Z", onSkip: vi.fn() }
    );
    expect(result.processed).toEqual(["A"]);
    expect(store.markCompleted).toHaveBeenCalledWith({
      key: { accountId: "A", windowId: "jan" },
      completedAt: "2026-01-01T00:00:00Z",
    });
    expect(checkpointId({ accountId: " A ", windowId: " jan " })).toBe("A::jan");
  });

  it("validates inputs", async () => {
    expect(() => checkpointId({ accountId: "" })).toThrow();
    await expect(resumeBatch(undefined as never, async () => 1)).rejects.toThrow();
    await expect(resumeBatch([{ accountId: "A" }], undefined as never)).rejects.toThrow();
    await expect(
      resumeBatch([{ accountId: "A" }], async () => 1, { store: {} as never })
    ).rejects.toThrow();
  });
});
