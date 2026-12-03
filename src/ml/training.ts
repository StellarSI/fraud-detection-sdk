/**
 * Model training pipeline (issue #51).
 *
 * Trains a small, deterministic baseline classifier from labeled feature
 * vectors. The algorithm is pluggable: a {@link TrainingAlgorithm} receives
 * the training data and returns weights, so a different learner can be
 * supplied without changing the data format or the trainer.
 *
 * The result is a {@link TrainedModel} that can be scored directly and
 * converted to a serialization-compatible artifact shape (#52). Training is
 * pure and deterministic: the same data and options produce the same model.
 */

import { ValidationError } from "../errors.js";
import {
  CURRENT_FEATURE_SCHEMA_VERSION,
  DEFAULT_FEATURE_SCHEMA,
  type FeatureVectorSchema,
} from "./featureVector.js";

/** One labeled training example. */
export interface TrainingExample {
  /** Ordered numeric features (schema order). */
  readonly features: readonly number[];
  /** Ground-truth label. */
  readonly label: 0 | 1;
  /** Optional stable id, used in reports and error messages. */
  readonly id?: string;
}

/** Validated training dataset. */
export interface TrainingDataset {
  /** Feature schema the vectors conform to. */
  readonly schema: FeatureVectorSchema;
  /** Labeled examples. */
  readonly examples: readonly TrainingExample[];
}

/** Result of fitting an algorithm. */
export interface FittedWeights {
  /** One weight per feature, in schema order. */
  readonly weights: readonly number[];
  /** Optional bias/intercept. Default: 0. */
  readonly bias?: number;
}

/** Pluggable learning algorithm. */
export interface TrainingAlgorithm {
  /** Stable algorithm id recorded in the model. */
  readonly id: string;
  /** Fits weights to a validated dataset. */
  fit(dataset: TrainingDataset): FittedWeights;
}

/** Basic training metrics. */
export interface TrainingMetrics {
  /** Number of examples used. */
  readonly examples: number;
  /** Number of positive labels. */
  readonly positives: number;
  /** Number of negative labels. */
  readonly negatives: number;
  /** Share of correctly classified training examples in [0, 1]. */
  readonly accuracy: number;
  /** Mean squared error of raw scores in [0, 1]. */
  readonly loss: number;
}

/** A trained model ready for inference or serialization. */
export interface TrainedModel {
  /** Stable model id. */
  readonly id: string;
  /** Semantic version including the algorithm id. */
  readonly version: string;
  /** Algorithm used. */
  readonly algorithm: string;
  /** Feature schema version. */
  readonly schemaVersion: number;
  /** Learned weights. */
  readonly weights: readonly number[];
  /** Bias term. */
  readonly bias: number;
  /** Training metrics. */
  readonly metrics: TrainingMetrics;
  /** Scores a feature vector. */
  predict(features: readonly number[]): number;
  /** Returns a serialization-compatible artifact payload (#52). */
  toArtifact(): {
    id: string;
    version: string;
    weights: readonly number[];
    bias: number;
    schema: FeatureVectorSchema;
    description: string;
  };
}

/** Options for {@link trainModel}. */
export interface TrainingOptions {
  /** Model id. Default: `fraud-ml`. */
  readonly id?: string;
  /** Model version. Default: `v1.0.0`. */
  readonly version?: string;
  /** Feature schema. Default: {@link DEFAULT_FEATURE_SCHEMA}. */
  readonly schema?: FeatureVectorSchema;
  /** Learning algorithm. Default: logistic regression. */
  readonly algorithm?: TrainingAlgorithm;
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

/** Validates raw records into a training dataset. */
export function buildTrainingDataset(
  records: readonly TrainingExample[],
  schema: FeatureVectorSchema = DEFAULT_FEATURE_SCHEMA
): TrainingDataset {
  if (!Array.isArray(records) || records.length === 0) {
    throw new ValidationError("training data must be a non-empty array");
  }
  if (!schema || !Array.isArray(schema.fields) || schema.fields.length === 0) {
    throw new ValidationError("training schema must have at least one field");
  }
  const examples = records.map((record, index) => {
    if (!record || !Array.isArray(record.features)) {
      throw new ValidationError(`training example ${index} must have a features array`);
    }
    if (record.features.length !== schema.fields.length) {
      throw new ValidationError(
        `training example ${index} has ${record.features.length} features, ` +
          `expected ${schema.fields.length}`
      );
    }
    const features = record.features.map((value: unknown, position: number) => {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new ValidationError(
          `training example ${index} feature ${position} must be finite`
        );
      }
      return value;
    });
    if (record.label !== 0 && record.label !== 1) {
      throw new ValidationError(`training example ${index} label must be 0 or 1`);
    }
    return {
      features,
      label: record.label,
      ...(record.id !== undefined ? { id: nonEmptyString(record.id, `example ${index} id`) } : {}),
    };
  });
  return { schema, examples };
}

