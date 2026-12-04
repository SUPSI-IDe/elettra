import { fetchPredictionDefault, resolveSavedPredictionRuns } from "../../../api/simulation";
import {
  modelIdentity, savedSizingModelEvidence, savedSizingPredictionIds,
} from "../../../utils/prediction-model-provenance";

export const loadCurrentPredictionModel = () =>
  fetchPredictionDefault().then(modelIdentity).catch(() => null);

export async function loadSavedSizingModelEvidence(run, predictions = []) {
  const known = new Set(predictions.map((prediction) => prediction.id));
  const missingIds = savedSizingPredictionIds(run).filter((id) => !known.has(id));
  const { runs } = missingIds.length
    ? await resolveSavedPredictionRuns(missingIds)
    : { runs: [] };
  return savedSizingModelEvidence(run, [...predictions, ...runs]);
}
