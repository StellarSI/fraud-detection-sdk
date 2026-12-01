/**
 * Fan-in / fan-out degree features (issue #47).
 *
 * Degree is the most basic graph statistic and a primary signal for
 * coordinated activity. This module exposes per-account in/out/total degree
 * as a reusable feature family (issue #24) with an optional recent-ledger
 * window, so detectors such as rapid fan-in/out (#37) do not have to bury
 * their own degree computation.
 *
 * Computation reuses the bounded counterparty graph (#20, #46) and is
 * deterministic: identical context produces identical output, and graph
 * truncation is reported rather than hidden.
 */

import type { Transaction } from "../clients/horizon.js";
import { ValidationError } from "../errors.js";
import {
  DEFAULT_MAX_GRAPH_EDGES,
  DEFAULT_MAX_GRAPH_NODES,
  buildCounterpartyGraph,
} from "../features/graph.js";
import type {
  FeatureContext,
  FeatureMap,
  FeatureProvider,
} from "../features/types.js";

/** Default number of ledgers in the short degree window. */
export const DEFAULT_DEGREE_WINDOW_LEDGERS = 10;

/** Options for {@link extractDegreeFeatures}. */
export interface DegreeFeatureOptions {
  /** Account being scored. A missing account yields zeroed features. */
  readonly accountId?: string;
  /** Ledger window size ending at the reference ledger. Default: 10. */
  readonly windowLedgers?: number;
  /** Reference ledger; defaults to the newest ledger in the history. */
  readonly referenceLedger?: number;
  /** Optional time window in milliseconds, combined with the ledger window. */
  readonly windowMs?: number;
  /** Reference time for `windowMs`; defaults to `Date.now()`. */
  readonly now?: Date | string | number;
  /** Maximum distinct graph nodes retained. */
  readonly maxNodes?: number;
  /** Maximum distinct graph edges retained. */
  readonly maxEdges?: number;
}

/** Per-account degree features. */
export interface DegreeFeatures {
  /** Distinct senders paying the account over the whole history. */
  readonly inDegree: number;
  /** Distinct recipients paid by the account over the whole history. */
  readonly outDegree: number;
  /** {@link inDegree} + {@link outDegree}. */
  readonly totalDegree: number;
  /** Distinct counterparties in the undirected projection. */
  readonly uniqueCounterparties: number;
  /** Distinct senders inside the recent ledger window. */
  readonly windowInDegree: number;
  /** Distinct recipients inside the recent ledger window. */
  readonly windowOutDegree: number;
  /** {@link windowInDegree} + {@link windowOutDegree}. */
  readonly windowTotalDegree: number;
  /** Number of transactions inside the window. */
  readonly windowTxCount: number;
  /** Ledger window size applied. */
  readonly windowLedgers: number;
  /** Time window applied in milliseconds; 0 when disabled. */
  readonly windowMs: number;
  /** Reference ledger used for the window, or 0 when unknown. */
  readonly referenceLedger: number;
  /** True when the bounded graph dropped nodes or edges. */
  readonly truncated: boolean;
  /** Total transactions considered. */
  readonly totalTxCount: number;
}

function resolveWindowLedgers(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_DEGREE_WINDOW_LEDGERS;
  }
  if (!Number.isInteger(value) || value < 1) {
    throw new ValidationError("windowLedgers must be a positive integer");
  }
  return value;
}

function resolveWindowMs(value: number | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new ValidationError("windowMs must be a positive finite number when provided");
  }
  return value;
}

function resolveReferenceTime(now: DegreeFeatureOptions["now"]): number {
  if (now === undefined) {
    return Date.now();
  }
  const parsed =
    now instanceof Date
      ? now.getTime()
      : typeof now === "number"
        ? now
        : Date.parse(now);
  if (!Number.isFinite(parsed) || !Number.isFinite(new Date(parsed).getTime())) {
    throw new ValidationError(
      "now must be a valid Date, millisecond timestamp, or ISO-8601 string"
    );
  }
  return parsed;
}

function resolveReferenceLedger(
  transactions: readonly Transaction[],
  provided: number | undefined
): number | undefined {
  if (provided !== undefined) {
    if (!Number.isInteger(provided) || provided < 0) {
      throw new ValidationError("referenceLedger must be a non-negative integer");
    }
    return provided;
  }
  let newest = -1;
  for (const transaction of transactions) {
    if (!transaction || typeof transaction !== "object") continue;
    const ledger = transaction.ledger;
    if (typeof ledger === "number" && Number.isFinite(ledger) && ledger >= 0 && ledger > newest) {
      newest = ledger;
    }
  }
  return newest >= 0 ? newest : undefined;
}

function parseTimestamp(value: string | undefined): number | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function zeroedFeatures(
  windowLedgers: number,
  windowMs: number,
  referenceLedger: number,
  totalTxCount: number
): DegreeFeatures {
  return {
    inDegree: 0,
    outDegree: 0,
    totalDegree: 0,
    uniqueCounterparties: 0,
    windowInDegree: 0,
    windowOutDegree: 0,
    windowTotalDegree: 0,
    windowTxCount: 0,
    windowLedgers,
    windowMs,
    referenceLedger,
    truncated: false,
    totalTxCount,
  };
}

