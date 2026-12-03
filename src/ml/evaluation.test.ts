/** Unit tests for published evaluation metrics (issue #53). */

import { describe, expect, it } from "vitest";
import {
  areaUnderCurve,
  evaluateModel,
  reportToJson,
  scoreExamples,
  sweepThresholds,
  type EvaluationExample,
  type EvaluationModel,
} from "./evaluation.js";

const examples: EvaluationExample[] = [
  { features: [0.9], label: 1 },
  { features: [0.8], label: 1 },
  { features: [0.6], label: 0 },
  { features: [0.1], label: 0 },
];

const model: EvaluationModel = {
  predict: (features) => features[0],
};

describe("published evaluation (issue #53)", () => {
  it("computes precision, recall, F1, AUC and accuracy on a known set", () => {
    const report = evaluateModel(examples, model, { threshold: 0.5 });

    expect(report.examples).toBe(4);
    expect(report.positives).toBe(2);
    expect(report.negatives).toBe(2);
    expect(report.precision).toBe(1);
    expect(report.recall).toBe(1);
    expect(report.f1).toBe(1);
    expect(report.accuracy).toBe(1);
    expect(report.auc).toBe(1);
    expect(report.confusionMatrix).toEqual({
      truePositive: 2,
      falsePositive: 0,
      trueNegative: 2,
      falseNegative: 0,
    });
  });

  it("reports a confusion matrix at a higher threshold", () => {
    const report = evaluateModel(examples, model, { threshold: 0.85 });
    expect(report.confusionMatrix).toEqual({
      truePositive: 1,
      falsePositive: 0,
      trueNegative: 2,
      falseNegative: 1,
    });
    expect(report.precision).toBe(1);
    expect(report.recall).toBe(0.5);
    expect(report.f1).toBeCloseTo(0.6667, 4);
  });

  it("handles ties and single-class sets", () => {
    expect(
      areaUnderCurve([
        { label: 1, score: 0.5 },
        { label: 0, score: 0.5 },
      ])
    ).toBe(0.5);
    expect(areaUnderCurve([{ label: 1, score: 0.9 }])).toBe(0);
    expect(areaUnderCurve([{ label: 0, score: 0.1 }])).toBe(0);
  });

  it("sweeps thresholds deterministically", () => {
    const swept = sweepThresholds(scoreExamples(examples, model));
    expect(swept).toHaveLength(11);
    expect(swept[0].threshold).toBe(0);
    expect(swept[10].threshold).toBe(1);
    expect(swept[0].recall).toBe(1);
    expect(swept[10].precision).toBe(0);
    expect(sweepThresholds(scoreExamples(examples, model))).toEqual(swept);
  });

  it("produces a machine-readable, stable report", () => {
    const report = evaluateModel(examples, model);
    const first = reportToJson(report);
    const second = reportToJson(evaluateModel(examples, model));
    expect(first).toBe(second);
    expect(JSON.parse(first)).toMatchObject({
      auc: 1,
      confusionMatrix: { truePositive: 2 },
      thresholdSweep: [],
    });
    expect(JSON.parse(first).thresholdSweep).toHaveLength(11);
  });

  it("supports custom sweep sizes and invalid options", () => {
    expect(sweepThresholds(scoreExamples(examples, model), 3)).toHaveLength(3);
    expect(() => evaluateModel(examples, model, { threshold: 1.5 })).toThrow();
    expect(() => evaluateModel(examples, model, { sweepPoints: 1 })).toThrow();
    expect(() => evaluateModel([], model)).toThrow();
    expect(() => evaluateModel(examples, { predict: () => Number.NaN })).toThrow(/finite/);
    expect(() =>
      evaluateModel([{ features: [0.5], label: 2 as 0 }], model)
    ).toThrow(/label/);
  });
});
