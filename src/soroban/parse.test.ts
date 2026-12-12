/** Unit tests for Soroban invocation parsing (issue #60). */

import { describe, expect, it } from "vitest";
import type { Transaction } from "../clients/horizon.js";
import {
  isSorobanInvocation,
  parseInvocation,
  parseInvocations,
} from "./parse.js";

function tx(overrides: Partial<Transaction> & Record<string, unknown> = {}): Transaction {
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

describe("Soroban parsing (issue #60)", () => {
  it("identifies invoke operations and ignores others", () => {
    expect(isSorobanInvocation(tx({ type: "invoke_host_function" }))).toBe(true);
    expect(isSorobanInvocation(tx({ type_i: 24 }))).toBe(true);
    expect(isSorobanInvocation(tx({ invocation: { contract: "C..." } }))).toBe(true);
    expect(isSorobanInvocation(tx({ type: "payment" }))).toBe(false);
  });

  it("parses nested invocation metadata", () => {
    const invocation = parseInvocation(
      tx({
        type: "invoke_host_function",
        ledger: 123,
        operation_index: 3,
        invocation: {
          contract: "CONTRACT",
          function: "transfer",
          args: [{ to: "GB..." }, { amount: 100 }],
        },
      })
    );
    expect(invocation).toMatchObject({
      id: "tx-1:3",
      transactionId: "tx-1",
      contractId: "CONTRACT",
      functionName: "transfer",
      sourceAccount: "GSENDER",
      ledger: 123,
      highRisk: true,
    });
    expect(invocation?.argsSummary).toContain("amount");
  });

  it("reads flat fields and tolerates unknown shapes", () => {
    const flat = parseInvocation(
      tx({ type: "soroban", contract_id: "C1", function_name: "balance" })
    );
    expect(flat).toMatchObject({
      contractId: "C1",
      functionName: "balance",
      highRisk: false,
      argsSummary: "none",
    });

    const unknown = parseInvocation(tx({ type: "invoke_host_function", invocation: {} }));
    expect(unknown).toMatchObject({ contractId: "unknown", functionName: "unknown" });
  });

  it("bounds argument summaries and ignores non-invocations in a batch", () => {
    const parsed = parseInvocations(
      [
        tx({ type: "payment" }),
        tx({ type: "invoke_host_function", args: "x".repeat(500) }),
      ],
      10
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0].argsSummary.length).toBeLessThanOrEqual(11);
    expect(parseInvocations("bad" as never)).toEqual([]);
  });
});
