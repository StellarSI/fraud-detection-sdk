/**
 * funding-optimizer client adapter (issue #62).
 *
 * Mirrors the transaction-analytics adapter (#16): calls the documented
 * funding-optimizer HTTP surface, normalizes responses into SDK-friendly
 * value objects, and maps transport/HTTP failures onto the shared error
 * taxonomy (#9). The client is injectable via `fetchImpl` so unit tests run
 * against fixtures without a live service.
 *
 * funding-optimizer only recommends allocations; the client never signs or
 * submits payouts.
 */

import { NetworkError, ValidationError } from "../errors.js";
import { mapHttpResponseToError } from "./errorMapping.js";

/** Base paths exposed by the funding-optimizer service. */
export const FUNDING_OPTIMIZER_ENDPOINTS = {
  reports: "/v1/reports",
  scenarios: "/v1/scenarios",
  allocations: "/v1/allocations",
  health: "/v1/health",
} as const;

/** Options for {@link FundingOptimizerClient}. */
export interface FundingOptimizerClientOptions {
  /** Base funding-optimizer URL (no trailing slash required). */
  apiUrl: string;
  /** Injected fetch implementation for tests/custom transports. */
  readonly fetchImpl?: typeof fetch;
  /** Per-request timeout in milliseconds. Default: 10_000. */
  readonly timeoutMs?: number;
}

/** Normalized allocation line. */
export interface FundingAllocationLine {
  readonly program: string;
  readonly asset: string;
  readonly amount: number;
  readonly evidence: readonly string[];
}

/** Normalized disbursement risk check. */
export interface DisbursementRiskCheck {
  /** Program or cohort identifier. */
  readonly program: string;
  /** Risk score in [0, 1]. */
  readonly score: number;
  /** Human-readable explanation. */
  readonly detail: string;
  /** Supporting signals. */
  readonly signals: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

function finite(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ValidationError(`${label} must be a finite number`);
  }
  return value;
}

/** Normalizes a raw allocation line from the funding-optimizer response. */
export function normalizeAllocationLine(raw: unknown): FundingAllocationLine {
  if (!isRecord(raw)) throw new ValidationError("allocation line must be an object");
  const evidence = Array.isArray(raw.evidence) ? raw.evidence : [];
  return {
    program: text(raw.program ?? raw.program_id, "allocation.program"),
    asset: text(raw.asset ?? raw.asset_code, "allocation.asset"),
    amount: finite(raw.amount, "allocation.amount"),
    evidence: evidence.map((value, index) => text(value, `allocation.evidence[${index}]`)),
  };
}

/** Normalizes a raw disbursement risk response. */
export function normalizeRiskCheck(raw: unknown): DisbursementRiskCheck {
  if (!isRecord(raw)) throw new ValidationError("risk check must be an object");
  const score = finite(raw.score ?? raw.risk_score, "risk.score");
  if (score < 0 || score > 1) throw new ValidationError("risk.score must be in [0, 1]");
  const signals = Array.isArray(raw.signals) ? raw.signals : [];
  return {
    program: text(raw.program ?? raw.program_id, "risk.program"),
    score,
    detail: typeof raw.detail === "string" ? raw.detail : `Disbursement risk ${score}`,
    signals: signals.map((value, index) => text(value, `risk.signals[${index}]`)),
  };
}

/** Injectable client for the funding-optimizer service. */
export class FundingOptimizerClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: FundingOptimizerClientOptions) {
    if (!options || typeof options.apiUrl !== "string" || options.apiUrl.trim().length === 0) {
      throw new ValidationError("apiUrl must be a non-empty string");
    }
    this.baseUrl = options.apiUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new ValidationError("timeoutMs must be a positive finite number");
    }
  }

  private async request<T>(path: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        signal: controller.signal,
        headers: { accept: "application/json" },
      });
    } catch (error) {
      throw new NetworkError(
        "Could not reach funding-optimizer. Check its URL and network connectivity.",
        { cause: error }
      );
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      throw await mapHttpResponseToError(response, { serviceName: "funding-optimizer" });
    }
    return (await response.json()) as T;
  }

  /** Lists allocation lines for a report or scenario. */
  async getAllocations(reference: string): Promise<FundingAllocationLine[]> {
    const id = text(reference, "reference");
    const raw = await this.request<unknown>(
      `${FUNDING_OPTIMIZER_ENDPOINTS.allocations}/${encodeURIComponent(id)}`
    );
    if (!isRecord(raw) || !Array.isArray(raw.allocations)) {
      throw new ValidationError("funding-optimizer returned an invalid allocation response");
    }
    return raw.allocations.map(normalizeAllocationLine);
  }

  /** Runs a disbursement risk check for a program. */
  async checkDisbursementRisk(program: string): Promise<DisbursementRiskCheck> {
    const id = text(program, "program");
    const raw = await this.request<unknown>(
      `${FUNDING_OPTIMIZER_ENDPOINTS.scenarios}/risk?program=${encodeURIComponent(id)}`
    );
    return normalizeRiskCheck(raw);
  }

  /** Returns service health. */
  async getHealth(): Promise<{ status: string }> {
    const raw = await this.request<unknown>(FUNDING_OPTIMIZER_ENDPOINTS.health);
    if (!isRecord(raw) || typeof raw.status !== "string") {
      throw new ValidationError("funding-optimizer returned an invalid health response");
    }
    return { status: raw.status };
  }
}

/** Creates an injectable funding-optimizer client. */
export function createFundingOptimizerClient(
  options: FundingOptimizerClientOptions
): FundingOptimizerClient {
  return new FundingOptimizerClient(options);
}

export default createFundingOptimizerClient;
