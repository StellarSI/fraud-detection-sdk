/** Unit tests for the graph-feature plugin interface (issue #48). */

import { describe, expect, it } from "vitest";
import { Graph } from "./graph.js";
import {
  GraphFeatureRegistry,
  createClusteringGraphFeature,
  createDefaultGraphFeatures,
  createDegreeGraphFeature,
  createFundFlowGraphFeature,
  createGraphFeatureRegistry,
} from "./plugins.js";
import type { GraphFeature } from "./types.js";

function sampleGraph(): Graph {
  const graph = new Graph();
  graph.addEdge({ id: "e1", from: "A", to: "B", amount: 100, asset: "XLM" });
  graph.addEdge({ id: "e2", from: "A", to: "C", amount: 50, asset: "XLM" });
  graph.addEdge({ id: "e3", from: "B", to: "D", amount: 40, asset: "XLM" });
  graph.addEdge({ id: "e4", from: "X", to: "Y", amount: 10, asset: "XLM" });
  return graph;
}

describe("graph-feature plugin interface (issue #48)", () => {
  it("defines conformance for the three built-in features", () => {
    const features = createDefaultGraphFeatures();
    expect(features.map((feature) => feature.id)).toEqual([
      "clustering",
      "fund-flow",
      "degree",
    ]);
    for (const feature of features) {
      expect(typeof feature.compute).toBe("function");
      const map = feature.compute(sampleGraph());
      expect(map).toBeTypeOf("object");
      expect(Object.keys(map).length).toBeGreaterThan(0);
    }
  });

  it("computes clustering, fund-flow and degree through the registry", () => {
    const registry = createGraphFeatureRegistry();
    expect(registry).toBeInstanceOf(GraphFeatureRegistry);
    expect(registry.ids()).toEqual(["clustering", "fund-flow", "degree"]);

    const map = registry.run(sampleGraph());
    expect(map).toMatchObject({
      graphFeatureClusters: 2,
      graphFeatureLargestCluster: 4,
      graphFlowSeed: "A",
      graphFeatureNodes: 6,
      graphFeatureEdges: 4,
      graphFeatureMaxOutDegree: 2,
    });
    expect(registry.run(sampleGraph())).toEqual(map);
  });

  it("supports a configured seed and depth", () => {
    const feature = createFundFlowGraphFeature({
      seedAccount: "X",
      maxDepth: 1,
    });
    expect(feature.compute(sampleGraph())).toMatchObject({
      graphFlowSeed: "X",
      graphFlowDepth: 1,
      graphFlowPaths: 1,
    });
  });

  it("accepts custom features and rejects duplicate ids", () => {
    const custom: GraphFeature = {
      id: "custom",
      compute: (graph) => ({ customNodes: graph.nodeIds().length }),
    };
    const registry = createGraphFeatureRegistry();
    expect(registry.register(custom)).toBe(registry);
    expect(registry.has("custom")).toBe(true);
    expect(registry.get("custom")).toBe(custom);
    expect(registry.run(sampleGraph())["customNodes"]).toBe(6);
    expect(registry.unregister("custom")).toBe(true);
    expect(() => registry.register(custom)).not.toThrow();
  });

  it("rejects malformed features and duplicate registrations", () => {
    const registry = createGraphFeatureRegistry();
    expect(() => registry.register({ id: "clustering", compute: () => ({}) })).toThrow();
    expect(() =>
      registry.register({ id: " ", compute: () => ({}) } as GraphFeature)
    ).toThrow();
    expect(() =>
      registry.register({ id: "bad" } as GraphFeature)
    ).toThrow();
    expect(registry.has("clustering")).toBe(true);
  });

  it("handles an empty graph", () => {
    const map = createGraphFeatureRegistry().run(new Graph());
    expect(map["graphFeatureClusters"]).toBe(0);
    expect(map["graphFlowPaths"]).toBe(0);
    expect(map["graphFeatureNodes"]).toBe(0);
  });

  it("exposes each built-in feature as a standalone implementation", () => {
    expect(createClusteringGraphFeature().id).toBe("clustering");
    expect(createDegreeGraphFeature().id).toBe("degree");
    expect(createFundFlowGraphFeature().id).toBe("fund-flow");
  });
});