/** Deterministic online logistic regression with a fixed learning rate. */
export const logisticRegression: TrainingAlgorithm = {
  id: "logistic-regression",
  fit(dataset: TrainingDataset): FittedWeights {
    const width = dataset.schema.fields.length;
    const weights = new Array<number>(width).fill(0);
    let bias = 0;
    const epochs = 100;
    const learningRate = 0.1;

    for (let epoch = 0; epoch < epochs; epoch += 1) {
      for (const example of dataset.examples) {
        let score = bias;
        for (let index = 0; index < width; index += 1) {
          score += weights[index] * example.features[index];
        }
        // Stable sigmoid.
        const probability = score >= 0 ? 1 / (1 + Math.exp(-score)) : Math.exp(score) / (1 + Math.exp(score));
        const error = example.label - probability;
        bias += learningRate * error;
        for (let index = 0; index < width; index += 1) {
          weights[index] += learningRate * error * example.features[index];
        }
      }
    }
    return { weights, bias };
  },
};

function sigmoid(value: number): number {
  return value >= 0 ? 1 / (1 + Math.exp(-value)) : Math.exp(value) / (1 + Math.exp(value));
}

/**
 * Trains a model from labeled feature vectors and reports basic metrics.
 */
export function trainModel(
  records: readonly TrainingExample[],
  options: TrainingOptions = {}
): TrainedModel {
  const id = nonEmptyString(options.id ?? "fraud-ml", "id");
  const version = nonEmptyString(options.version ?? "v1.0.0", "version");
  const schema = options.schema ?? DEFAULT_FEATURE_SCHEMA;
  const algorithm = options.algorithm ?? logisticRegression;
  if (!algorithm || typeof algorithm.fit !== "function") {
    throw new ValidationError("training algorithm must implement fit(dataset)");
  }
  const dataset = buildTrainingDataset(records, schema);
  const fitted = algorithm.fit(dataset);
  if (!Array.isArray(fitted.weights) || fitted.weights.length !== schema.fields.length) {
    throw new ValidationError("training algorithm returned the wrong number of weights");
  }
  const weights = fitted.weights.map((weight, index) => {
    if (typeof weight !== "number" || !Number.isFinite(weight)) {
      throw new ValidationError(`training algorithm returned a non-finite weight at ${index}`);
    }
    return weight;
  });
  const bias = fitted.bias === undefined ? 0 : fitted.bias;
  if (!Number.isFinite(bias)) {
    throw new ValidationError("training algorithm returned a non-finite bias");
  }

  const predict = (features: readonly number[]): number => {
    if (features.length !== weights.length) {
      throw new ValidationError(`expected ${weights.length} features, got ${features.length}`);
    }
    let score = bias;
    for (let index = 0; index < weights.length; index += 1) {
      score += weights[index] * features[index];
    }
    return sigmoid(score);
  };

  let correct = 0;
  let loss = 0;
  for (const example of dataset.examples) {
    const probability = predict(example.features);
    if ((probability >= 0.5 ? 1 : 0) === example.label) correct += 1;
    loss += (probability - example.label) ** 2;
  }
  const positives = dataset.examples.filter((example) => example.label === 1).length;
  const metrics: TrainingMetrics = {
    examples: dataset.examples.length,
    positives,
    negatives: dataset.examples.length - positives,
    accuracy: Math.round((correct / dataset.examples.length) * 10_000) / 10_000,
    loss: Math.round((loss / dataset.examples.length) * 10_000) / 10_000,
  };

  return {
    id,
    version,
    algorithm: algorithm.id,
    schemaVersion: schema.version ?? CURRENT_FEATURE_SCHEMA_VERSION,
    weights,
    bias,
    metrics,
    predict,
    toArtifact: () => ({
      id,
      version,
      weights,
      bias,
      schema,
      description: `Trained with ${algorithm.id} on ${dataset.examples.length} examples`,
    }),
  };
}

export default trainModel;
