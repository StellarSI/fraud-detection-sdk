/**
 * Soroban contract-invocation parsing (issue #60).
 *
 * Identifies `invoke_host_function` operations in normalized transaction
 * records (issue #13) and produces a stable invocation shape with contract,
 * function and an argument summary. Unknown contract shapes are tolerated:
 * fields that cannot be read are reported as `unknown` rather than throwing,
 * so a new Horizon payload cannot break scoring.
 */

import type { Transaction } from "../clients/horizon.js";

/** High-risk function names flagged for manual review. */
export const HIGH_RISK_FUNCTIONS = new Set([
  "transfer",
  "transfer_from",
  "mint",
  "burn",
  "set_admin",
  "upgrade",
  "update",
  "deploy",
  "create",
]);

/** Normalized Soroban invocation. */
export interface SorobanInvocation {
  /** Stable invocation id (transaction id + operation index when known). */
  readonly id: string;
  /** Source transaction id. */
  readonly transactionId: string;
  /** Contract id, or `unknown`. */
  readonly contractId: string;
  /** Invoked function name, or `unknown`. */
  readonly functionName: string;
  /** Short, sanitized argument summary. */
  readonly argsSummary: string;
  /** Invoking account. */
  readonly sourceAccount: string;
  /** Ledger when reported. */
  readonly ledger?: number;
  /** True when the function is in {@link HIGH_RISK_FUNCTIONS}. */
  readonly highRisk: boolean;
}

/** Max characters in an argument summary. */
export const DEFAULT_MAX_ARGS_LENGTH = 200;

type RawRecord = Transaction & Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function firstString(value: unknown, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const candidate = (value as Record<string, unknown> | undefined)?.[key];
    if (typeof candidate === "string" && candidate.trim().length > 0) return candidate.trim();
  }
  return undefined;
}

function summarizeArgs(value: unknown, maxLength: number): string {
  if (value === undefined || value === null) return "none";
  try {
    let text = typeof value === "string" ? value : JSON.stringify(value);
    if (text.length > maxLength) text = `${text.slice(0, maxLength)}…`;
    return text;
  } catch {
    return "unserializable";
  }
}

/** Returns true when the record is a Soroban host-function invocation. */
export function isSorobanInvocation(transaction: Transaction): boolean {
  if (!transaction || typeof transaction !== "object") return false;
  const raw = transaction as RawRecord;
  const type = String(transaction.type ?? "").toLowerCase();
  const typeI = raw.type_i;
  if (type.includes("invoke_host_function") || type === "soroban") return true;
  if (typeof typeI === "number" && typeI === 24) return true;
  if (typeof typeI === "string" && typeI === "24") return true;
  return isRecord(raw.invocation) || isRecord(raw.body);
}

/**
 * Parses one normalized transaction into a stable invocation.
 * Returns null when the record is not a Soroban invocation.
 */
export function parseInvocation(
  transaction: Transaction,
  maxArgsLength: number = DEFAULT_MAX_ARGS_LENGTH
): SorobanInvocation | null {
  if (!isSorobanInvocation(transaction)) return null;
  const raw = transaction as RawRecord;
  const sourceAccount =
    typeof transaction.sourceAccount === "string" && transaction.sourceAccount.length > 0
      ? transaction.sourceAccount
      : "unknown";

  // Horizon may nest invocation data under `invocation`, `body`, or expose
  // flat `contract`/`function` fields. Read only what is present.
  const invocation = isRecord(raw.invocation) ? raw.invocation : undefined;
  const body = isRecord(raw.body) ? raw.body : undefined;
  const contractId =
    firstString(invocation, ["contract", "contract_id", "contractId"]) ??
    firstString(body, ["contract", "contract_id", "contractId"]) ??
    firstString(raw, ["contract", "contract_id", "contractId"]) ??
    "unknown";
  const functionName =
    firstString(invocation, ["function", "function_name", "name"]) ??
    firstString(body, ["function", "function_name", "name"]) ??
    firstString(raw, ["function", "function_name"]) ??
    "unknown";
  const argsValue =
    invocation?.args ??
    invocation?.arguments ??
    body?.args ??
    body?.parameters ??
    raw.args ??
    raw.parameters;

  const operationIndex =
    typeof raw.operation_index === "number"
      ? String(raw.operation_index)
      : firstString(raw, ["operation_index"]);
  const id = operationIndex ? `${transaction.id}:${operationIndex}` : transaction.id;
  return {
    id,
    transactionId: transaction.id,
    contractId,
    functionName,
    argsSummary: summarizeArgs(argsValue, maxArgsLength),
    sourceAccount,
    ...(typeof transaction.ledger === "number" ? { ledger: transaction.ledger } : {}),
    highRisk: HIGH_RISK_FUNCTIONS.has(functionName.toLowerCase()),
  };
}

/** Parses all Soroban invocations in a transaction history, in order. */
export function parseInvocations(
  transactions: readonly Transaction[],
  maxArgsLength: number = DEFAULT_MAX_ARGS_LENGTH
): SorobanInvocation[] {
  if (!Array.isArray(transactions)) return [];
  const results: SorobanInvocation[] = [];
  for (const transaction of transactions) {
    const invocation = parseInvocation(transaction, maxArgsLength);
    if (invocation) results.push(invocation);
  }
  return results;
}

export default parseInvocations;
