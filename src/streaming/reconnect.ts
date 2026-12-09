/**
 * Stream reconnect and error recovery (issue #57).
 *
 * Wraps an {@link OperationStream} with a reconnect state machine: bounded
 * exponential backoff with jitter, checkpointed resume position, lifecycle
 * events and operation de-duplication so a reconnect cannot emit duplicate
 * alerts or silently skip work.
 *
 * The wrapper is independent of `watch()` (#55) and uses injected `sleep`
 * and `random` so tests simulate drops deterministically without timers.
 */

import { ValidationError } from "../errors.js";
import type { OperationStream, StreamOperation } from "../streaming.js";

/** Configurable backoff parameters. */
export interface ReconnectConfig {
  /** Initial delay in milliseconds. Default: 1000. */
  readonly baseDelayMs?: number;
  /** Ceiling for a single delay. Default: 30_000. */
  readonly maxDelayMs?: number;
  /** Maximum reconnect attempts before giving up. Default: 10. */
  readonly maxAttempts?: number;
  /** Jitter fraction in [0, 1]. Default: 0.2. */
  readonly jitter?: number;
}

/** Options for {@link createResilientStream}. */
export interface ResilientStreamOptions extends ReconnectConfig {
  /** Injected sleep; defaults to `setTimeout`. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Injected random source in [0, 1); defaults to Math.random. */
  readonly random?: () => number;
  /** Lifecycle listener. */
  readonly onLifecycle?: (event: ReconnectEvent) => void;
  /** Starting position for resume. */
  readonly initialCheckpoint?: StreamCheckpoint;
}

/** Reconnect lifecycle events. */
export type ReconnectEvent =
  | "connected"
  | "disconnected"
  | "reconnecting"
  | "reconnected"
  | "exhausted"
  | "closed";

/** Resume position of a resilient stream. */
export interface StreamCheckpoint {
  /** Last delivered cursor/id. */
  readonly cursor?: string;
  /** Highest observed ledger. */
  readonly ledger?: number;
  /** Number of operations delivered. */
  readonly delivered: number;
}

/** A resilient stream exposing its live checkpoint. */
export interface ResilientStream extends OperationStream {
  /** Current checkpoint (snapshot). */
  checkpoint(): StreamCheckpoint;
  /** Stops the stream and cancels pending reconnects. */
  close(): void;
}

function numberInRange(value: number | undefined, fallback: number, min: number, label: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min) {
    throw new ValidationError(`${label} must be a finite number >= ${min}`);
  }
  return value;
}

/** Computes the next delay with exponential backoff and jitter. */
export function backoffDelay(
  attempt: number,
  config: ReconnectConfig = {},
  random: () => number = Math.random
): number {
  const base = numberInRange(config.baseDelayMs, 1000, 0, "baseDelayMs");
  const max = numberInRange(config.maxDelayMs, 30_000, 0, "maxDelayMs");
  const jitter = numberInRange(config.jitter, 0.2, 0, "jitter");
  if (jitter > 1) throw new ValidationError("jitter must be <= 1");
  if (!Number.isInteger(attempt) || attempt < 0) {
    throw new ValidationError("attempt must be a non-negative integer");
  }
  const exponential = Math.min(max, base * 2 ** attempt);
  const factor = 1 + (random() * 2 - 1) * jitter;
  return Math.max(0, Math.min(max, Math.round(exponential * factor)));
}

/**
 * Wraps a stream with reconnect/resume behavior.
 *
 * Resume guarantee: operations already delivered are tracked by id and
 * skipped on a later delivery, and the last cursor/ledger is exposed via
 * `checkpoint()` so callers can persist it. The stream may redeliver an
 * operation after a disconnect, but the wrapper emits it only once.
 */
export function createResilientStream(
  stream: OperationStream,
  options: ResilientStreamOptions = {}
): ResilientStream {
  if (!stream || typeof stream.subscribe !== "function") {
    throw new ValidationError("resilient stream requires an OperationStream");
  }
  const maxAttempts = numberInRange(options.maxAttempts, 10, 0, "maxAttempts");
  if (!Number.isInteger(maxAttempts)) throw new ValidationError("maxAttempts must be an integer");
  const jitter = numberInRange(options.jitter, 0.2, 0, "jitter");
  if (jitter > 1) throw new ValidationError("jitter must be <= 1");
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const lifecycle = options.onLifecycle ?? (() => undefined);

  const seen = new Set<string>();
  let cursor = options.initialCheckpoint?.cursor;
  let ledger = options.initialCheckpoint?.ledger;
  let delivered = options.initialCheckpoint?.delivered ?? 0;
  let attempts = 0;
  let closed = false;
  let activeCloser: (() => void) | undefined;
  let handlers: Parameters<OperationStream["subscribe"]>[0] | undefined;

  const emit = (event: ReconnectEvent): void => lifecycle(event);

  const attach = (): void => {
    if (closed) return;
    activeCloser = stream.subscribe({
      onOperation(operation: StreamOperation) {
        if (operation.id && seen.has(operation.id)) return;
        if (operation.id) seen.add(operation.id);
        if (operation.ledger !== undefined) {
          ledger = Math.max(ledger ?? operation.ledger, operation.ledger);
        }
        cursor = operation.id ?? cursor;
        delivered += 1;
        handlers?.onOperation(operation);
      },
      onError(error: Error) {
        if (closed) return;
        emit("disconnected");
        if (attempts >= maxAttempts) {
          emit("exhausted");
          closed = true;
          handlers?.onError(error);
          return;
        }
        const delay = backoffDelay(attempts, options, random);
        attempts += 1;
        emit("reconnecting");
        activeCloser?.();
        void sleep(delay).then(() => {
          if (closed) return;
          emit("reconnected");
          attach();
        });
      },
    });
  };

  return {
    subscribe(next) {
      handlers = next;
      attach();
      emit("connected");
      return () => {
        closed = true;
        activeCloser?.();
        emit("closed");
      };
    },
    checkpoint: () => ({
      ...(cursor !== undefined ? { cursor } : {}),
      ...(ledger !== undefined ? { ledger } : {}),
      delivered,
    }),
    close() {
      closed = true;
      activeCloser?.();
      emit("closed");
    },
  };
}

export default createResilientStream;
