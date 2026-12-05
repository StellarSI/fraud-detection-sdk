/** Unit tests for versioned model serialization (issue #52). */

import { describe, expect, it } from "vitest";
import {
  MODEL_ARTIFACT_MAGIC,
  MODEL_ARTIFACT_VERSION,
  SerializationError,
  decode,
  load,
  serialize,
  validateArtifact,
  type SerializableModel,
} from "./serialization.js";
import { DEFAULT_FEATURE_SCHEMA } from "./featureVector.js";

function sampleModel(): SerializableModel {
  return {
    id: "baseline",
    version: "v1.0.0",
    weights: [0.5, -0.25, 1],
    bias: 0.1,
    schema: DEFAULT_FEATURE_SCHEMA,
    description: "Test model",
  };
}

describe("model serialization (issue #52)", () => {
  it("serializes to a versioned artifact and loads a working model", () => {
    const bytes = serialize(sampleModel());
    const artifact = decode(bytes);

    expect(artifact.version).toBe(MODEL_ARTIFACT_VERSION);
    expect(artifact.magic).toBe(MODEL_ARTIFACT_MAGIC);
    expect(artifact.model.id).toBe("baseline");
    expect(artifact.schemaVersion).toBe(DEFAULT_FEATURE_SCHEMA.version);

    const model = load(bytes);
    expect(model.id).toBe("baseline");
    expect(model.predict([2, 4, 0.5])).toBeCloseTo(0.1 + 1 - 1 + 0.5, 10);
    expect(model.artifact).toEqual(artifact);
  });

  it("produces byte-identical output for the same model", () => {
    expect(serialize(sampleModel())).toEqual(serialize(sampleModel()));
  });

  it("validates artifacts without loading", () => {
    const bytes = serialize(sampleModel());
    expect(validateArtifact(bytes).model.version).toBe("v1.0.0");
  });

  it("round-trips through a UTF-8 string", () => {
    const text = new TextDecoder().decode(serialize(sampleModel()));
    expect(load(text).predict([0, 0, 0])).toBeCloseTo(0.1, 10);
  });

  it("rejects corrupt artifacts", () => {
    const text = new TextDecoder().decode(serialize(sampleModel()));
    const corrupted = `${text.slice(0, 10)}X${text.slice(11)}`;
    expect(() => load(corrupted)).toThrow(SerializationError);
    expect(() => load("garbage")).toThrow(/envelope/);
    expect(() => load("OTHER:1234:{}")).toThrow(/magic/);
    expect(() => load("SFM1:1234:{bad json")).toThrow(/checksum|JSON/);
  });

  it("rejects unknown artifact versions", () => {
    const text = new TextDecoder().decode(serialize(sampleModel()));
    const parts = text.split(":");
    const payload = JSON.parse(parts.slice(2).join(":"));
    payload.version = 99;
    const body = JSON.stringify(payload);
    // FNV-1a checksum of the modified body.
    let hash = 0x811c9dc5;
    for (let i = 0; i < body.length; i += 1) {
      hash ^= body.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    const rewrapped = `SFM1:${hash.toString(16).padStart(8, "0")}:${body}`;
    expect(() => load(rewrapped)).toThrow(/version/);
  });

  it("rejects schema incompatibility and invalid models", () => {
    const model = sampleModel();
    const bytes = serialize(model);
    expect(() => load(bytes)).not.toThrow();

    expect(() =>
      serialize({ ...model, weights: [] })
    ).toThrow(/weights/);
    expect(() => serialize({ ...model, version: " " })).toThrow(/version/);
    expect(() => serialize({ ...model, weights: [Number.NaN] })).toThrow(/finite/);
    expect(() => load(serialize(model)).predict([1, 2])).toThrow(/features/);
  });
});