/**
 * Computes per-account degree features from a normalized history (issue #13).
 *
 * The short window is inclusive: transactions with a ledger in
 * `[referenceLedger - windowLedgers + 1, referenceLedger]` count towards the
 * windowed degrees. When `windowMs` is set, a transaction must additionally
 * carry a timestamp within that time window.
 */
export function extractDegreeFeatures(
  transactions: readonly Transaction[],
  options: DegreeFeatureOptions = {}
): DegreeFeatures {
  if (!Array.isArray(transactions)) {
    throw new ValidationError("transactions must be an array");
  }
  const accountId =
    typeof options.accountId === "string" ? options.accountId.trim() : "";
  const windowLedgers = resolveWindowLedgers(options.windowLedgers);
  const windowMs = resolveWindowMs(options.windowMs);
  const referenceLedger = resolveReferenceLedger(
    transactions,
    options.referenceLedger
  );
  const reference = resolveReferenceTime(options.now);
  const timeStart = windowMs === undefined ? undefined : reference - windowMs;
  const windowStart =
    referenceLedger === undefined ? -Infinity : referenceLedger - windowLedgers + 1;

  const totalGraph = buildCounterpartyGraph(transactions, {
    maxNodes: options.maxNodes ?? DEFAULT_MAX_GRAPH_NODES,
    maxEdges: options.maxEdges ?? DEFAULT_MAX_GRAPH_EDGES,
  });

  if (accountId.length === 0) {
    return zeroedFeatures(
      windowLedgers,
      windowMs ?? 0,
      referenceLedger ?? 0,
      transactions.length
    );
  }

  const windowed: Transaction[] = [];
  for (const transaction of transactions) {
    if (!transaction || typeof transaction !== "object") continue;
    if (referenceLedger !== undefined) {
      const ledger = transaction.ledger;
      if (
        typeof ledger !== "number" ||
        !Number.isFinite(ledger) ||
        ledger < windowStart ||
        ledger > referenceLedger
      ) {
        continue;
      }
    }
    if (timeStart !== undefined) {
      const timestamp = parseTimestamp(transaction.createdAt);
      if (timestamp === undefined || timestamp < timeStart || timestamp > reference) {
        continue;
      }
    }
    windowed.push(transaction);
  }
  const windowGraph = buildCounterpartyGraph(windowed, {
    maxNodes: options.maxNodes ?? DEFAULT_MAX_GRAPH_NODES,
    maxEdges: options.maxEdges ?? DEFAULT_MAX_GRAPH_EDGES,
  });

  const inDegree = totalGraph.inDegree(accountId);
  const outDegree = totalGraph.outDegree(accountId);
  const windowInDegree = windowGraph.inDegree(accountId);
  const windowOutDegree = windowGraph.outDegree(accountId);

  return {
    inDegree,
    outDegree,
    totalDegree: inDegree + outDegree,
    uniqueCounterparties: totalGraph.degree(accountId),
    windowInDegree,
    windowOutDegree,
    windowTotalDegree: windowInDegree + windowOutDegree,
    windowTxCount: windowed.length,
    windowLedgers,
    windowMs: windowMs ?? 0,
    referenceLedger: referenceLedger ?? 0,
    truncated: totalGraph.truncated || windowGraph.truncated,
    totalTxCount: transactions.length,
  };
}

/** Flattens degree features into the registry's uniform map (#24). */
export function degreeFeaturesToFeatureMap(features: DegreeFeatures): FeatureMap {
  return {
    degreeIn: features.inDegree,
    degreeOut: features.outDegree,
    degreeTotal: features.totalDegree,
    degreeUniqueCounterparties: features.uniqueCounterparties,
    degreeWindowIn: features.windowInDegree,
    degreeWindowOut: features.windowOutDegree,
    degreeWindowTotal: features.windowTotalDegree,
    degreeWindowTxCount: features.windowTxCount,
    degreeWindowLedgers: features.windowLedgers,
    degreeWindowMs: features.windowMs,
    degreeReferenceLedger: features.referenceLedger,
    degreeTruncated: features.truncated,
    degreeTotalTxCount: features.totalTxCount,
  };
}

/** Provider options for {@link createDegreeFeatureProvider}. */
export interface DegreeFeatureProviderOptions extends DegreeFeatureOptions {}

/** Creates a registry-ready degree feature provider (#24, #47). */
export function createDegreeFeatureProvider(
  options: DegreeFeatureProviderOptions = {}
): FeatureProvider {
  return {
    name: "degree",
    compute(context: FeatureContext): FeatureMap {
      if (!Array.isArray(context?.transactions)) {
        throw new ValidationError(
          "Degree features require FeatureContext.transactions (issue #13)"
        );
      }
      return degreeFeaturesToFeatureMap(
        extractDegreeFeatures(context.transactions, {
          ...options,
          accountId: context.accountId ?? options.accountId,
          now: context.now ?? options.now,
        })
      );
    },
  };
}

export default extractDegreeFeatures;
