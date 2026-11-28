/**
 * Pluggable graph features (issue #48).
 *
 * Clustering (#44), fund-flow tracing (#45) and degree features (#47) all
 * implement the same {@link GraphFeature} contract, so a {@link GraphFeatureRegistry}
 * can run them uniformly against one shared graph (#46). This mirrors the
 * model plugin interface (#43) and the feature registry (#24).
 *
 * Implementations are pure: identical graphs produce identical maps.
 */

import { ValidationError } from "../errors.js";
import type { FeatureMap } from "../features/types.js";
import type { GraphFeature, GraphLike } from "./types.js";

/** Options for the built-in graph features. */
export interface GraphFeatureOptions {
  /** Seed for fund-flow tracing; defaults to the account with most outgoing edges. */
  readonly seedAccount?: string;
  /** Maximum hops for fund-flow tracing. Default: 4. */
  readonly maxDepth?: number;
}

function resolveMaxDepth(value: number | undefined): number {
  if (value === undefined) return 4;
  if (!Number.isInteger(value) || value < 1) {
    throw new ValidationError("maxDepth must be a positive integer");
  }
  return value;
}

/** Connected-component clustering as a graph feature. */
export function createClusteringGraphFeature(): GraphFeature {
  return {
    id: "clustering",
    compute(graph: GraphLike): FeatureMap {
      const visited = new Set<string>();
      const sizes: number[] = [];
      for (const node of graph.nodeIds()) {
        if (visited.has(node)) continue;
        const group: string[] = [];
        const queue = [node];
        visited.add(node);
        for (let index = 0; index < queue.length; index += 1) {
          const current = queue[index];
          group.push(current);
          for (const neighbor of graph.neighbors(current, "undirected")) {
            if (!visited.has(neighbor)) {
              visited.add(neighbor);
              queue.push(neighbor);
            }
          }
        }
        sizes.push(group.length);
      }
      sizes.sort((left, right) => right - left);
      return {
        graphFeatureClusters: sizes.length,
        graphFeatureLargestCluster: sizes[0] ?? 0,
        graphFeatureIsolatedNodes: sizes.filter((size) => size === 1).length,
        graphFeatureTruncated: graph.truncated,
      };
    },
  };
}

/** Bounded fund-flow tracing as a graph feature. */
export function createFundFlowGraphFeature(
  options: GraphFeatureOptions = {}
): GraphFeature {
  const maxDepth = resolveMaxDepth(options.maxDepth);
  return {
    id: "fund-flow",
    compute(graph: GraphLike): FeatureMap {
      const nodes = graph.nodeIds();
      if (nodes.length === 0) {
        return {
          graphFlowPaths: 0,
          graphFlowCounterparties: 0,
          graphFlowDepth: maxDepth,
          graphFlowSeed: "",
        };
      }
      const seed =
        options.seedAccount && graph.hasNode(options.seedAccount)
          ? options.seedAccount
          : nodes.reduce((best, node) =>
              graph.outNeighbors(node).length > graph.outNeighbors(best).length ? node : best
            );

      const visited = new Set<string>([seed]);
      const queue: Array<{ id: string; depth: number }> = [{ id: seed, depth: 0 }];
      const paths: string[] = [];
      for (let index = 0; index < queue.length; index += 1) {
        const current = queue[index];
        const outgoing = graph.outNeighbors(current.id);
        let extended = false;
        for (const next of outgoing) {
          if (visited.has(next)) continue;
          extended = true;
          visited.add(next);
          if (current.depth + 1 >= maxDepth) {
            paths.push(`${seed}:${next}`);
          } else {
            queue.push({ id: next, depth: current.depth + 1 });
          }
        }
        if (!extended) paths.push(current.id);
      }

      return {
        graphFlowPaths: paths.length,
        graphFlowCounterparties: Math.max(0, visited.size - 1),
        graphFlowDepth: maxDepth,
        graphFlowSeed: seed,
      };
    },
  };
}

