/** Unit tests for reusable degree features (issue #47). */

import { describe, expect, it } from "vitest";
import type { Transaction } from "../clients/horizon.js";
import {
  DEFAULT_DEGREE_WINDOW_LEDGERS,
  createDegreeFeatureProvider,
  degreeFeaturesToFeatureMap,
  extractDegreeFeatures,
} from "./degreeFeatures.js";

function tx(id: string, from: string, to: string, ledger: number, createdAt = "2026-01-01T00:00:00Z"): Transaction {
  return {
    id,
    createdAt,
    sourceAccount: from,
    type: "payment",
    amount: 1,
    from,
    to,
    pagingToken: id,
    ledger,
  };
}

describe("degree features (issue #47)", () => {
  it("computes known in/out/total degree sequences", () => {
    const history = [
      tx("1", "A", "B", 100),
      tx("2", "A", "C", 100),
      tx("3", "D", "A", 100),
      tx("4", "A", "B", 100), // duplicate counterparty
    ];
    const features = extractDegreeFeatures(history, { accountId: "A" });

    expect(features.inDegree).toBe(1);
    expect(features.outDegree).toBe(2);
    expect(features.totalDegree).toBe(3);
    expect(features.uniqueCounterparties).toBe(3);
    expect(features.totalTxCount).toBe(4);
    expect(features.referenceLedger).toBe(100);
    expect(features.truncated).toBe(false);
  });

  it("supports a recent-ledger window", () => {
    const history = [
      tx("1", "A", "B", 100),
      tx("2", "C", "A", 101),
      tx("3", "A", "D", 110),
    ];
    const features = extractDegreeFeatures(history, {
      accountId: "A",
      windowLedgers: 2,
      referenceLedger: 110,
    });

    expect(features.windowInDegree).toBe(0);
    expect(features.windowOutDegree).toBe(1);
    expect(features.windowTotalDegree).toBe(1);
    expect(features.windowTxCount).toBe(1);
    expect(features.windowLedgers).toBe(2);
    expect(features.inDegree).toBe(1);
    expect(features.outDegree).toBe(2);
  });

  it("combines a time window with the ledger window", () => {
    const history = [
      tx("1", "A", "B", 100, "2026-01-01T00:00:00Z"),
      tx("2", "A", "C", 100, "2026-01-05T00:00:00Z"),
    ];
    const features = extractDegreeFeatures(history, {
      accountId: "A",
      windowMs: 60_000,
      now: "2026-01-01T00:00:30Z",
    });

    expect(features.windowTxCount).toBe(1);
    expect(features.windowOutDegree).toBe(1);
    expect(features.windowMs).toBe(60_000);
  });

  it("returns zeroed features for a missing account without throwing", () => {
    const features = extractDegreeFeatures([tx("1", "A", "B", 100)], {
      accountId: "MISSING",
    });
    expect(features.totalDegree).toBe(0);
    expect(features.windowTotalDegree).toBe(0);
    expect(features.totalTxCount).toBe(1);
  });

  it("defaults the window size and reports graph truncation", () => {
    const history = [tx("1", "A", "B", 100)];
    expect(extractDegreeFeatures(history, { accountId: "A" }).windowLedgers).toBe(
      DEFAULT_DEGREE_WINDOW_LEDGERS
    );

    const bounded = extractDegreeFeatures(history, {
      accountId: "A",
      maxNodes: 1,
    });
    expect(bounded.truncated).toBe(true);
  });

  it("flattens into the uniform feature map", () => {
    const features = extractDegreeFeatures(
      [tx("1", "A", "B", 100), tx("2", "C", "A", 100)],
      { accountId: "A" }
    );
    const map = degreeFeaturesToFeatureMap(features);
    expect(map).toMatchObject({
      degreeIn: 1,
      degreeOut: 1,
      degreeTotal: 2,
      degreeUniqueCounterparties: 2,
    });
  });

  it("runs as a registry-ready feature provider", () => {
    const provider = createDegreeFeatureProvider({ accountId: "A" });
    expect(provider.name).toBe("degree");
    const map = provider.compute({
      accountId: "A",
      transactions: [tx("1", "A", "B", 100), tx("2", "C", "A", 100)],
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(map["degreeTotal"]).toBe(2);
    expect(provider.compute({ transactions: [] })["degreeTotal"]).toBe(0);
  });

  it("validates options and transactions", () => {
    expect(() => extractDegreeFeatures("not-an-array" as never)).toThrow();
    expect(() =>
      extractDegreeFeatures([], { accountId: "A", windowLedgers: 0 })
    ).toThrow();
    expect(() =>
      extractDegreeFeatures([], { accountId: "A", windowMs: -1 })
    ).toThrow();
    expect(() =>
      extractDegreeFeatures([], { accountId: "A", referenceLedger: -1 })
    ).toThrow();
  });
});
