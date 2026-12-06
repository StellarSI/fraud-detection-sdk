/**
 * Model card generation (issue #54).
 *
 * A model card is the transparency artifact that accompanies a published
 * model. It records intended use, training data, performance and limitations,
 * and automatically fills version/artifact fields from serialization (#52)
 * and evaluation (#53) outputs.
 *
 * Cards reference the README's responsible-use guidance and are required for
 * any published model. Generation is pure and deterministic.
 */

import { ValidationError } from "../errors.js";
import type { SerializableModel } from "./serialization.js";
import {
  MODEL_ARTIFACT_VERSION,
  decode,
  type ModelArtifact,
} from "./serialization.js";
import type { EvaluationReport } from "./evaluation.js";
import type { TrainingMetrics } from "./training.js";

/** Responsible-use reference attached to every generated card (README.md:102-105). */
export const RESPONSIBLE_USE_REFERENCE = "README.md:102-105";

/** Required sections of a model card. */
export const MODEL_CARD_SECTIONS = [
  "intended-use",
  "training-data",
  "performance",
  "limitations",
  "responsible-use",
] as const;

/** Rendered model card. */
export interface ModelCard {
  /** Stable card schema version. */
  readonly version: number;
  /** Model id and version. */
  readonly modelId: string;
  readonly modelVersion: string;
  /** Artifact schema/feature-schema versions. */
  readonly artifactVersion: number;
  readonly featureSchemaVersion: number;
  /** Human-readable summary sections. */
  readonly sections: Readonly<Record<(typeof MODEL_CARD_SECTIONS)[number], string>>;
  /** Machine-readable performance snapshot. */
  readonly metrics: {
    readonly training?: TrainingMetrics;
    readonly evaluation?: EvaluationReport;
  };
  /** Artifact fingerprint inputs. */
  readonly artifactFingerprint: string | null;
  /** Responsible-use guidance reference. */
  readonly responsibleUseReference: string;
}

/** Inputs for {@link generateModelCard}. */
export interface ModelCardInput {
  /** Human-readable model name. */
  readonly name: string;
  /** Intended use statement. */
  readonly intendedUse: string;
  /** Training data description. */
  readonly trainingData: string;
  /** Known limitations. */
  readonly limitations: string;
  /** Optional serialized model artifact bytes/text (#52). */
  readonly artifact?: Uint8Array | string;
  /** Or a decoded artifact. */
  readonly decodedArtifact?: ModelArtifact;
  /** Optional training metrics (#51). */
  readonly training?: TrainingMetrics;
  /** Optional held-out evaluation report (#53). */
  readonly evaluation?: EvaluationReport;
}

function nonEmpty(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

/**
 * Generates a model card from a model artifact and optional metrics.
 *
 * Performance fields are populated automatically when an evaluation report
 * or artifact is supplied. Missing metrics are rendered explicitly as
 * "not published" rather than silently omitted.
 */
export function generateModelCard(input: ModelCardInput): ModelCard {
  if (!input || typeof input !== "object") {
    throw new ValidationError("model card input must be an object");
  }
  const name = nonEmpty(input.name, "name");
  const intendedUse = nonEmpty(input.intendedUse, "intendedUse");
  const trainingData = nonEmpty(input.trainingData, "trainingData");
  const limitations = nonEmpty(input.limitations, "limitations");

  const artifact =
    input.decodedArtifact ??
    (input.artifact !== undefined ? decode(input.artifact) : undefined);
  const model: SerializableModel | undefined = artifact?.model;

  const performance: string[] = [];
  if (input.training !== undefined) {
    performance.push(
      `Training: ${input.training.examples} examples, accuracy ${input.training.accuracy}, loss ${input.training.loss}.`
    );
  }
  if (input.evaluation !== undefined) {
    performance.push(
      `Held-out: precision ${input.evaluation.precision}, recall ${input.evaluation.recall}, ` +
        `F1 ${input.evaluation.f1}, AUC ${input.evaluation.auc} over ${input.evaluation.examples} examples.`
    );
  }
  if (artifact !== undefined) {
    performance.push(
      `Artifact schema v${MODEL_ARTIFACT_VERSION}, feature schema v${artifact.schemaVersion}.`
    );
  }
  if (performance.length === 0) {
    performance.push("Performance: not published.");
  }

  return {
    version: 1,
    modelId: model?.id ?? name,
    modelVersion: model?.version ?? "unversioned",
    artifactVersion: artifact?.version ?? MODEL_ARTIFACT_VERSION,
    featureSchemaVersion: artifact?.schemaVersion ?? 0,
    sections: {
      "intended-use": intendedUse,
      "training-data": trainingData,
      performance: performance.join("\n"),
      limitations,
      "responsible-use":
        `Scores are signals, not verdicts. Keep a human in the loop and follow ` +
        `${RESPONSIBLE_USE_REFERENCE} before acting on an alert.`,
    },
    metrics: {
      ...(input.training !== undefined ? { training: input.training } : {}),
      ...(input.evaluation !== undefined ? { evaluation: input.evaluation } : {}),
    },
    artifactFingerprint: artifact?.schemaFingerprint ?? null,
    responsibleUseReference: RESPONSIBLE_USE_REFERENCE,
  };
}

/** Renders a card as Markdown for publication under `docs/`. */
export function renderModelCard(card: ModelCard): string {
  const sections = MODEL_CARD_SECTIONS.map((section) => {
    const heading = section
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
    return `## ${heading}\n\n${card.sections[section]}`;
  }).join("\n\n");
  return (
    `# Model card: ${card.modelId}@${card.modelVersion}\n\n` +
    `Artifact schema: v${card.artifactVersion}. ` +
    `Feature schema: v${card.featureSchemaVersion}.\n\n` +
    `${sections}\n`
  );
}

export default generateModelCard;
