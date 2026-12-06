import { describe, expect, it } from "vitest";
import { loadHorizonFixture } from "./fixtures";

describe("Horizon response test fixtures", () => {
  it("loads empty account fixture offline", () => {
    const acc = loadHorizonFixture<{ subentry_count: number; balances: unknown[] }>(
      "horizon-account-empty.json"
    );
    expect(acc.subentry_count).toBe(0);
    expect(acc.balances).toHaveLength(1);
  });

  it("loads many-trustlines account fixture offline", () => {
    const acc = loadHorizonFixture<{ subentry_count: number; balances: unknown[] }>(
      "horizon-account-many-trustlines.json"
    );
    expect(acc.subentry_count).toBeGreaterThanOrEqual(5);
    expect(acc.balances.length).toBeGreaterThan(5);
  });

  it("loads transactions fixture covering all memo types offline", () => {
    const txs = loadHorizonFixture<{
      _embedded: { records: Array<{ memo_type: string }> };
    }>("horizon-transactions-memos.json");
    const memoTypes = txs._embedded.records.map((r) => r.memo_type);
    expect(memoTypes).toEqual(["none", "text", "id", "hash", "return"]);
  });
});
