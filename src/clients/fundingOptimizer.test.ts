/** Unit tests for the funding-optimizer client adapter (issue #62). */

import { describe, expect, it, vi } from "vitest";
import { FraudDetectorError, NetworkError } from "../errors.js";
import {
  FUNDING_OPTIMIZER_ENDPOINTS,
  createFundingOptimizerClient,
  normalizeAllocationLine,
  normalizeRiskCheck,
} from "./fundingOptimizer.js";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: new Headers({ "content-type": "application/json" }),
  } as Response;
}

const allocations = {
  allocations: [
    { program: "cash-ng", asset: "USDC", amount: 100_000, evidence: ["hash-a"] },
  ],
};

describe("funding-optimizer client (issue #62)", () => {
  it("calls the documented endpoints and normalizes allocations", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(allocations));
    const client = createFundingOptimizerClient({ apiUrl: "https://opt.test/", fetchImpl });

    const lines = await client.getAllocations("scenario-1");
    expect(fetchImpl).toHaveBeenCalledWith(
      `https://opt.test${FUNDING_OPTIMIZER_ENDPOINTS.allocations}/scenario-1`,
      expect.any(Object)
    );
    expect(lines).toEqual([
      { program: "cash-ng", asset: "USDC", amount: 100_000, evidence: ["hash-a"] },
    ]);
  });

  it("normalizes disbursement risk checks and health", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const path = String(url);
      if (path.includes("/risk")) {
        return jsonResponse({
          program: "cash-ng",
          risk_score: 0.42,
          detail: "anchor delay high",
          signals: ["delay"],
        });
      }
      return jsonResponse({ status: "ok" });
    });
    const client = createFundingOptimizerClient({ apiUrl: "https://opt.test", fetchImpl });

    expect(await client.checkDisbursementRisk("cash-ng")).toEqual({
      program: "cash-ng",
      score: 0.42,
      detail: "anchor delay high",
      signals: ["delay"],
    });
    expect(await client.getHealth()).toEqual({ status: "ok" });
  });

  it("maps transport and HTTP failures onto the SDK taxonomy", async () => {
    const network = createFundingOptimizerClient({
      apiUrl: "https://opt.test",
      fetchImpl: async () => { throw new Error("offline"); },
    });
    await expect(network.getHealth()).rejects.toBeInstanceOf(NetworkError);

    const failing = createFundingOptimizerClient({
      apiUrl: "https://opt.test",
      fetchImpl: async () => jsonResponse({ detail: "not found" }, 404),
    });
    await expect(failing.getHealth()).rejects.toBeInstanceOf(FraudDetectorError);
  });

  it("validates normalization and client inputs", () => {
    expect(() => normalizeAllocationLine({ program: "p", asset: "USDC", amount: 1 })).not.toThrow();
    expect(() => normalizeAllocationLine({ program: "", asset: "USDC", amount: 1 })).toThrow();
    expect(() =>
      normalizeRiskCheck({ program: "p", risk_score: 1.5 })
    ).toThrow();
    expect(() => createFundingOptimizerClient({ apiUrl: "" })).toThrow();
    expect(() => createFundingOptimizerClient({ apiUrl: "https://x", timeoutMs: 0 })).toThrow();
  });
});
