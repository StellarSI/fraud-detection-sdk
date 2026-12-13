/**
 * Batch mode over historical windows (issue #58).
 *
 * Scores a set of accounts over a historical date or ledger range using the
 * same `ScoreResult` pipeline as streaming (#55), so the two modes agree for
 * identical inputs. Progress is reported incrementally and a typed summary
 * is returned. All I/O is injected as small ports, so unit tests use fakes.
 */

import { ValidationError } from "./errors.js";
import type { ScoreResult } from "./types.js";

/** Historical window for a batch run. */
export interface BatchWindow {
  /** Inclusive ISO-8601 lower bound. */
  readonly from?: string;
  /** Inclusive ISO-8601 upper bound. */
  readonly to?: string;
  /** Inclusive lower ledger. */
  readonly fromLedger?: number;
  /** Inclusive upper ledger. */
  readonly toLedger?: number;
}

/** One account's batch result. */
export interface BatchItem {
  /** Account id. */
  readonly accountId: string;
  /** Score from the shared pipeline. */
  readonly result: ScoreResult;
}

/** Typed summary of a completed batch. */
export interface BatchSummary {
  /** Accounts requested. */
  readonly total: number;
  /** Accounts scored successfully. */
  readonly succeeded: number;
  /** Accounts that failed scoring. */
  readonly failed: number;
  /** Scores by risk level. */
  readonly byLevel: Readonly<Record<string, number>>;
  /** Mean score over successful results. */
  readonly meanScore: number;
  /** Window applied. */
  readonly window: BatchWindow;
  /** Per-account results in input order. */
  readonly items: readonly BatchItem[];
  /** Errors keyed by account id. */
  readonly errors: Readonly<Record<string, string>>;
}

/** Progress event emitted during a run. */
export interface BatchProgress {
  /** Processed account count. */
  readonly completed: number;
  /** Total accounts. */
  readonly total: number;
  /** Current account id. */
  readonly accountId: string;
}

/** Scores one account for a window; implemented by FraudDetector/scoreAccount. */
export type BatchScorer = (accountId: string, window: BatchWindow) => Promise<ScoreResult>;

/** Options for {@link runBatch}. */
export interface BatchOptions {
  /** Date/ledger window applied to every account. */
  readonly window?: BatchWindow;
  /** Progress callback. */
  readonly onProgress?: (progress: BatchProgress) => void;
  /** Maximum concurrent scorers. Default: 1 (deterministic order). */
  readonly concurrency?: number;
}

function validateWindow(window: BatchWindow): BatchWindow {
  if (!window || typeof window !== "object") throw new ValidationError("window must be an object");
  if (window.from !== undefined && Number.isNaN(Date.parse(window.from))) {
    throw new ValidationError("window.from must be an ISO-8601 date");
  }
  if (window.to !== undefined && Number.isNaN(Date.parse(window.to))) {
    throw new ValidationError("window.to must be an ISO-8601 date");
  }
  if (window.from && window.to && Date.parse(window.from) > Date.parse(window.to)) {
    throw new ValidationError("window.from must be before window.to");
  }
  if (window.fromLedger !== undefined && (!Number.isInteger(window.fromLedger) || window.fromLedger < 0)) {
    throw new ValidationError("window.fromLedger must be a non-negative integer");
  }
  if (window.toLedger !== undefined && (!Number.isInteger(window.toLedger) || window.toLedger < 0)) {
    throw new ValidationError("window.toLedger must be a non-negative integer");
  }
  if (
    window.fromLedger !== undefined &&
    window.toLedger !== undefined &&
    window.fromLedger > window.toLedger
  ) {
    throw new ValidationError("window.fromLedger must be <= window.toLedger");
  }
  return window;
}

/** Validates and deduplicates the account list, preserving order. */
export function normalizeAccounts(accounts: readonly string[]): string[] {
  if (!Array.isArray(accounts)) throw new ValidationError("accounts must be an array");
  const seen = new Set<string>();
  const result: string[] = [];
  accounts.forEach((account, index) => {
    if (typeof account !== "string" || account.trim().length === 0) {
      throw new ValidationError(`accounts[${index}] must be a non-empty string`);
    }
    const id = account.trim();
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  });
  return result;
}

/**
 * Scores every account in the list over the window and returns a summary.
 * Scoring is sequential by default so results match the streaming path and
 * progress is emitted in a stable order.
 */
export async function runBatch(
  accounts: readonly string[],
  scorer: BatchScorer,
  options: BatchOptions = {}
): Promise<BatchSummary> {
  if (typeof scorer !== "function") {
    throw new ValidationError("batch requires a scorer");
  }
  const ids = normalizeAccounts(accounts);
  const window = validateWindow(options.window ?? {});
  const concurrency = options.concurrency ?? 1;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new ValidationError("concurrency must be a positive integer");
  }

  const items: BatchItem[] = new Array(ids.length);
  const errors: Record<string, string> = {};
  let completed = 0;

  const process = async (index: number): Promise<void> => {
    const accountId = ids[index];
    try {
      const result = await scorer(accountId, window);
      if (!result || typeof result.score !== "number" || typeof result.level !== "string") {
        throw new ValidationError(`scorer returned an invalid ScoreResult for ${accountId}`);
      }
      items[index] = { accountId, result };
    } catch (error) {
      errors[accountId] = error instanceof Error ? error.message : String(error);
    } finally {
      completed += 1;
      options.onProgress?.({ completed, total: ids.length, accountId });
    }
  };

  if (concurrency === 1) {
    for (let index = 0; index < ids.length; index += 1) await process(index);
  } else {
    let next = 0;
    const workers = Array.from({ length: Math.min(concurrency, ids.length) }, async () => {
      while (next < ids.length) {
        const index = next;
        next += 1;
        await process(index);
      }
    });
    await Promise.all(workers);
  }

  const successful = items.filter((item): item is BatchItem => item !== undefined);
  const byLevel: Record<string, number> = {};
  for (const item of successful) {
    byLevel[item.result.level] = (byLevel[item.result.level] ?? 0) + 1;
  }
  for (const level of Object.keys(byLevel).sort()) {
    const ordered = byLevel[level];
    delete byLevel[level];
    byLevel[level] = ordered;
  }

  return {
    total: ids.length,
    succeeded: successful.length,
    failed: Object.keys(errors).length,
    byLevel,
    meanScore: successful.length
      ? Math.round((successful.reduce((sum, item) => sum + item.result.score, 0) / successful.length) * 10_000) / 10_000
      : 0,
    window,
    items: successful,
    errors,
  };
}

export default runBatch;
