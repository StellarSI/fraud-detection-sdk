/**
 * Contract-interaction signal plugin (issue #61).
 *
 * Wraps Soroban invocations in a rule conforming to the pluggable rules engine
 * (#25) so they flow through the same scoring pipeline as every other
 * detector. The signal detail names the contract and function, and alerting
 * is configurable per contract or function.
 *
 * A companion feature provider exposes invocation counts in the unified
 * feature map (#24), keeping the rule pure with respect to its context.
 */

import type { Transaction } from "../clients/horizon.js";
import { ValidationError } from "../errors.js";
import type { FeatureContext, FeatureMap, FeatureProvider } from "../features/types.js";
import type { Signal } from "../types.js";
import type { Rule, RuleContext } from "../rules/engine.js";

/** Minimal normalized invocation used by the feature/rule. */
export interface Invocation {
  readonly contractId: string;
  readonly functionName: string;
  readonly highRisk: boolean;
}

/** Options for the Soroban rule. */
export interface SorobanRuleOptions {
  /** Rule weight in [0, 1]. Default: 0.55. */
  readonly weight?: number;
  /** Only these contracts trigger alerts; omitted means all. */
  readonly contracts?: readonly string[];
  /** Only these functions trigger alerts; omitted means all. */
  readonly functions?: readonly string[];
  /** Emit only for high-risk functions. Default: true. */
  readonly highRiskOnly?: boolean;
  /** Minimum severity before a signal is emitted. Default: 0. */
  readonly minScore?: number;
}

const HIGH_RISK = new Set([
  "transfer", "transfer_from", "mint", "burn", "set_admin",
  "upgrade", "update", "deploy", "create",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown, keys: readonly string[]): string {
  for (const key of keys) {
    const candidate = (value as Record<string, unknown> | undefined)?.[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return "unknown";
}

/** Tolerant invocation parser; unknown shapes produce `unknown` fields. */
export function parseInvocations(transactions: readonly Transaction[]): Invocation[] {
  if (!Array.isArray(transactions)) return [];
  const result: Invocation[] = [];
  for (const transaction of transactions) {
    if (!transaction || typeof transaction !== "object") continue;
    const raw = transaction as Transaction & Record<string, unknown>;
    const type = String(transaction.type ?? "").toLowerCase();
    const nested = isRecord(raw.invocation) ? raw.invocation : isRecord(raw.body) ? raw.body : undefined;
    const isInvoke =
      type.includes("invoke_host_function") ||
      type === "soroban" ||
      raw.type_i === 24 ||
      raw.type_i === "24" ||
      nested !== undefined;
    if (!isInvoke) continue;
    const contractId = readString(nested, ["contract", "contract_id", "contractId"]) === "unknown"
      ? readString(raw, ["contract", "contract_id", "contractId"])
      : readString(nested, ["contract", "contract_id", "contractId"]);
    const functionName = readString(nested, ["function", "function_name", "name"]) === "unknown"
      ? readString(raw, ["function", "function_name"])
      : readString(nested, ["function", "function_name", "name"]);
    result.push({
      contractId,
      functionName,
      highRisk: HIGH_RISK.has(functionName.toLowerCase()),
    });
  }
  return result;
}

/** Feature provider exposing Soroban invocation statistics (#24). */
export function createSorobanFeatureProvider(): FeatureProvider {
  return {
    name: "soroban",
    compute(context: FeatureContext): FeatureMap {
      const invocations = parseInvocations(context.transactions ?? []);
      const contracts = new Set(invocations.map((item) => item.contractId));
      const functions = new Set(invocations.map((item) => item.functionName));
      const top = invocations.find((item) => item.highRisk) ?? invocations[0];
      return {
        sorobanInvocationCount: invocations.length,
        sorobanHighRiskCount: invocations.filter((item) => item.highRisk).length,
        sorobanContractCount: contracts.size,
        sorobanFunctionCount: functions.size,
        ...(top !== undefined ? {
          sorobanTopContract: top.contractId,
          sorobanTopFunction: top.functionName,
        } : {}),
      };
    },
  };
}

function unit(value: number | undefined, fallback: number, label: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ValidationError(`${label} must be a finite number in [0, 1]`);
  }
  return value;
}

/** Creates the conforming Soroban interaction rule (#25). */
export function createSorobanRule(options: SorobanRuleOptions = {}): Rule {
  const weight = unit(options.weight, 0.55, "weight");
  const minScore = unit(options.minScore, 0, "minScore");
  const contracts = options.contracts ? new Set(options.contracts.map((value) => value.trim())) : undefined;
  const functions = options.functions ? new Set(options.functions.map((value) => value.trim())) : undefined;
  if (contracts && contracts.size === 0) throw new ValidationError("contracts must not be empty");
  if (functions && functions.size === 0) throw new ValidationError("functions must not be empty");

  return {
    id: "soroban-interaction",
    weight,
    evaluate(context: RuleContext): Signal | null {
      const count = typeof context["sorobanInvocationCount"] === "number"
        ? context["sorobanInvocationCount"] as number
        : 0;
      if (count <= 0) return null;
      const highRisk = typeof context["sorobanHighRiskCount"] === "number"
        ? context["sorobanHighRiskCount"] as number
        : 0;
      const severity = Math.min(1, highRisk / Math.max(1, count));
      if (severity <= minScore) return null;
      if (options.highRiskOnly !== false && highRisk === 0) return null;

      const contract = typeof context["sorobanTopContract"] === "string"
        ? context["sorobanTopContract"] as string
        : "unknown";
      const func = typeof context["sorobanTopFunction"] === "string"
        ? context["sorobanTopFunction"] as string
        : "unknown";
      if (contracts && !contracts.has(contract)) return null;
      if (functions && !functions.has(func)) return null;

      return {
        id: "soroban-interaction",
        weight: severity,
        detail:
          `Soroban interaction: ${count} invocation(s), ` +
          `${highRisk} high-risk; contract ${contract}, function ${func}`,
      };
    },
  };
}

export default createSorobanRule;
