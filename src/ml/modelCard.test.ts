/** Unit tests for model-card generation (issue #54). */

import { describe, expect, it } from "vitest";
import {
  MODEL_CARD_SECTIONS,
  RESPONSIBLE_USE_REFERENCE,
  generateModelCard,
  renderModelCard,
} from "./modelCard.js";
import { serialize, type SerializableModel } from "./serialization.js";
import { DEFAULT_FEATURE_SCHEMA } from "./featureVector.js";

const model: SerializableModel = {
  id: "baseline-ml",
  version: "v1.0.0",
  weights: [0.5, 0.25],
  bias: 0.1,
  schema: {
    version: 1,
    fields: DEFAULT_FEATURE_SCHEMA.fields.slice(0, 2),
  },
};

const baseInput = {
  name: "Baseline ML",
  intendedUse: "Flag accounts for manual review",
  trainingData: "Labeled testnet activity",
  limitations: "Not evaluated on mainnet",
};

describe("model cards (issue #54)", () => {
  it("generates all required sections with responsible-use guidance", () => {
    const card = generateModelCard(baseInput);
    expect(Object.keys(card.sections)).toEqual([...MODEL_CARD_SECTIONS]);
    expect(card.sections["intended-use"]).toBe(baseInput.intendedUse);
    expect(card.responsibleUseReference).toBe(RESPONSIBLE_USE_REFERENCE);
    expect(card.sections["responsible-use"]).toContain(RESPONSIBLE_USE_REFERENCE);
    expect(card.sections.performance).toContain("not published");
  });

  it("populates version and performance fields from artifacts and metrics", () => {
    const training = {
      examples: 10,
      positives: 5,
      negatives: 5,
      accuracy: 0.8,
      loss: 0.1,
    };
    const evaluation = {
      examples: 4,
      positives: 2,
      negatives: 2,
      threshold: 0.5,
      precision: 0.9,
      recall: 0.8,
      f1: 0.85,
      auc: 0.95,
      accuracy: 0.85,
      confusionMatrix: {
        truePositive: 2,
        falsePositive: 0,
        trueNegative: 2,
        falseNegative: 0,
      },
      thresholdSweep: [],
    };

    const card = generateModelCard({
      ...baseInput,
      artifact: serialize(model),
      training,
      evaluation,
    });

    expect(card.modelId).toBe("baseline-ml");
    expect(card.modelVersion).toBe("v1.0.0");
    expect(card.featureSchemaVersion).toBe(1);
    expect(card.artifactFingerprint).toContain("txCount1h=number");
    expect(card.metrics.training).toEqual(training);
    expect(card.metrics.evaluation).toEqual(evaluation);
    expect(card.sections.performance).toContain("precision 0.9");
    expect(card.sections.performance).toContain("accuracy 0.8");
    expect(card.sections.performance).toContain("feature schema v1");
  });

  it("renders deterministic Markdown", () => {
    const card = generateModelCard(baseInput);
    const markdown = renderModelCard(card);
    expect(markdown).toBe(renderModelCard(card));
    expect(markdown).toContain("# Model card:");
    for (const section of MODEL_CARD_SECTIONS) {
      const heading = section
        .split("-")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
      expect(markdown).toContain(`## ${heading}`);
    }
  });

  it("rejects incomplete inputs", () => {
    expect(() => generateModelCard({ ...baseInput, name: " " })).toThrow();
    expect(() => generateModelCard({ ...baseInput, limitations: "" })).toThrow();
    expect(() => generateModelCard("bad" as never)).toThrow();
  });
});
