# Model card template

> Required for any published ML model. Copy this file, fill every section,
> and generate the performance/version fields with `generateModelCard()`
> from `src/ml/modelCard.ts`.

# Model card: <model-id>@<model-version>

Artifact schema: v<artifact-version>. Feature schema: v<feature-schema-version>.

## Intended Use

What the model is for, who should use it, and what decisions it may inform.
State explicitly that scores are signals for human reviewers, not verdicts.

## Training Data

Describe the source of labeled feature vectors, the observation window, class
balance and any preprocessing. Do not include raw recipient data or secrets.

## Performance

Populate automatically from evaluation (#53):

- Precision, recall, F1 and AUC on a held-out set
- Threshold sweep summary (precision/recall tradeoff)
- Confusion matrix at the published threshold

If a metric is unavailable, write "not published" rather than omitting it.

## Limitations

Known failure modes, populations or network conditions where performance is
unproven, drift risks and the need for periodic re-evaluation.

## Responsible Use

Scores are signals, not verdicts. Keep a human in the loop and follow
[README.md responsible-use guidance](../README.md#responsible-use)
(`README.md:102-105`) before acting on an alert.

## Generating a card

```ts
import { generateModelCard, renderModelCard } from "./src/ml/modelCard.js";

const card = generateModelCard({
  name: "baseline-ml",
  intendedUse: "Flag accounts for manual review",
  trainingData: "Labeled Stellar testnet activity, 2026 Q1",
  limitations: "Not evaluated on mainnet anchors",
  artifact: serializedBytes,
  training: trainingResult.metrics,
  evaluation: heldOutReport,
});
console.log(renderModelCard(card));
```
