/**
 * Versioned model serialization (issue #52).
 *
 * A trained model must be storable and shareable for inference. This module
 * defines a small, versioned artifact format containing weights, the feature
 * schema version it expects and model metadata. `serialize` produces a stable
 * byte representation; `load` validates it and reconstructs a usable model.
 *
 * Compatibility is checked on load: an artifact with an unknown version, a
 * corrupt checksum, or a feature schema version different from the running
 * SDK is rejected with a clear `SerializationError`.
 */

import { ValidationError } from "../errors.js";
import {
  CURRENT_FEATURE_SCHEMA_VERSION,
  schemaFingerprint,
  type FeatureVectorSchema,
} from "./featureVector.js";

/** Current model artifact format version. */
export const MODEL_ARTIFACT_VERSION = 1;
/** Magic prefix identifying a model artifact. */
export const MODEL_ARTIFACT_MAGIC = "SFM1";

/** A model that can be serialized (weights + metadata only). */
export interface SerializableModel {
  /** Stable model id. */
  readonly id: string;
  /** Semantic model version. */
  readonly version: string;
  /** Ordered weights; position maps to the feature schema field order. */
  readonly weights: readonly number[];
  /** Optional bias/intercept term. Default: 0. */
  readonly bias?: number;
  /** Feature schema used at training time. */
  readonly schema?: FeatureVectorSchema;
  /** Optional human-readable description. */
  readonly description?: string;
}

/** Decoded artifact payload. */
export interface ModelArtifact {
  /** Artifact format version. */
  readonly version: number;
  /** Magic prefix. */
  readonly magic: string;
  /** Model identity and weights. */
  readonly model: SerializableModel;
  /** Feature schema fingerprint recorded at serialization time. */
  readonly schemaFingerprint: string;
  /** Feature schema version recorded at serialization time. */
  readonly schemaVersion: number;
}

/** Runtime model reconstructed by {@link load}. */
export interface LoadedModel extends SerializableModel {
  /** Predicts a score from a feature vector in schema order. */
  predict(values: readonly number[]): number;
  /** Artifact metadata used to produce this model. */
  readonly artifact: ModelArtifact;
}

/** Error raised for invalid or incompatible artifacts. */
export class SerializationError extends ValidationError {
  constructor(message: string) {
    super(`model serialization: ${message}`);
  }
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new SerializationError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SerializationError(`${label} must be a finite number`);
  }
  return value;
}

function checksum(payload: string): string {
  // FNV-1a: deterministic, dependency-free, adequate for corruption detection
  // (this is not a security boundary).
  let hash = 0x811c9dc5;
  for (let index = 0; index < payload.length; index += 1) {
    hash ^= payload.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function normalizeModel(model: SerializableModel): SerializableModel {
  if (!model || typeof model !== "object") {
    throw new SerializationError("model must be an object");
  }
  const id = nonEmptyString(model.id, "model.id");
  const version = nonEmptyString(model.version, "model.version");
  if (!Array.isArray(model.weights) || model.weights.length === 0) {
    throw new SerializationError("model.weights must be a non-empty array");
  }
  const weights = model.weights.map((weight, index) => finiteNumber(weight, `weights[${index}]`));
  const bias = model.bias === undefined ? 0 : finiteNumber(model.bias, "model.bias");
  return {
    id,
    version,
    weights,
    bias,
    ...(model.schema !== undefined ? { schema: model.schema } : {}),
    ...(model.description !== undefined ? { description: String(model.description) } : {}),
  };
}

/** Serializes a model to a deterministic UTF-8 artifact. */
export function serialize(model: SerializableModel): Uint8Array {
  const normalized = normalizeModel(model);
  const schema = normalized.schema;
  const artifact: ModelArtifact = {
    version: MODEL_ARTIFACT_VERSION,
    magic: MODEL_ARTIFACT_MAGIC,
    model: normalized,
    schemaFingerprint: schemaFingerprint(schema),
    schemaVersion: schema?.version ?? CURRENT_FEATURE_SCHEMA_VERSION,
  };
  const json = JSON.stringify(artifact);
  const envelope = `${MODEL_ARTIFACT_MAGIC}:${checksum(json)}:${json}`;
  return new TextEncoder().encode(envelope);
}

/** Decodes and validates an artifact, returning its typed payload. */
export function decode(bytes: Uint8Array | string): ModelArtifact {
  const text =
    typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes);
  const separator = text.indexOf(":");
  if (separator < 0) {
    throw new SerializationError("malformed artifact envelope");
  }
  const magic = text.slice(0, separator);
  if (magic !== MODEL_ARTIFACT_MAGIC) {
    throw new SerializationError(`unsupported artifact magic ${magic}`);
  }
  const second = text.indexOf(":", separator + 1);
  if (second < 0) {
    throw new SerializationError("malformed artifact envelope");
  }
  const digest = text.slice(separator + 1, second);
  const json = text.slice(second + 1);
  if (checksum(json) !== digest) {
    throw new SerializationError("checksum mismatch (artifact is corrupt)");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new SerializationError("artifact payload is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new SerializationError("artifact payload must be an object");
  }
  const artifact = parsed as Partial<ModelArtifact>;
  if (artifact.version !== MODEL_ARTIFACT_VERSION) {
    throw new SerializationError(
      `unsupported artifact version ${String(artifact.version)}; expected ${MODEL_ARTIFACT_VERSION}`
    );
  }
  if (artifact.magic !== MODEL_ARTIFACT_MAGIC) {
    throw new SerializationError("artifact magic mismatch");
  }
  if (!artifact.model) {
    throw new SerializationError("artifact is missing its model");
  }
  const model = normalizeModel(artifact.model);
  const schema = model.schema;
  const expectedFingerprint = schemaFingerprint(schema);
  if (artifact.schemaFingerprint !== expectedFingerprint) {
    throw new SerializationError(
      `feature schema mismatch: artifact expects ${String(artifact.schemaFingerprint)}, ` +
        `model declares ${expectedFingerprint}`
    );
  }
  const expectedVersion = schema?.version ?? CURRENT_FEATURE_SCHEMA_VERSION;
  if (artifact.schemaVersion !== expectedVersion) {
    throw new SerializationError(
      `feature schema version mismatch: ${String(artifact.schemaVersion)} != ${expectedVersion}`
    );
  }
  if (expectedVersion !== CURRENT_FEATURE_SCHEMA_VERSION) {
    throw new SerializationError(
      `incompatible feature schema version ${expectedVersion}; ` +
        `SDK supports ${CURRENT_FEATURE_SCHEMA_VERSION}`
    );
  }
  return {
    version: MODEL_ARTIFACT_VERSION,
    magic: MODEL_ARTIFACT_MAGIC,
    model,
    schemaFingerprint: expectedFingerprint,
    schemaVersion: expectedVersion,
  };
}

/**
 * Loads a model from a serialized artifact, validating compatibility and
 * reconstructing a deterministic scorer.
 */
export function load(bytes: Uint8Array | string): LoadedModel {
  const artifact = decode(bytes);
  const model = artifact.model;
  const bias = model.bias ?? 0;
  return {
    ...model,
    artifact,
    predict(values: readonly number[]): number {
      if (values.length !== model.weights.length) {
        throw new SerializationError(
          `expected ${model.weights.length} features, got ${values.length}`
        );
      }
      let score = bias;
      for (let index = 0; index < model.weights.length; index += 1) {
        score += model.weights[index] * values[index];
      }
      return score;
    },
  };
}

/** Validates an artifact without reconstructing a model. */
export function validateArtifact(bytes: Uint8Array | string): ModelArtifact {
  return decode(bytes);
}

export default serialize;
