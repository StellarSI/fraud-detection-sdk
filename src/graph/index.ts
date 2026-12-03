/** Shared graph structures and algorithms (issues #20, #44, #45, #46). */

export {
  DEFAULT_GRAPH_MAX_EDGES,
  DEFAULT_GRAPH_MAX_NODES,
  Graph,
} from "./graph.js";
export type {
  GraphEdge,
  GraphMetadataValue,
  GraphNode,
  GraphOptions,
  GraphTraversalOptions,
  GraphView,
  GraphVisit,
  GraphFeature,
  GraphLike,
} from "./types.js";

export {
  GraphFeatureRegistry,
  createClusteringGraphFeature,
  createDefaultGraphFeatures,
  createDegreeGraphFeature,
  createFundFlowGraphFeature,
  createGraphFeatureRegistry,
} from "./plugins.js";
export type {
  GraphPluginOptions,
  GraphFeatureRegistryOptions,
} from "./plugins.js";

export {
  ConnectedComponentsClustering,
  LabelPropagationClustering,
  clusterForAccount,
  clusteringFeaturesToFeatureMap,
  computeClusters,
  createClusteringFeatureProvider,
  extractClusteringFeatures,
  DEFAULT_MAX_LABEL_ITERATIONS,
  DEFAULT_MIN_CLUSTER_DENSITY,
  DEFAULT_MIN_CLUSTER_SIZE,
} from "./clustering.js";
export type {
  ClusteringAlgorithm,
  ClusteringFeatures,
  ClusteringOptions,
  CounterpartyCluster,
} from "./clustering.js";

export {
  DEFAULT_MAX_TRACE_DEPTH,
  DEFAULT_MAX_TRACE_NODES,
  DEFAULT_MAX_TRACE_PATHS,
  buildFundFlowGraph,
  traceFundFlow,
  traceFundFlowFromTransactions,
} from "./fundFlow.js";
export type {
  FundFlowDirection,
  FundFlowEdge,
  FundFlowGraph,
  FundFlowHop,
  FundFlowOptions,
  FundFlowPath,
  FundFlowTrace,
} from "./fundFlow.js";

export {
  DEFAULT_DEGREE_WINDOW_LEDGERS,
  createDegreeFeatureProvider,
  degreeFeaturesToFeatureMap,
  extractDegreeFeatures,
} from "./degreeFeatures.js";
export type {
  DegreeFeatureOptions,
  DegreeFeatureProviderOptions,
  DegreeFeatures,
} from "./degreeFeatures.js";
