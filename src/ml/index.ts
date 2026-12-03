/** ML tier contracts and tooling (issues #49-#53). */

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
