/**
 * Batch checkpointing and idempotent resume (issue #59).
 *
 * Long batch runs can fail midway. This module persists completed
 * account/window items through an injectable `CheckpointStore`, so a resumed
 * run skips already-completed work without repeating side effects.
 *
 * Guarantees:
 * - A checkpoint is recorded only after the item's work succeeds.
 * - Resume never re-emits a completed item, even if the same key appears
 *   again in the input.
 * - A failed item is not checkpointed and is retried on resume.
 */

import { ValidationError } from "../errors.js";

/** Stable identity of one unit of batch work. */
export interface CheckpointKey {
  /** Account id. */
  readonly accountId: string;
  /** Window id (for example `2026-01-01:2026-01-31`). */
  readonly windowId?: string;
}

/** A recorded completion. */
export interface Checkpoint {
  /** Item key. */
  readonly key: CheckpointKey;
  /** ISO completion time. */
  readonly completedAt: string;
  /** Optional opaque result reference (never the raw payload). */
  readonly resultId?: string;
}

/** Injectable checkpoint store port. */
export interface CheckpointStore {
  /** Returns true when the key was already completed. */
  has(key: CheckpointKey): Promise<boolean>;
  /** Records a completed item (idempotent). */
  markCompleted(checkpoint: Checkpoint): Promise<void>;
  /** All recorded keys, in insertion order when available. */
  completed(): Promise<readonly Checkpoint[]>;
}

/** In-memory store for tests and single-process runs. */
export class MemoryCheckpointStore implements CheckpointStore {
  private readonly records = new Map<string, Checkpoint>();

  async has(key: CheckpointKey): Promise<boolean> {
    return this.records.has(checkpointId(key));
  }

  async markCompleted(checkpoint: Checkpoint): Promise<void> {
    this.records.set(checkpointId(checkpoint.key), checkpoint);
  }

  async completed(): Promise<readonly Checkpoint[]> {
    return [...this.records.values()];
  }
}

/** Stable string id for a checkpoint key. */
export function checkpointId(key: CheckpointKey): string {
  if (!key || typeof key.accountId !== "string" || key.accountId.trim().length === 0) {
    throw new ValidationError("checkpoint key requires a non-empty accountId");
  }
  return `${key.accountId.trim()}::${key.windowId?.trim() ?? "*"}`;
}

/** Options for {@link resumeBatch}. */
export interface ResumeOptions {
  /** Checkpoint store. Defaults to an in-memory store. */
  readonly store?: CheckpointStore;
  /** Window id applied to all keys. */
  readonly windowId?: string;
  /** Completion id generator, injectable for deterministic tests. */
  readonly now?: () => string;
  /** Called when an item is skipped as already complete. */
  readonly onSkip?: (key: CheckpointKey) => void;
}

/** Result of a resumed run. */
export interface ResumeResult<T> {
  /** Items that were newly processed in this run. */
  readonly processed: readonly T[];
  /** Items skipped because a checkpoint existed. */
  readonly skipped: readonly CheckpointKey[];
  /** Items that failed and were not checkpointed. */
  readonly failed: ReadonlyArray<{ key: CheckpointKey; error: string }>;
  /** Checkpoint store used, for inspection/persistence. */
  readonly store: CheckpointStore;
}

/**
 * Processes items that have no checkpoint, recording success immediately
 * after each item. A resume therefore skips completed work and remains
 * idempotent under retries or duplicate input keys.
 */
export async function resumeBatch<T>(
  keys: readonly CheckpointKey[],
  work: (key: CheckpointKey) => Promise<T>,
  options: ResumeOptions = {}
): Promise<ResumeResult<T>> {
  if (!Array.isArray(keys)) throw new ValidationError("checkpoint keys must be an array");
  if (typeof work !== "function") throw new ValidationError("resume requires a work function");
  const store = options.store ?? new MemoryCheckpointStore();
  if (!store || typeof store.has !== "function" || typeof store.markCompleted !== "function") {
    throw new ValidationError("checkpoint store must implement has() and markCompleted()");
  }

  const processed: T[] = [];
  const skipped: CheckpointKey[] = [];
  const failed: Array<{ key: CheckpointKey; error: string }> = [];
  const seenThisRun = new Set<string>();

  for (const raw of keys) {
    const key: CheckpointKey = {
      accountId: raw?.accountId,
      windowId: raw?.windowId ?? options.windowId,
    };
    const id = checkpointId(key);
    if (seenThisRun.has(id)) continue;
    seenThisRun.add(id);

    if (await store.has(key)) {
      skipped.push(key);
      options.onSkip?.(key);
      continue;
    }
    try {
      const result = await work(key);
      await store.markCompleted({
        key,
        completedAt: options.now?.() ?? new Date().toISOString(),
      });
      processed.push(result);
    } catch (error) {
      failed.push({
        key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { processed, skipped, failed, store };
}

export default resumeBatch;
