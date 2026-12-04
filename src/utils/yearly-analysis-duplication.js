import { normalizeYearlyScenarios } from "./yearly-analysis-model.js";

export function savedYearlyCopySettings(analysis, predictions) {
  const features = analysis.features ?? {};
  const config = features.config ?? {};
  const sourceScenarios = features.scenarios?.length
    ? features.scenarios
    : features.results?.scenarioResults ?? [];
  const scenarios = normalizeYearlyScenarios(sourceScenarios);
  if (!scenarios.length || scenarios.some((scenario) => !scenario.label || scenario.temperature === null)
      || !scenarios.some((scenario) => scenario.occurrences > 0)) return null;

  const forecastValues = (field) => predictions.map(field).filter((value) => value != null);
  const commonSavedValue = (values, saved) => {
    if (new Set(values.map((value) => JSON.stringify(value))).size > 1) return undefined;
    return saved ?? values[0] ?? null;
  };

  const occupancyPercent = commonSavedValue(
    forecastValues((run) => run.occupancy_percent).map(Number), config.occupancy_percent,
  );
  const heatingType = commonSavedValue(
    forecastValues((run) => run.auxiliary_heating_type), config.auxiliary_heating_type,
  );
  const quantiles = commonSavedValue(
    forecastValues((run) => run.contextual_parameters?.quantiles), config.quantiles,
  );
  if ([occupancyPercent, heatingType, quantiles].includes(undefined)) return null;
  if (occupancyPercent != null
    && (!Number.isFinite(Number(occupancyPercent)) || Number(occupancyPercent) < 0 || Number(occupancyPercent) > 100)) {
    return null;
  }

  return {
    scenarios,
    occupancyPercent,
    heatingType,
    quantiles,
    weatherReference: config.weather_reference,
    weatherSeriesId: analysis.weather_temperature_series_id ?? config.weather_reference?.weather_temperature_series_id,
    weatherClusterK: analysis.weather_cluster_k,
    weatherClusterStartTime: analysis.weather_cluster_start_time,
    weatherClusterEndTime: analysis.weather_cluster_end_time,
  };
}
