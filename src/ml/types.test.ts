/** Unit tests for the ML model plugin interface (issue #49). */

import { describe, expect, it, vi } from "vitest";
import { isModelPlugin } from "../models/types.js";
import {
  createMLModelPlugin,
  isMLModel,
  validateMLModelMetadata,
  type MLModel,
} from "./types.js";

function stubModel(prediction = 0.7): MLModel {
  return {
    metadata: {
      id: "stub-ml",
      version: "v1.2.0",
      kind: "score",
      featureSchemaVersion: 1,
      description: "Deterministic test model",
    },
    predict: vi.fn(async () => prediction),
  };
}

describe("ML model plugin interface (issue #49)", () => {
  it("accepts a stub model and validates its metadata", () => {
    const model = stubModel();
    expect(isMLModel(model)).toBe(true);
    expect(validateMLModelMetadata(model.metadata)).toMatchObject({
      id: "stub-ml",
      version: "v1.2.0",
      kind: "score",
      featureSchemaVersion: 1,
    });
    expect(model.predict({})).resolves.toBe(0.7);
  });

  it("composes with the unified ModelPlugin contract", () => {
    const plugin = createMLModelPlugin({ model: stubModel(0.8) });
    expect(isModelPlugin(plugin)).toBe(true);
    expect(plugin.id).toBe("stub-ml");
    expect(plugin.model).toBeDefined();
  });

  it("emits one weighted, versioned signal", async () => {
    const plugin = createMLModelPlugin({ model: stubModel(0.8), weight: 0.5 });
    const signals = await plugin.score({ transactions: [], features: { txCount1h: 4 } });
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      id: "stub-ml-prediction",
      weight: 0.4,
    });
    expect(signals[0].detail).toContain("stub-ml@v1.2.0");
    expect(stubModel().predict).toHaveBeenCalledTimes(0);
  });

  it("skips predictions below the configured threshold", async () => {
    const plugin = createMLModelPlugin({ model: stubModel(0.2), threshold: 0.5 });
    expect(await plugin.score({ transactions: [] })).toEqual([]);
  });

  it("honours runtime configuration", async () => {
    const plugin = createMLModelPlugin({ model: stubModel(0.6) });
    plugin.configure({ version: "v2.0.0", weight: 0.5, threshold: 0.7 });
    expect(await plugin.score({ transactions: [] })).toEqual([]);
    plugin.configure({ threshold: 0.1 });
    const signals = await plugin.score({ transactions: [] });
    expect(signals[0].weight).toBe(0.3);
    expect(signals[0].detail).toContain("v2.0.0");
    plugin.configure({ enabled: false });
    expect(await plugin.score({ transactions: [] })).toEqual([]);
  });

  it("rejects malformed models, metadata and options", () => {
    expect(() => createMLModelPlugin({ model: {} as MLModel })).toThrow();
    expect(() =>
      validateMLModelMetadata({ id: "m", version: "" })
    ).toThrow();
    expect(() =>
      validateMLModelMetadata({ id: "m", version: "1", featureSchemaVersion: 0 })
    ).toThrow();
    expect(() =>
      createMLModelPlugin({ model: stubModel(), threshold: 1.5 })
    ).toThrow();
  });

  it("rejects invalid predictions at score time", async () => {
    const plugin = createMLModelPlugin({
      model: {
        metadata: { id: "bad", version: "1" },
        predict: async () => Number.NaN,
      },
    });
    await expect(plugin.score({ transactions: [] })).rejects.toThrow();
  });

  it("exposes a default factory", async () => {
    const { default: factory } = await import("./types.js");
    expect(factory).toBe(createMLModelPlugin);
  });
});