/** Aggregate degree statistics as a graph feature. */
export function createDegreeGraphFeature(): GraphFeature {
  return {
    id: "degree",
    compute(graph: GraphLike): FeatureMap {
      const nodes = graph.nodeIds();
      let maxIn = 0;
      let maxOut = 0;
      let total = 0;
      for (const node of nodes) {
        const incoming = graph.inNeighbors(node).length;
        const outgoing = graph.outNeighbors(node).length;
        maxIn = Math.max(maxIn, incoming);
        maxOut = Math.max(maxOut, outgoing);
        total += incoming + outgoing;
      }
      return {
        graphFeatureNodes: nodes.length,
        graphFeatureEdges: graph.edges().length,
        graphFeatureMaxInDegree: maxIn,
        graphFeatureMaxOutDegree: maxOut,
        graphFeatureAvgDegree: nodes.length ? Math.round((total / nodes.length) * 10_000) / 10_000 : 0,
      };
    },
  };
}

/** Creates the three built-in graph features (#44, #45, #47). */
export function createDefaultGraphFeatures(
  options: GraphFeatureOptions = {}
): GraphFeature[] {
  return [
    createClusteringGraphFeature(),
    createFundFlowGraphFeature(options),
    createDegreeGraphFeature(),
  ];
}

/** Options for {@link GraphFeatureRegistry}. */
export interface GraphFeatureRegistryOptions {
  /** Features to register. Defaults to the three built-ins. */
  readonly features?: readonly GraphFeature[];
}

/** Registry that runs pluggable {@link GraphFeature}s uniformly (#48). */
export class GraphFeatureRegistry {
  private readonly features = new Map<string, GraphFeature>();

  constructor(options: GraphFeatureRegistryOptions = {}) {
    for (const feature of options.features ?? createDefaultGraphFeatures()) {
      this.register(feature);
    }
  }

  /** Registers a feature; duplicate ids are rejected. */
  register(feature: GraphFeature): this {
    if (!feature || typeof feature !== "object") {
      throw new ValidationError("graph feature must be an object");
    }
    if (typeof feature.id !== "string" || feature.id.trim().length === 0) {
      throw new ValidationError("graph feature must have a non-empty id");
    }
    if (typeof feature.compute !== "function") {
      throw new ValidationError(`graph feature "${feature.id}" must implement compute(graph)`);
    }
    if (this.features.has(feature.id)) {
      throw new ValidationError(`Duplicate graph feature "${feature.id}"`);
    }
    this.features.set(feature.id, feature);
    return this;
  }

  /** Registered features in registration order. */
  list(): GraphFeature[] {
    return Array.from(this.features.values());
  }

  /** Registered ids in registration order. */
  ids(): string[] {
    return Array.from(this.features.keys());
  }

  has(id: string): boolean {
    return this.features.has(id);
  }

  /** Returns the feature with this id, or undefined when absent. */
  get(id: string): GraphFeature | undefined {
    return this.features.get(id);
  }

  /** Removes a feature by id; returns true when one was removed. */
  unregister(id: string): boolean {
    return this.features.delete(id);
  }

  /** Runs every registered feature and merges its map in registration order. */
  run(graph: GraphLike): FeatureMap {
    const merged: FeatureMap = {};
    for (const feature of this.features.values()) {
      const map = feature.compute(graph);
      if (!map || typeof map !== "object" || Array.isArray(map)) {
        throw new ValidationError(
          `Graph feature "${feature.id}" must return a FeatureMap object`
        );
      }
      for (const [key, value] of Object.entries(map)) {
        merged[key] = value;
      }
    }
    return merged;
  }
}

/** Creates a registry pre-loaded with the built-in graph features. */
export function createGraphFeatureRegistry(
  options: GraphFeatureRegistryOptions = {}
): GraphFeatureRegistry {
  return new GraphFeatureRegistry(options);
}

export default createGraphFeatureRegistry;
