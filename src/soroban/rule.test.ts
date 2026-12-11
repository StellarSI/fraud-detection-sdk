/** Unit tests for the Soroban interaction rule (issue #61). */

import { describe, expect, it } from "vitest";
import type { Transaction } from "../clients/horizon.js";
import { isModelPlugin } from "../models/types.js";
import { createDefaultRuleRegistry } from "../rules/registry.js";
import { createSorobanFeatureProvider, createSorobanRule, parseInvocations } from "./rule.js";

function tx(overrides: Record<string, unknown> = {}): Transaction {
  return {
    id: "tx-1",
    createdAt: "2026-01-01T00:00:00Z",
    sourceAccount: "GSENDER",
    type: "payment",
    amount: 0,
    pagingToken: "1",
    ...overrides,
  } as Transaction;
}

const invoke = tx({
  id: "tx-2",
  type: "invoke_host_function",
  invocation: { contract: "CONTRACT", function: "transfer" },
});

const safeInvoke = tx({
  id: "tx-3",
  type: "invoke_host_function",
  invocation: { contract: "OTHER", function: "balance" },
});

describe("Soroban interaction rule (issue #61)", () => {
  it("parses invocations and feeds the feature provider", () => {
    expect(parseInvocations([tx(), invoke, safeInvoke])).toHaveLength(2);
    const map = createSorobanFeatureProvider().compute({
      transactions: [tx(), invoke, safeInvoke],
    });
    expect(map).toMatchObject({
      sorobanInvocationCount: 2,
      sorobanHighRiskCount: 1,
      sorobanContractCount: 2,
      sorobanFunctionCount: 2,
      sorobanTopContract: "CONTRACT",
      sorobanTopFunction: "transfer",
    });
  });

  it("emits a detailed, conforming signal", () => {
    const features = createSorobanFeatureProvider().compute({ transactions: [invoke] });
    const rule = createSorobanRule();
    expect(rule.id).toBe("soroban-interaction");
    expect(rule.weight).toBeGreaterThan(0);
    const signal = rule.evaluate(features);
    expect(signal).toMatchObject({ id: "soroban-interaction" });
    expect(signal?.detail).toContain("CONTRACT");
    expect(signal?.detail).toContain("transfer");
  });

  it("is configurable per contract and function", () => {
    const features = createSorobanFeatureProvider().compute({ transactions: [invoke] });
    expect(createSorobanRule({ contracts: ["CONTRACT"] }).evaluate(features)).not.toBeNull();
    expect(createSorobanRule({ contracts: ["NOPE"] }).evaluate(features)).toBeNull();
    expect(createSorobanRule({ functions: ["transfer"] }).evaluate(features)).not.toBeNull();
    expect(createSorobanRule({ functions: ["balance"] }).evaluate(features)).toBeNull();
    // Maximum severity equals a max threshold and still emits.
    expect(createSorobanRule({ minScore: 1 }).evaluate(features)).not.toBeNull();
    // A mixed batch has lower severity and is filtered out.
    expect(
      createSorobanRule({ minScore: 0.8 }).evaluate({
        sorobanInvocationCount: 4,
        sorobanHighRiskCount: 1,
      })
    ).toBeNull();
  });

  it("stays silent without invocations or when high-risk only is disabled", () => {
    const rule = createSorobanRule();
    expect(rule.evaluate({ sorobanInvocationCount: 0 })).toBeNull();
    const safe = createSorobanFeatureProvider().compute({ transactions: [safeInvoke] });
    expect(rule.evaluate(safe)).toBeNull();
    expect(createSorobanRule({ highRiskOnly: false }).evaluate(safe)).not.toBeNull();
  });

  it("registers with the rule registry and validates options", () => {
    const registry = createDefaultRuleRegistry();
    expect(registry.ruleIds()).toContain("soroban-interaction");
    expect(registry.hasRule("soroban-interaction")).toBe(true);
    expect(() => createSorobanRule({ weight: 1.5 })).toThrow();
    expect(() => createSorobanRule({ contracts: [] })).toThrow();
    expect(() => createSorobanRule({ functions: [] })).toThrow();
  });
});
