/** ML feature vector bridge (issue #50). */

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
