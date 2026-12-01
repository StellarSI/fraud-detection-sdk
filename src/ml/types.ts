/**
 * ML model plugin interface (issue #49).
 *
 * The README promises tiers that are "usable together" and swappable. This
 * module gives the ML tier its own small contract while composing with the
 * unified {@link ModelPlugin} (#43), so a trained model participates in signal
 * aggregation (#8) exactly like a rule or statistical detector.
 *
 * Models are versioned: metadata carries a stable version and the adapter
 * records it in emitted signal details, keeping predictions reproducible.
 */

import { ValidationError } from "../errors.js";
import type { FeatureMap } from "../features/types.js";
import type { ModelPlugin } from "../models/types.js";
import type { Signal } from "../types.js";

/** Machine-readable model kind, for registries and observability. */
export type MLModelKind = "classifier" | "regressor" | "score";

/** Descriptive, versioned metadata attached to every ML model. */
export interface MLModelMetadata {
  /** Stable model id. */
  readonly id: string;
  /** Semantic version string; part of the prediction's identity. */
  readonly version: string;
  /** What the model outputs. Default: `score`. */
  readonly kind?: MLModelKind;
  /** Feature schema version the model was trained against (#50). */
  readonly featureSchemaVersion?: number;
  /** Optional human-readable description. */
  readonly description?: string;
}

/** A pluggable ML model (issue #49). */
export interface MLModel {
  /** Versioned metadata describing this model. */
  readonly metadata: MLModelMetadata;
  /** Predicts a non-negative, finite risk score from a feature map. */
  predict(features: FeatureMap): Promise<number>;
}

/** Options for {@link createMLModelPlugin}. */
export interface MLModelPluginOptions {
  /** Model to adapt. */
  readonly model: MLModel;
  /** Minimum prediction that emits a signal. Default: 0. */
  readonly threshold?: number;
  /** Weight multiplier applied to emitted signals. Default: 1. */
  readonly weight?: number;
  /** Whether the plugin is enabled initially. Default: true. */
  readonly enabled?: boolean;
}

/** Options for {@link MLModelPlugin.configure}. */
export interface MLModelPluginConfig {
  readonly enabled?: boolean;
  readonly weight?: number;
  readonly threshold?: number;
  /** Overrides the model version recorded in signals. */
  readonly version?: string;
}

/** A {@link ModelPlugin} that also exposes the ML model it adapts. */
export interface MLModelPlugin extends ModelPlugin {
  readonly model: MLModel;
  configure(options: MLModelPluginConfig): void;
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

function unitInterval(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ValidationError(`${label} must be a finite number in [0, 1]`);
  }
  return value;
}

function positiveInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new ValidationError(`${label} must be a positive integer`);
  }
  return value;
}

/** Validates and normalizes model metadata. */
export function validateMLModelMetadata(value: unknown): MLModelMetadata {
  if (!value || typeof value !== "object") {
    throw new ValidationError("ML model metadata must be an object");
  }
  const raw = value as Partial<MLModelMetadata>;
  const id = nonEmptyString(raw.id, "metadata.id");
  const version = nonEmptyString(raw.version, "metadata.version");
  const kind = raw.kind ?? "score";
  if (kind !== "classifier" && kind !== "regressor" && kind !== "score") {
    throw new ValidationError("metadata.kind must be classifier, regressor or score");
  }
  return {
    id,
    version,
    kind,
    ...(raw.featureSchemaVersion !== undefined
      ? {
          featureSchemaVersion: positiveInteger(
            raw.featureSchemaVersion,
            "metadata.featureSchemaVersion"
          ),
        }
      : {}),
    ...(raw.description !== undefined ? { description: String(raw.description) } : {}),
  };
}

/** Type guard used by registries and conformance tests. */
export function isMLModel(value: unknown): value is MLModel {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<MLModel>;
  return (
    typeof candidate.predict === "function" &&
    Boolean(candidate.metadata) &&
    typeof (candidate.metadata as MLModelMetadata | undefined)?.id === "string"
  );
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, Math.round(value * 10_000) / 10_000));
}

/**
 * Adapts an {@link MLModel} to the unified {@link ModelPlugin} contract (#43).
 *
 * A prediction becomes exactly one weighted signal whose detail records the
 * model id and version, so the score remains explainable and reproducible.
 */
export function createMLModelPlugin(options: MLModelPluginOptions): MLModelPlugin {
  if (!options || !isMLModel(options.model)) {
    throw new ValidationError("ML model plugin requires a valid ML model");
  }
  const model = options.model;
  const state = {
    enabled: options.enabled ?? true,
    weight: unitInterval(options.weight ?? 1, "weight"),
    threshold: unitInterval(options.threshold ?? 0, "threshold"),
    version: model.metadata.version,
  };

  return {
    id: model.metadata.id,
    model,
    async score(context): Promise<Signal[]> {
      if (!state.enabled) return [];
      const features = context.features ?? {};
      const prediction = await model.predict(features);
      if (typeof prediction !== "number" || !Number.isFinite(prediction) || prediction < 0) {
        throw new ValidationError(
          `ML model "${model.metadata.id}" must predict a non-negative finite number`
        );
      }
      if (prediction < state.threshold) return [];
      return [
        {
          id: `${model.metadata.id}-prediction`,
          weight: clamp01(prediction * state.weight),
          detail:
            `ML model ${model.metadata.id}@${state.version} predicted ${prediction}` +
            (model.metadata.kind ? ` (${model.metadata.kind})` : ""),
        },
      ];
    },
    configure(config: MLModelPluginConfig): void {
      if (config.enabled !== undefined) {
        if (typeof config.enabled !== "boolean") {
          throw new ValidationError("enabled must be a boolean");
        }
        state.enabled = config.enabled;
      }
      if (config.weight !== undefined) state.weight = unitInterval(config.weight, "weight");
      if (config.threshold !== undefined) {
        state.threshold = unitInterval(config.threshold, "threshold");
      }
      if (config.version !== undefined) state.version = nonEmptyString(config.version, "version");
    },
  };
}

export default createMLModelPlugin;
