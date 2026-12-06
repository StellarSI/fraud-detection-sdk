/**
 * Streaming watch API (issue #55).
 *
 * The README's `detector.watch({ assets: [...] }, callback)` example scores
 * live Stellar activity and routes alerts to a reviewer. This module provides
 * that capability behind small ports so unit tests use a fake stream and a
 * fake scorer instead of the network.
 *
 * Contract:
 * - Filters are evaluated **before** scoring.
 * - Alerts are `ScoreResult` objects (issue #4), so callers get the same
 *   shape as `scoreAccount`.
 * - Lifecycle events (`connected`, `disconnected`, `error`) are emitted to an
 *   optional listener.
 * - Reconnects are bounded and deterministic via an injectable delay.
 */

import { ValidationError } from "./errors.js";
import type { ScoreResult } from "./types.js";

/** One live operation delivered by the stream source. */
export interface StreamOperation {
  /** Stable operation id. */
  readonly id: string;
  /** Canonical asset id (`CODE:ISSUER` or `XLM`). */
  readonly asset?: string;
  /** Sender account. */
  readonly from?: string;
  /** Recipient account. */
  readonly to?: string;
  /** Ledger sequence, when available. */
  readonly ledger?: number;
  /** ISO-8601 close time, when available. */
  readonly createdAt?: string;
}

/** Filter shape from the README streaming example. */
export interface StreamFilters {
  /** Canonical asset ids; empty means all assets. */
  readonly assets?: readonly string[];
  /** Account allowlist; empty means all accounts. */
  readonly accounts?: readonly string[];
}

/** Lifecycle state emitted by a watcher. */
export type StreamLifecycleEvent = "connected" | "disconnected" | "error" | "closed";

/** Minimal stream port implemented by the Horizon adapter and test fakes. */
export interface OperationStream {
  /** Starts delivery; returns a closer that stops the stream. */
  subscribe(handlers: {
    onOperation(operation: StreamOperation): void;
    onError(error: Error): void;
  }): () => void;
}

/** Scores one account into a `ScoreResult`. */
export type AccountScorer = (accountId: string) => Promise<ScoreResult>;

/** Alert delivered to the watcher callback. */
export interface StreamAlert extends ScoreResult {
  /** Operation that produced the alert. */
  readonly operationId: string;
  /** Account that was scored. */
  readonly accountId: string;
}

/** Handle returned by {@link watch}; call `close()` to stop the stream. */
export interface StreamHandle {
  close(): void;
  readonly isRunning: boolean;
  /** Waits for in-flight scoring tasks to settle. */
  drain(): Promise<void>;
}

/** Options for {@link watch}. */
export interface WatchOptions {
  /** Stream source. Defaults to a Horizon polling stream built from `horizonUrl`. */
  readonly stream?: OperationStream;
  /** Horizon base url used by the default stream. */
  readonly horizonUrl?: string;
  /** Scorer; defaults to the supplied detector's `scoreAccount`. */
  readonly scorer?: AccountScorer;
  /** Lifecycle listener. */
  readonly onLifecycle?: (event: StreamLifecycleEvent, error?: Error) => void;
  /** Maximum reconnects after errors. Default: 3. */
  readonly maxReconnects?: number;
  /** Injected reconnect delay for tests. Default: 1000ms. */
  readonly reconnectDelayMs?: number;
  /** Injected sleep for tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

function textArray(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new ValidationError(`${label} must be an array of strings`);
  }
  return value.map((entry, index) => {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      throw new ValidationError(`${label}[${index}] must be a non-empty string`);
    }
    return entry.trim();
  });
}

/** Validates filter input and returns normalized allowlists. */
export function normalizeFilters(filters: StreamFilters = {}): {
  assets: string[];
  accounts: string[];
} {
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) {
    throw new ValidationError("filters must be an object");
  }
  return {
    assets: textArray(filters.assets, "filters.assets"),
    accounts: textArray(filters.accounts, "filters.accounts"),
  };
}

/** Returns true when an operation passes all configured filters. */
export function matchesFilters(operation: StreamOperation, filters: StreamFilters): boolean {
  const normalized = normalizeFilters(filters);
  if (normalized.assets.length > 0) {
    if (typeof operation.asset !== "string" || !normalized.assets.includes(operation.asset)) {
      return false;
    }
  }
  if (normalized.accounts.length > 0) {
    const parties = [operation.from, operation.to].filter(
      (value): value is string => typeof value === "string"
    );
    if (!parties.some((party) => normalized.accounts.includes(party))) {
      return false;
    }
  }
  return true;
}

