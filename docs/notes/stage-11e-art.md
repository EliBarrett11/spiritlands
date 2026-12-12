# Stage 11e, part A: the art pipeline for the v6 four-view sheets

## Progress

- **Step 1 (the split) is committed** (the first commit on this branch, "Stage 11e (A): split the v6 four-view sheets by outline"): `splitFourViews` in `tools/art3d.mjs`, the `fourViews` manifest items, and `public/assets/buildings6/<id>.json` with every view's `crop`, `atlasRect`, `groundRow` and `anchorGuess`. The crops are final; the colour atlas is close to final; glow, cloth and lights are first passes in that commit.
