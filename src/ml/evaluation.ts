/**
 * Published evaluation metrics (issue #53).
 *
 * Evaluates a trained model on a held-out, labeled set and produces a
 * machine-readable report with precision, recall, F1, AUC, a confusion matrix
 * and a threshold sweep showing the precision/recall tradeoff.
 *
 * The evaluator is model-agnostic: it accepts any structural scorer, so it
 * works with the training pipeline (#51), loaded artifacts (#52) or an
 * external model. Evaluation is pure and deterministic for a given input.
 */

import { ValidationError } from "../errors.js";

/** One labeled evaluation example. */
export interface EvaluationExample {
  /** Ordered numeric features. */
  readonly features: readonly number[];
  /** Ground-truth label. */
  readonly label: 0 | 1;
  /** Optional stable id. */
  readonly id?: string;
}

/** Structural model contract accepted by the evaluator. */
export interface EvaluationModel {
  /** Scores a feature vector as a probability-like number. */
  predict(features: readonly number[]): number;
}

/** Confusion matrix counts at the chosen threshold. */
export interface ConfusionMatrix {
  readonly truePositive: number;
  readonly falsePositive: number;
  readonly trueNegative: number;
  readonly falseNegative: number;
}

/** Precision/recall point from a threshold sweep. */
export interface ThresholdPoint {
  readonly threshold: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** Machine-readable evaluation report. */
export interface EvaluationReport {
  /** Number of evaluated examples. */
  readonly examples: number;
  /** Number of positive labels. */
  readonly positives: number;
  /** Number of negative labels. */
  readonly negatives: number;
  /** Decision threshold used for the headline metrics. */
  readonly threshold: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly auc: number;
  readonly accuracy: number;
  readonly confusionMatrix: ConfusionMatrix;
  readonly thresholdSweep: readonly ThresholdPoint[];
}

/** Options for {@link evaluateModel}. */
export interface EvaluationOptions {
  /** Decision threshold. Default: 0.5. */
  readonly threshold?: number;
  /** Number of evenly spaced sweep points. Default: 11. */
  readonly sweepPoints?: number;
}

/** A scored, labeled example used internally. */
interface ScoredExample {
  readonly label: 0 | 1;
  readonly score: number;
}

function unitInterval(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ValidationError(`${label} must be a finite number in [0, 1]`);
  }
  return value;
}

function ratio(numerator: number, denominator: number): number {
  if (denominator === 0) return 0;
  return Math.round((numerator / denominator) * 10_000) / 10_000;
}

/** Validates held-out examples and scores them with the model. */
export function scoreExamples(
  examples: readonly EvaluationExample[],
  model: EvaluationModel
): readonly ScoredExample[] {
  if (!Array.isArray(examples) || examples.length === 0) {
    throw new ValidationError("evaluation requires a non-empty held-out set");
  }
  if (!model || typeof model.predict !== "function") {
    throw new ValidationError("evaluation requires a model with predict(features)");
  }
  return examples.map((example, index) => {
    if (!example || !Array.isArray(example.features)) {
      throw new ValidationError(`evaluation example ${index} must have a features array`);
    }
    if (example.label !== 0 && example.label !== 1) {
      throw new ValidationError(`evaluation example ${index} label must be 0 or 1`);
    }
    const score = model.predict(example.features);
    if (typeof score !== "number" || !Number.isFinite(score)) {
      throw new ValidationError(`evaluation example ${index} score must be finite`);
    }
    return { label: example.label, score };
  });
}

function metricsAt(scored: readonly ScoredExample[], threshold: number): {
  precision: number;
  recall: number;
  f1: number;
  confusion: ConfusionMatrix;
  accuracy: number;
} {
  let truePositive = 0;
  let falsePositive = 0;
  let trueNegative = 0;
  let falseNegative = 0;

  for (const example of scored) {
    const predicted = example.score >= threshold ? 1 : 0;
    if (predicted === 1 && example.label === 1) truePositive += 1;
    else if (predicted === 1 && example.label === 0) falsePositive += 1;
    else if (predicted === 0 && example.label === 0) trueNegative += 1;
    else falseNegative += 1;
  }

  const precision = ratio(truePositive, truePositive + falsePositive);
  const recall = ratio(truePositive, truePositive + falseNegative);
  const f1 = ratio(2 * precision * recall, precision + recall);
  return {
    precision,
    recall,
    f1,
    confusion: { truePositive, falsePositive, trueNegative, falseNegative },
    accuracy: ratio(truePositive + trueNegative, scored.length),
  };
}

/**
 * Mann-Whitney AUC: probability a random positive scores above a random
 * negative, with ties counted as 0.5. Returns 0 when either class is absent.
 */
export function areaUnderCurve(scored: readonly ScoredExample[]): number {
  const positives = scored.filter((example) => example.label === 1);
  const negatives = scored.filter((example) => example.label === 0);
  if (positives.length === 0 || negatives.length === 0) return 0;

  let wins = 0;
  for (const positive of positives) {
    for (const negative of negatives) {
      if (positive.score > negative.score) wins += 1;
      else if (positive.score === negative.score) wins += 0.5;
    }
  }
  return ratio(wins, positives.length * negatives.length);
}

/** Sweeps thresholds from 0 to 1 inclusive and records precision/recall/F1. */
export function sweepThresholds(
  scored: readonly ScoredExample[],
  points: number = 11
): readonly ThresholdPoint[] {
  if (!Number.isInteger(points) || points < 2) {
    throw new ValidationError("sweepPoints must be an integer of at least 2");
  }
  const result: ThresholdPoint[] = [];
  for (let index = 0; index < points; index += 1) {
    const threshold = Math.round((index / (points - 1)) * 10_000) / 10_000;
    const metrics = metricsAt(scored, threshold);
    result.push({
      threshold,
      precision: metrics.precision,
      recall: metrics.recall,
      f1: metrics.f1,
    });
  }
  return result;
}

/** Evaluates a model and returns a machine-readable report. */
export function evaluateModel(
  examples: readonly EvaluationExample[],
  model: EvaluationModel,
  options: EvaluationOptions = {}
): EvaluationReport {
  const threshold = unitInterval(options.threshold ?? 0.5, "threshold");
  const sweepPoints = options.sweepPoints ?? 11;
  const scored = scoreExamples(examples, model);
  const headline = metricsAt(scored, threshold);

  return {
    examples: scored.length,
    positives: scored.filter((example) => example.label === 1).length,
    negatives: scored.filter((example) => example.label === 0).length,
    threshold,
    precision: headline.precision,
    recall: headline.recall,
    f1: headline.f1,
    auc: areaUnderCurve(scored),
    accuracy: headline.accuracy,
    confusionMatrix: headline.confusion,
    thresholdSweep: sweepThresholds(scored, sweepPoints),
  };
}

/** Serializes a report to a stable JSON string for publication. */
export function reportToJson(report: EvaluationReport): string {
  // Reports are constructed with a fixed key order, so plain stringify is
  // stable. An array replacer would drop nested confusion-matrix keys.
  return JSON.stringify(report);
}

export default evaluateModel;
