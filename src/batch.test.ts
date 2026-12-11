/** Unit tests for batch mode (issue #58). */

import { describe, expect, it, vi } from "vitest";
import { normalizeAccounts, runBatch, type BatchWindow } from "./batch.js";
import type { ScoreResult } from "./types.js";

function score(value: number, level: ScoreResult["level"] = "low"): ScoreResult {
  return { score: value, level, signals: [] };
}

const window: BatchWindow = {
  from: "2026-01-01T00:00:00Z",
  to: "2026-01-31T23:59:59Z",
  fromLedger: 100,
  toLedger: 200,
};

describe("batch mode (issue #58)", () => {
  it("scores accounts over a window with progress and a summary", async () => {
    const scorer = vi.fn(async (account: string) => score(account === "A" ? 0.8 : 0.2, account === "A" ? "high" : "low"));
    const progress: string[] = [];
    const summary = await runBatch(["A", "B"], scorer, {
      window,
      onProgress: (event) => progress.push(`${event.accountId}:${event.completed}/${event.total}`),
    });

    expect(summary.total).toBe(2);
    expect(summary.succeeded).toBe(2);
    expect(summary.failed).toBe(0);
    expect(summary.byLevel).toEqual({ high: 1, low: 1 });
    expect(summary.meanScore).toBe(0.5);
    expect(summary.items.map((item) => item.accountId)).toEqual(["A", "B"]);
    expect(summary.window).toEqual(window);
    expect(progress).toEqual(["A:1/2", "B:2/2"]);
    expect(scorer).toHaveBeenCalledWith("A", window);
  });

  it("uses the same ScoreResult shape as streaming", async () => {
    const result = score(0.9, "high");
    const summary = await runBatch(["A"], async () => result);
    expect(summary.items[0].result).toEqual(result);
  });

  it("reports failures without dropping successful results", async () => {
    const summary = await runBatch(["A", "B", "C"], async (account) => {
      if (account === "B") throw new Error("horizon down");
      return score(0.4, "medium");
    });
    expect(summary.succeeded).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.errors["B"]).toBe("horizon down");
    expect(summary.items.map((item) => item.accountId)).toEqual(["A", "C"]);
  });

  it("deduplicates accounts and supports concurrency", async () => {
    expect(normalizeAccounts([" A ", "A", "B"])).toEqual(["A", "B"]);
    const summary = await runBatch(["A", "B", "C"], async () => score(0.1), {
      concurrency: 2,
    });
    expect(summary.succeeded).toBe(3);
  });

  it("validates inputs", async () => {
    expect(() => normalizeAccounts([])).not.toThrow();
    expect(() => normalizeAccounts([" "])).toThrow();
    await expect(runBatch(["A"], undefined as never)).rejects.toThrow();
    await expect(runBatch(["A"], async () => score(0.1), { concurrency: 0 })).rejects.toThrow();
    await expect(
      runBatch(["A"], async () => score(0.1), { window: { from: "b", to: "a" } })
    ).rejects.toThrow();
    await expect(
      runBatch(["A"], async () => score(0.1), { window: { fromLedger: 10, toLedger: 1 } })
    ).rejects.toThrow();
  });
});
