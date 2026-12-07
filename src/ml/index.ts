/** ML tier contracts and tooling (issues #49-#54). */

export {
  MODEL_CARD_SECTIONS,
  RESPONSIBLE_USE_REFERENCE,
  generateModelCard,
  renderModelCard,
} from "./modelCard.js";
export type { ModelCard, ModelCardInput } from "./modelCard.js";

export {
  buildTrainingDataset,
  logisticRegression,
  trainModel,
} from "./training.js";
export type {
  FittedWeights,
  TrainedModel,
  TrainingAlgorithm,
  TrainingDataset,
  TrainingExample,
  TrainingMetrics,
  TrainingOptions,
} from "./training.js";

export {
  MODEL_ARTIFACT_MAGIC,
  MODEL_ARTIFACT_VERSION,
  SerializationError,
  decode,
  load,
  serialize,
  validateArtifact,
} from "./serialization.js";
export type {
  LoadedModel,
  ModelArtifact,
  SerializableModel,
} from "./serialization.js";

export {
  areaUnderCurve,
  evaluateModel,
  reportToJson,
  scoreExamples,
  sweepThresholds,
} from "./evaluation.js";
export type {
  ConfusionMatrix,
  EvaluationExample,
  EvaluationModel,
  EvaluationOptions,
  EvaluationReport,
  ThresholdPoint,
} from "./evaluation.js";

export {
  CURRENT_FEATURE_SCHEMA_VERSION,
  DEFAULT_FEATURE_SCHEMA,
  buildVector,
  schemaFingerprint,
} from "./featureVector.js";
export type {
  BuildVectorOptions,
  FeatureField,
  FeatureValueType,
  FeatureVector,
  FeatureVectorSchema,
} from "./featureVector.js";
/** ML tier contracts (issues #49, #50). */

export {
  createMLModelPlugin,
  isMLModel,
  validateMLModelMetadata,
} from "./types.js";
export type {
  MLModel,
  MLModelKind,
  MLModelMetadata,
  MLModelPlugin,
  MLModelPluginConfig,
  MLModelPluginOptions,
} from "./types.js";