/** Default polling stream over Horizon's operations endpoint (no extra deps). */
export function createHorizonOperationStream(
  horizonUrl: string,
  fetcher: typeof fetch = fetch
): OperationStream {
  const base = horizonUrl.replace(/\/+$/, "");
  return {
    subscribe({ onOperation, onError }) {
      let stopped = false;
      let cursor: string | null = null;
      const pull = async (): Promise<void> => {
        if (stopped) return;
        try {
          const url = `${base}/operations?order=asc&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
          const response = await fetcher(url);
          if (!response.ok) throw new Error(`Horizon returned ${response.status}`);
          const page = (await response.json()) as {
            _embedded?: { records?: Array<Record<string, unknown>> };
          };
          for (const record of page._embedded?.records ?? []) {
            const operation: StreamOperation = {
              id: String(record.id ?? record.paging_token ?? ""),
              asset:
                typeof record.asset_code === "string"
                  ? record.asset_issuer
                    ? `${record.asset_code}:${record.asset_issuer}`
                    : record.asset_code
                  : "XLM",
              from: typeof record.from === "string" ? record.from : undefined,
              to: typeof record.to === "string" ? record.to : undefined,
              ledger: typeof record.ledger === "number" ? record.ledger : undefined,
              createdAt: typeof record.created_at === "string" ? record.created_at : undefined,
            };
            cursor = String(record.paging_token ?? operation.id);
            onOperation(operation);
          }
        } catch (error) {
          onError(error instanceof Error ? error : new Error(String(error)));
        }
      };
      void pull();
      const timer = setInterval(() => void pull(), 5000);
      return () => {
        stopped = true;
        clearInterval(timer);
      };
    },
  };
}

/**
 * Subscribes to live operations, filters them and scores the relevant
 * accounts. Filtering happens before scoring so unmatched operations never
 * reach the detector.
 */
export function watch(
  filters: StreamFilters,
  onAlert: (alert: StreamAlert) => void,
  options: WatchOptions = {}
): StreamHandle {
  if (typeof onAlert !== "function") {
    throw new ValidationError("watch requires an alert callback");
  }
  const normalized = normalizeFilters(filters);
  const scorer = options.scorer;
  if (typeof scorer !== "function") {
    throw new ValidationError("watch requires a scorer (e.g. detector.scoreAccount)");
  }
  const maxReconnects = options.maxReconnects ?? 3;
  if (!Number.isInteger(maxReconnects) || maxReconnects < 0) {
    throw new ValidationError("maxReconnects must be a non-negative integer");
  }
  const stream =
    options.stream ??
    createHorizonOperationStream(options.horizonUrl ?? "https://horizon-testnet.stellar.org");
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const lifecycle = options.onLifecycle ?? (() => undefined);

  let closer: (() => void) | undefined;
  let running = true;
  let reconnects = 0;
  const pending = new Set<Promise<void>>();

  const connect = (): void => {
    if (!running) return;
    closer = stream.subscribe({
      onOperation(operation) {
        // Cheap filter check first; no scoring for unmatched operations.
        if (!matchesFilters(operation, { assets: normalized.assets, accounts: normalized.accounts })) {
          return;
        }
        const candidates = normalized.accounts.length > 0
          ? normalized.accounts.filter((account) => [operation.from, operation.to].includes(account))
          : [operation.from, operation.to].filter((value): value is string => typeof value === "string");
        for (const accountId of candidates) {
          const task = scorer(accountId)
            .then((result) => {
              if (!running) return;
              onAlert({ ...result, operationId: operation.id, accountId });
            })
            .catch((error: unknown) => {
              lifecycle("error", error instanceof Error ? error : new Error(String(error)));
            })
            .finally(() => pending.delete(task));
          pending.add(task);
        }
      },
      onError(error) {
        lifecycle("error", error);
        if (!running) return;
        if (reconnects >= maxReconnects) {
          lifecycle("disconnected", error);
          running = false;
          return;
        }
        reconnects += 1;
        closer?.();
        void sleep(options.reconnectDelayMs ?? 1000).then(() => {
          if (running) {
            lifecycle("connected");
            connect();
          }
        });
      },
    });
    lifecycle("connected");
  };

  connect();

  return {
    get isRunning() {
      return running;
    },
    async drain() {
      while (pending.size > 0) {
        await Promise.all([...pending]);
      }
    },
    close() {
      if (!running) return;
      running = false;
      closer?.();
      lifecycle("closed");
    },
  };
}

export default watch;
