/** Unit tests for the versioned feature vector builder (issue #50). */

import { describe, expect, it } from "vitest";
import {
  CURRENT_FEATURE_SCHEMA_VERSION,
  DEFAULT_FEATURE_SCHEMA,
  buildVector,
  schemaFingerprint,
  type FeatureVectorSchema,
} from "./featureVector.js";

describe("feature vector builder (issue #50)", () => {
  it("uses a schema-defined ordered vector", () => {
    const schema: FeatureVectorSchema = {
      version: 3,
      fields: [
        { name: "a", type: "number" },
        { name: "flag", type: "boolean" },
        { name: "asset", type: "categorical", categories: { USDC: 1, XLM: 2 } },
      ],
    };
    const vector = buildVector(
      { a: 4, flag: true, asset: "USDC", ignored: 99 },
      { schema }
    );

    expect(vector.values).toEqual([4, 1, 1]);
    expect(vector.names).toEqual(["a", "flag", "asset"]);
    expect(vector.schemaVersion).toBe(3);
  });

  it("is stable across feature insertion orders", () => {
    const first = buildVector({ txCount1h: 2, graphInDegree: 3, memoTotalCount: 1 });
    const second = buildVector({ memoTotalCount: 1, graphInDegree: 3, txCount1h: 2 });
    expect(first).toEqual(second);
    expect(first.schemaVersion).toBe(CURRENT_FEATURE_SCHEMA_VERSION);
    expect(first.values).toHaveLength(DEFAULT_FEATURE_SCHEMA.fields.length);
  });

  it("handles sparse maps deterministically with fallbacks", () => {
    const sparse = buildVector({ txCount1h: 5 });
    expect(sparse.values[0]).toBe(5);
    expect(sparse.values.slice(1)).toEqual(
      DEFAULT_FEATURE_SCHEMA.fields.slice(1).map((field) => field.fallback ?? 0)
    );

    const custom: FeatureVectorSchema = {
      version: 1,
      fields: [{ name: "missing", type: "number", fallback: -1 }],
    };
    expect(buildVector({}, { schema: custom }).values).toEqual([-1]);
  });

  it("replaces invalid values with fallbacks in non-strict mode", () => {
    const results = buildVector({
      txCount1h: Number.NaN,
      graphTruncated: "true" as never,
      clusterSize: null,
    });
    expect(results.values[0]).toBe(0);
    expect(results.values[8]).toBe(0);
    expect(results.values[12]).toBe(0);
  });

  it("throws on missing or invalid features in strict mode", () => {
    expect(() => buildVector({}, { strict: true })).toThrow(/txCount1h/);
    const schema: FeatureVectorSchema = {
      version: 1,
      fields: [{ name: "kind", type: "categorical", categories: { a: 1 } }],
    };
    expect(() => buildVector({ kind: "unknown" }, { schema, strict: true })).toThrow(
      /kind/
    );
  });

  it("validates schemas", () => {
    expect(() => buildVector({}, { schema: { version: 0, fields: [] } })).toThrow();
    expect(() =>
      buildVector({}, { schema: { version: 1, fields: [{ name: "", type: "number" }] } })
    ).toThrow();
    expect(() =>
      buildVector(
        {},
        {
          schema: {
            version: 1,
            fields: [
              { name: "x", type: "number" },
              { name: "x", type: "number" },
            ],
          },
        }
      )
    ).toThrow(/Duplicate/);
    expect(() =>
      buildVector({}, { schema: { version: 1, fields: [{ name: "x", type: "categorical" }] } })
    ).toThrow(/categories/);
    expect(() => buildVector("not-a-map" as never)).toThrow();
  });

  it("exposes a stable schema fingerprint", () => {
    expect(schemaFingerprint()).toBe(schemaFingerprint(DEFAULT_FEATURE_SCHEMA));
    expect(schemaFingerprint()).toContain("1:txCount1h=number");
    expect(schemaFingerprint({ version: 2, fields: [{ name: "x", type: "number" }] })).toBe(
      "2:x=number"
    );
  });
});
