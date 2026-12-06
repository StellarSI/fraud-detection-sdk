/** Unit tests for the model training pipeline (issue #51). */

import { describe, expect, it } from "vitest";
import {
  buildTrainingDataset,
  logisticRegression,
  trainModel,
  type TrainingAlgorithm,
  type TrainingExample,
} from "./training.js";
import { DEFAULT_FEATURE_SCHEMA } from "./featureVector.js";

const examples: TrainingExample[] = [
  { features: [0, 0, 0], label: 0 },
  { features: [0, 1, 0], label: 0 },
  { features: [1, 0, 1], label: 1 },
  { features: [1, 1, 1], label: 1 },
];

const schema = {
  version: 1,
  fields: DEFAULT_FEATURE_SCHEMA.fields.slice(0, 3),
};

describe("model training (issue #51)", () => {
  it("validates and builds a training dataset", () => {
    const dataset = buildTrainingDataset(examples, schema);
    expect(dataset.examples).toHaveLength(4);
    expect(dataset.schema).toBe(schema);
    expect(dataset.examples[0].features).toEqual([0, 0, 0]);
  });

  it("fits a deterministic model with metrics and predictions", () => {
    const first = trainModel(examples, { schema });
    const second = trainModel(examples, { schema });

    // The predict callbacks are distinct function instances; compare the
    // deterministic model state instead.
    expect({
      id: first.id,
      version: first.version,
      algorithm: first.algorithm,
      schemaVersion: first.schemaVersion,
      weights: first.weights,
      bias: first.bias,
      metrics: first.metrics,
    }).toEqual({
      id: second.id,
      version: second.version,
      algorithm: second.algorithm,
      schemaVersion: second.schemaVersion,
      weights: second.weights,
      bias: second.bias,
      metrics: second.metrics,
    });
    expect(first.weights).toHaveLength(3);
    expect(first.algorithm).toBe("logistic-regression");
    expect(first.metrics.examples).toBe(4);
    expect(first.metrics.positives).toBe(2);
    expect(first.metrics.negatives).toBe(2);
    expect(first.metrics.accuracy).toBeGreaterThanOrEqual(0.5);
    expect(first.metrics.accuracy).toBeLessThanOrEqual(1);
    expect(first.metrics.loss).toBeGreaterThanOrEqual(0);
    expect(first.predict([1, 0, 1])).toBeGreaterThan(first.predict([0, 0, 0]));
  });

  it("produces a serialization-compatible artifact payload", () => {
    const model = trainModel(examples, { schema, id: "demo", version: "v2" });
    const artifact = model.toArtifact();
    expect(artifact).toMatchObject({
      id: "demo",
      version: "v2",
      schema,
    });
    expect(artifact.weights).toEqual(model.weights);
    expect(artifact.bias).toBe(model.bias);
  });

  it("supports a pluggable algorithm", () => {
    const constant: TrainingAlgorithm = {
      id: "constant",
      fit: () => ({ weights: [1, 2, 3], bias: 0.5 }),
    };
    const model = trainModel(examples, { schema, algorithm: constant });
    expect(model.algorithm).toBe("constant");
    expect(model.weights).toEqual([1, 2, 3]);
    expect(model.bias).toBe(0.5);
  });

  it("rejects malformed data and algorithms", () => {
    expect(() => trainModel([], { schema })).toThrow();
    expect(() =>
      trainModel([{ features: [0, 0], label: 0 }], { schema })
    ).toThrow(/features/);
    expect(() =>
      trainModel([{ features: [0, 0, Number.NaN], label: 0 }], { schema })
    ).toThrow(/finite/);
    expect(() =>
      trainModel([{ features: [0, 0, 0], label: 2 as 0 }], { schema })
    ).toThrow(/label/);
    expect(() =>
      trainModel(examples, {
        schema,
        algorithm: { id: "bad", fit: () => ({ weights: [1] }) },
      })
    ).toThrow(/weights/);
    expect(() => trainModel(examples, { schema, id: " " })).toThrow();
  });

  it("rejects wrong-length vectors at prediction time", () => {
    const model = trainModel(examples, { schema });
    expect(() => model.predict([1, 2])).toThrow(/features/);
  });

  it("uses logistic regression by default", () => {
    expect(logisticRegression.id).toBe("logistic-regression");
    const model = trainModel(examples, { schema });
    expect(model.algorithm).toBe(logisticRegression.id);
  });
});
