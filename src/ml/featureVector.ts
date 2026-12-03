/**
 * Versioned feature vector schema and builder (issue #50).
 *
 * The feature registry (#24) produces a flat map; ML models (#49) consume an
 * ordered numeric vector. This module defines the bridge: a versioned schema
 * lists feature names and their value types in a fixed order, and
 * `buildVector` turns any FeatureMap into that exact order with deterministic
 * handling of missing or malformed values.
 *
 * Keeping the schema version explicit means a model can record which vector
 * layout it was trained against (#49), preventing silent input drift.
 */

import { ValidationError } from "../errors.js";
import type { FeatureMap, FeatureValue } from "../features/types.js";

/** How a schema entry converts a feature value into a number. */
export type FeatureValueType = "number" | "boolean" | "categorical";

/** Current feature schema version. Bump when the field list changes. */
export const CURRENT_FEATURE_SCHEMA_VERSION = 1;

/** One ordered field in a feature vector schema. */
export interface FeatureField {
  /** Feature-map key. */
  readonly name: string;
  /** Conversion applied to the value. */
  readonly type: FeatureValueType;
  /** Value used when the key is absent. Default: 0. */
  readonly fallback?: number;
  /** Category-to-number mapping, required for `categorical` fields. */
  readonly categories?: Readonly<Record<string, number>>;
}

/** A versioned, ordered feature vector schema. */
export interface FeatureVectorSchema {
  /** Schema version, carried alongside model versions (#49). */
  readonly version: number;
  /** Ordered fields; their order defines vector positions. */
  readonly fields: readonly FeatureField[];
}

/** Result of building a vector, including the schema used. */
export interface FeatureVector {
  /** Ordered numeric values. */
  readonly values: readonly number[];
  /** Schema version that produced them. */
  readonly schemaVersion: number;
  /** Names in vector order, useful for explanations and debugging. */
  readonly names: readonly string[];
}

/** Default schema over the core registered feature families (#19-#23, #44, #47). */
export const DEFAULT_FEATURE_SCHEMA: FeatureVectorSchema = {
  version: CURRENT_FEATURE_SCHEMA_VERSION,
  fields: [
    { name: "txCount1h", type: "number" },
    { name: "txCount24h", type: "number" },
    { name: "graphOutDegree", type: "number" },
    { name: "graphInDegree", type: "number" },
    { name: "graphTotalDegree", type: "number" },
    { name: "graphUniqueCounterparties", type: "number" },
    { name: "graphClusteringCoefficient", type: "number" },
    { name: "graphReachableAccounts", type: "number" },
    { name: "graphTruncated", type: "boolean" },
    { name: "assetTrustlineCount", type: "number" },
    { name: "memoTotalCount", type: "number" },
    { name: "lifecycleTransactionCount", type: "number" },
    { name: "clusterSize", type: "number" },
    { name: "clusterDensity", type: "number" },
    { name: "clusterIsTight", type: "boolean" },
    { name: "degreeIn", type: "number" },
    { name: "degreeOut", type: "number" },
    { name: "degreeTotal", type: "number" },
    { name: "degreeWindowIn", type: "number" },
    { name: "degreeWindowOut", type: "number" },
    { name: "degreeWindowTotal", type: "number" },
    { name: "degreeTruncated", type: "boolean" },
  ],
};

/** Options for {@link buildVector}. */
export interface BuildVectorOptions {
  /** Schema to apply. Default: {@link DEFAULT_FEATURE_SCHEMA}. */
  readonly schema?: FeatureVectorSchema;
  /** Throw on missing/invalid features instead of using fallbacks. Default: false. */
  readonly strict?: boolean;
}

function resolveSchema(schema: FeatureVectorSchema | undefined): FeatureVectorSchema {
  const resolved = schema ?? DEFAULT_FEATURE_SCHEMA;
  if (!resolved || !Array.isArray(resolved.fields) || resolved.fields.length === 0) {
    throw new ValidationError("feature vector schema must have at least one field");
  }
  if (!Number.isInteger(resolved.version) || resolved.version < 1) {
    throw new ValidationError("feature vector schema version must be a positive integer");
  }
  const seen = new Set<string>();
  for (const field of resolved.fields) {
    if (!field || typeof field.name !== "string" || field.name.trim().length === 0) {
      throw new ValidationError("every schema field needs a non-empty name");
    }
    if (seen.has(field.name)) {
      throw new ValidationError(`Duplicate feature vector field "${field.name}"`);
    }
    seen.add(field.name);
    if (field.type !== "number" && field.type !== "boolean" && field.type !== "categorical") {
      throw new ValidationError(`Unsupported feature value type "${field.type}"`);
    }
    if (field.fallback !== undefined && !Number.isFinite(field.fallback)) {
      throw new ValidationError(`fallback for "${field.name}" must be finite`);
    }
    if (field.type === "categorical" && !field.categories) {
      throw new ValidationError(`categorical field "${field.name}" needs a categories map`);
    }
  }
  return resolved;
}

function convert(value: FeatureValue | undefined, field: FeatureField): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (field.type === "boolean") {
    if (typeof value === "boolean") return value ? 1 : 0;
    return null;
  }
  if (field.type === "categorical") {
    if (typeof value === "string") {
      const mapped = field.categories?.[value];
      return mapped !== undefined && Number.isFinite(mapped) ? mapped : null;
    }
    return null;
  }
  return null;
}

/**
 * Builds a stable, ordered numeric vector from a FeatureMap.
 *
 * Missing features, non-finite numbers, wrong types and unknown categories
 * all resolve to the field's `fallback` (0 by default), so the same map and
 * schema always produce the same vector. In `strict` mode they throw instead,
 * which is useful for validating a new schema against complete feature maps.
 */
export function buildVector(
  features: FeatureMap,
  options: BuildVectorOptions = {}
): FeatureVector {
  if (!features || typeof features !== "object" || Array.isArray(features)) {
    throw new ValidationError("features must be a FeatureMap object");
  }
  const schema = resolveSchema(options.schema);
  const values: number[] = [];

  for (const field of schema.fields) {
    const fallback = field.fallback ?? 0;
    const converted = convert(features[field.name], field);
    if (converted === null) {
      if (options.strict) {
        throw new ValidationError(
          `Feature "${field.name}" is missing or invalid for schema v${schema.version}`
        );
      }
      values.push(fallback);
      continue;
    }
    values.push(converted);
  }

  return {
    values,
    schemaVersion: schema.version,
    names: schema.fields.map((field) => field.name),
  };
}

/** Schema identity helper for models that record their expected vector shape. */
export function schemaFingerprint(schema: FeatureVectorSchema = DEFAULT_FEATURE_SCHEMA): string {
  const resolved = resolveSchema(schema);
  return `${resolved.version}:${resolved.fields
    .map((field) => `${field.name}=${field.type}`)
    .join(",")}`;
}

export default buildVector;
