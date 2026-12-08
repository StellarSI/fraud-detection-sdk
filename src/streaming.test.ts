/** Unit tests for the streaming watch API (issue #55). */

import { describe, expect, it, vi } from "vitest";
import {
  createHorizonOperationStream,
  matchesFilters,
  normalizeFilters,
  watch,
  type OperationStream,
  type ScoreResult,
  type StreamAlert,
  type StreamLifecycleEvent,
} from "./streaming.js";

const score: ScoreResult = {
  score: 0.8,
  level: "high",
  signals: [{ id: "test", weight: 0.8 }],
};

function fakeStream() {
  let handlers: Parameters<OperationStream["subscribe"]>[0] | undefined;
  const close = vi.fn();
  const stream: OperationStream = {
    subscribe(next) {
      handlers = next;
      return close;
    },
  };
  return {
    stream,
    close,
    emit: (operation: Parameters<NonNullable<typeof handlers>["onOperation"]>[0]) =>
      handlers?.onOperation(operation),
    fail: (error: Error) => handlers?.onError(error),
  };
}

describe("streaming watch API (issue #55)", () => {
  it("validates and normalizes filters", () => {
    expect(normalizeFilters({ assets: ["USDC:G...", " XLM "] })).toEqual({
      assets: ["USDC:G...", "XLM"],
      accounts: [],
    });
    expect(() => normalizeFilters({ assets: "XLM" as never })).toThrow();
    expect(() => watch({}, () => undefined, { scorer: async () => score })).not.toThrow();
  });

  it("matches asset and account filters", () => {
    const operation = { id: "1", asset: "USDC:G...", from: "A", to: "B" };
    expect(matchesFilters(operation, { assets: ["USDC:G..."] })).toBe(true);
    expect(matchesFilters(operation, { assets: ["XLM"] })).toBe(false);
    expect(matchesFilters(operation, { accounts: ["B"] })).toBe(true);
    expect(matchesFilters(operation, { accounts: ["C"] })).toBe(false);
  });

  it("subscribes, filters before scoring and emits ScoreResult-shaped alerts", async () => {
    const source = fakeStream();
    const scorer = vi.fn(async () => score);
    const alerts: StreamAlert[] = [];
    const events: StreamLifecycleEvent[] = [];

    const handle = watch(
      { assets: ["USDC:G..."], accounts: ["B"] },
      (alert) => alerts.push(alert),
      { stream: source.stream, scorer, onLifecycle: (event) => events.push(event) }
    );

    expect(events).toContain("connected");
    expect(handle.isRunning).toBe(true);

    // Neither operation reaches the scorer.
    source.emit({ id: "0", asset: "XLM", from: "A", to: "B" });
    source.emit({ id: "1", asset: "USDC:G...", from: "A", to: "C" });
    await handle.drain();
    expect(scorer).not.toHaveBeenCalled();

    source.emit({ id: "2", asset: "USDC:G...", from: "A", to: "B" });
    await handle.drain();
    expect(scorer).toHaveBeenCalledTimes(1);
    expect(scorer).toHaveBeenCalledWith("B");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      score: 0.8,
      level: "high",
      signals: [{ id: "test", weight: 0.8 }],
      operationId: "2",
      accountId: "B",
    });
  });

  it("emits lifecycle events and reconnects on stream errors", async () => {
    const source = fakeStream();
    const sleep = vi.fn(async () => undefined);
    const events: StreamLifecycleEvent[] = [];
    const handle = watch(
      {},
      () => undefined,
      {
        stream: source.stream,
        scorer: async () => score,
        onLifecycle: (event) => events.push(event),
        maxReconnects: 1,
        sleep,
      }
    );

    source.fail(new Error("disconnect"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sleep).toHaveBeenCalledWith(1000);
    expect(events.filter((event) => event === "connected").length).toBeGreaterThanOrEqual(2);
    expect(events).toContain("error");

    source.fail(new Error("again"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(handle.isRunning).toBe(false);
    expect(events).toContain("disconnected");
  });

  it("closes cleanly and rejects invalid options", () => {
    const source = fakeStream();
    const events: StreamLifecycleEvent[] = [];
    const handle = watch({}, () => undefined, {
      stream: source.stream,
      scorer: async () => score,
      onLifecycle: (event) => events.push(event),
    });
    handle.close();
    expect(source.close).toHaveBeenCalledTimes(1);
    expect(events).toContain("closed");
    expect(handle.isRunning).toBe(false);

    expect(() =>
      watch({}, () => undefined, { scorer: async () => score, maxReconnects: -1 })
    ).toThrow();
    expect(() => watch({}, undefined as never)).toThrow();
  });

  it("builds a Horizon polling stream with canonical asset ids", async () => {
    const fetcher = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        _embedded: {
          records: [
            {
              id: "1",
              paging_token: "1",
              from: "A",
              to: "B",
              asset_code: "USDC",
              asset_issuer: "G...",
            },
          ],
        },
      }),
    })) as unknown as typeof fetch;
    const source = createHorizonOperationStream("https://horizon.test/", fetcher);
    const operations: Array<{ asset?: string }> = [];
    source.subscribe({
      onOperation: (operation) => operations.push(operation),
      onError: () => undefined,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetcher).toHaveBeenCalledWith(
      "https://horizon.test/operations?order=asc&limit=200"
    );
    expect(operations[0].asset).toBe("USDC:G...");
  });
});
