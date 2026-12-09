/** Unit tests for stream reconnect and recovery (issue #57). */

import { describe, expect, it, vi } from "vitest";
import type { OperationStream, StreamOperation } from "../streaming.js";
import {
  backoffDelay,
  createResilientStream,
  type ReconnectEvent,
  type ResilientStream,
} from "./reconnect.js";

function fakeStream() {
  let handlers: Parameters<OperationStream["subscribe"]>[0] | undefined;
  let closes = 0;
  return {
    stream: {
      subscribe(next) {
        handlers = next;
        return () => { closes += 1; };
      },
    } as OperationStream,
    emit: (operation: StreamOperation) => handlers?.onOperation(operation),
    fail: (error: Error) => handlers?.onError(error),
    get closes() { return closes; },
  };
}

const operation = (id: string, ledger: number): StreamOperation => ({
  id,
  ledger,
  asset: "USDC:GISSUER",
  from: "GSENDER",
  to: "GRECIPIENT",
});

describe("stream reconnect and recovery (issue #57)", () => {
  it("computes bounded exponential backoff with deterministic jitter", () => {
    const random = vi.fn(() => 1); // +jitter
    expect(backoffDelay(0, { baseDelayMs: 1000, maxDelayMs: 5000, jitter: 0.1 }, random)).toBe(1100);
    expect(backoffDelay(1, { baseDelayMs: 1000, maxDelayMs: 5000, jitter: 0.1 }, random)).toBe(2200);
    expect(backoffDelay(10, { baseDelayMs: 1000, maxDelayMs: 5000, jitter: 0.1 }, random)).toBe(5000);
    expect(() => backoffDelay(-1)).toThrow();
    expect(() => backoffDelay(0, { jitter: 2 })).toThrow();
  });

  it("reconnects with backoff and resumes from the checkpoint", async () => {
    const source = fakeStream();
    const sleeps: number[] = [];
    const events: ReconnectEvent[] = [];
    const resilient = createResilientStream(source.stream, {
      baseDelayMs: 100,
      maxAttempts: 2,
      random: () => 0.5,
      sleep: async (ms) => { sleeps.push(ms); },
      onLifecycle: (event) => events.push(event),
    });
    const delivered: string[] = [];
    resilient.subscribe({
      onOperation: (op) => delivered.push(op.id ?? ""),
      onError: () => undefined,
    });

    source.emit(operation("1", 100));
    expect(resilient.checkpoint()).toEqual({ cursor: "1", ledger: 100, delivered: 1 });

    source.fail(new Error("drop"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sleeps).toHaveLength(1);
    expect(events).toContain("reconnecting");
    expect(events).toContain("reconnected");
    expect(source.closes).toBe(1);

    // Same operation after reconnect must not be emitted twice.
    source.emit(operation("1", 100));
    source.emit(operation("2", 101));
    expect(delivered).toEqual(["1", "2"]);
    expect(resilient.checkpoint()).toEqual({ cursor: "2", ledger: 101, delivered: 2 });
  });

  it("gives up after max attempts and closes cleanly", async () => {
    const source = fakeStream();
    const events: ReconnectEvent[] = [];
    const resilient: ResilientStream = createResilientStream(source.stream, {
      maxAttempts: 0,
      sleep: async () => undefined,
      onLifecycle: (event) => events.push(event),
    });
    resilient.subscribe({ onOperation: () => undefined, onError: () => undefined });
    source.fail(new Error("drop"));
    expect(events).toContain("exhausted");

    const other = createResilientStream(source.stream, { sleep: async () => undefined });
    other.close();
    expect(events).toContain("closed");
  });

  it("validates its inputs", () => {
    expect(() => createResilientStream({} as never)).toThrow();
    expect(() => createResilientStream(fakeStream().stream, { maxAttempts: -1 })).toThrow();
    expect(() => createResilientStream(fakeStream().stream, { jitter: 1.5 })).toThrow();
  });
});
