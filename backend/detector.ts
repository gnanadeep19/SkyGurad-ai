import { createHash } from "node:crypto";
import { STATIONS } from "../shared/stations.js";
import { recommendationFor } from "./anomaly-guidance.js";
import { MODEL_VERSION } from "./model-version.js";
import type { Observation, SourceMode } from "./observations.js";

export { MODEL_VERSION };

/**
 * Detector core.
 *
 * Kept free of Express and storage so the scoring rules can be tested with
 * plain arrays. The rolling window is the same for every source: the most
 * recent BASELINE_WINDOW readings, refitted every REFIT_INTERVAL readings.
 */
export const MIN_BASELINE_READINGS = 24;
export const BASELINE_WINDOW = 96;
export const REFIT_INTERVAL = 24;
export const AFFECTED_DEVIATION = 2;
export const SPATIAL_RADIUS_KM = 250;

export type Status = "Healthy" | "Warning" | "Critical";
export type Color = "green" | "amber" | "red";
export type DetectorConfig = {
  warning_score: number;
  critical_score: number;
  regional_fraction: number;
};
export type StationThresholds = Pick<DetectorConfig, "warning_score" | "critical_score">;
export type FeatureVector = number[];
export type TrainingProfile = {
  robustCenter: number[];
  robustSigma: number[];
  forest: IsolationForest;
  samples: number;
};
export type SpatialContext = {
  neighbours: number;
  radius_km: number;
  expected: { temperature: number; humidity: number; pressure: number };
  residual: { temperature: number; humidity: number; pressure: number };
  z: { temperature: number; humidity: number; pressure: number };
  local_deviation: boolean;
};
export type SpatialPoint = Pick<
  Observation,
  "station_id" | "latitude" | "longitude" | "temperature" | "humidity" | "pressure"
>;
export type ApiStation = Observation & {
  state: string;
  region: string;
  status: Status;
  health: number;
  anomaly_score: number;
  confidence: null;
  color: Color;
  deviations: { temperature: number; humidity: number; pressure: number };
  affected: string[];
  explanation: string;
  suspected_cause: string;
  recommended_action: string;
  physical_flags?: string[];
  detector_evidence: {
    model_version: string;
    config_fingerprint: string;
    warning_threshold: number;
    critical_threshold: number;
    baseline_samples: number | null;
    baseline_center: { temperature: number; humidity: number; pressure: number } | null;
    previous: { timestamp: string; temperature: number; humidity: number; pressure: number } | null;
  };
  spatial_context?: SpatialContext | null;
};
export type WeatherEvent = {
  classification: "regional_weather" | "localized_anomaly" | "mixed";
  label: string;
  confidence: null;
  evidence: string;
  affected_stations: string[];
};

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function mad(values: number[], center: number) {
  return median(values.map((value) => Math.abs(value - center)));
}

function robustSigma(values: number[], center: number, floor: number) {
  return Math.max(mad(values, center) * 1.4826, floor);
}

function robustStandardize(row: FeatureVector, center: number[], sigma: number[]) {
  return row.map((value, index) => (value - center[index]) / sigma[index]);
}

function observationFeatureRows(observations: Observation[]): FeatureVector[] {
  const sorted = [...observations].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  return sorted.map((row, index) => {
    const previous = sorted[Math.max(0, index - 1)];
    return [
      row.temperature,
      row.humidity,
      row.pressure,
      index === 0 ? 0 : row.temperature - previous.temperature,
      index === 0 ? 0 : row.humidity - previous.humidity,
      index === 0 ? 0 : row.pressure - previous.pressure,
    ];
  });
}

function currentFeatures(current: Observation, history: Observation[]) {
  const sorted = [...history].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const previous = sorted[sorted.length - 1];
  return [
    current.temperature,
    current.humidity,
    current.pressure,
    previous ? current.temperature - previous.temperature : 0,
    previous ? current.humidity - previous.humidity : 0,
    previous ? current.pressure - previous.pressure : 0,
  ];
}

// --- Dependency-free Isolation Forest -------------------------------------

class IsolationTree {
  constructor(
    private readonly leaf: boolean,
    private readonly size: number,
    private readonly feature = -1,
    private readonly split = 0,
    private readonly left: IsolationTree | null = null,
    private readonly right: IsolationTree | null = null,
  ) {}

  static build(rows: FeatureVector[], depth: number, maxDepth: number, random: () => number): IsolationTree {
    if (depth >= maxDepth || rows.length <= 1) return new IsolationTree(true, rows.length);
    const featureCount = rows[0].length;
    const feature = Math.floor(random() * featureCount);
    const values = rows.map((row) => row[feature]);
    const min = Math.min(...values);
    const max = Math.max(...values);
    if (min === max) return new IsolationTree(true, rows.length);
    const split = min + random() * (max - min);
    const leftRows = rows.filter((row) => row[feature] < split);
    const rightRows = rows.filter((row) => row[feature] >= split);
    if (!leftRows.length || !rightRows.length) return new IsolationTree(true, rows.length);
    return new IsolationTree(
      false,
      rows.length,
      feature,
      split,
      IsolationTree.build(leftRows, depth + 1, maxDepth, random),
      IsolationTree.build(rightRows, depth + 1, maxDepth, random),
    );
  }

  pathLength(row: FeatureVector, depth = 0): number {
    if (this.leaf) return depth + averagePathLength(this.size);
    return row[this.feature] < this.split ? this.left!.pathLength(row, depth + 1) : this.right!.pathLength(row, depth + 1);
  }
}

export class IsolationForest {
  private trees: IsolationTree[] = [];
  private sampleSize: number;

  constructor(rows: FeatureVector[], treeCount = 64, sampleSize = 128, seed = 42) {
    this.sampleSize = Math.min(sampleSize, rows.length);
    const random = seededRandom(seed);
    const maxDepth = Math.ceil(Math.log2(Math.max(2, this.sampleSize)));
    for (let i = 0; i < treeCount; i++) {
      const sample = randomSample(rows, this.sampleSize, random);
      this.trees.push(IsolationTree.build(sample, 0, maxDepth, random));
    }
  }

  score(row: FeatureVector) {
    if (!this.trees.length) return 0.5;
    const averagePath = this.trees.reduce((sum, tree) => sum + tree.pathLength(row), 0) / this.trees.length;
    return 2 ** (-averagePath / averagePathLength(this.sampleSize));
  }
}

function averagePathLength(n: number) {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  const harmonic = Math.log(n - 1) + 0.5772156649;
  return 2 * harmonic - (2 * (n - 1)) / n;
}

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function randomSample<T>(items: T[], count: number, random: () => number) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

/**
 * Build a profile from the most recent BASELINE_WINDOW readings.
 *
 * The forest is trained on robustly scaled features (median and scaled MAD)
 * rather than mean and standard deviation, so a single bad reading in the
 * window cannot inflate the scale and hide itself.
 */
export function buildProfile(history: Observation[]): TrainingProfile | null {
  const window = history.slice(-BASELINE_WINDOW);
  const rows = observationFeatureRows(window).filter((row) => row.every(Number.isFinite));
  if (rows.length < MIN_BASELINE_READINGS) return null;
  const robustCenter = Array.from({ length: rows[0].length }, (_, j) => median(rows.map((row) => row[j])));
  const sigma = Array.from({ length: rows[0].length }, (_, j) =>
    robustSigma(rows.map((row) => row[j]), robustCenter[j], 1e-3),
  );
  return {
    robustCenter,
    robustSigma: sigma,
    forest: new IsolationForest(rows.map((row) => robustStandardize(row, robustCenter, sigma))),
    samples: rows.length,
  };
}

function getDeviation(value: number, values: number[]) {
  const center = median(values);
  const sigma = robustSigma(values, center, 0.1);
  return (value - center) / sigma;
}

export function configFingerprint(config: DetectorConfig) {
  return createHash("sha256")
    .update(JSON.stringify({
      warning_score: config.warning_score,
      critical_score: config.critical_score,
      regional_fraction: config.regional_fraction,
    }))
    .digest("hex")
    .slice(0, 16);
}

export function scoreObservation(
  source: SourceMode,
  observation: Observation,
  history: Observation[],
  profile: TrainingProfile | null,
  config: DetectorConfig,
  thresholds: StationThresholds | null = null,
): ApiStation {
  const historyForStation = history.filter((row) => row.station_id === observation.station_id);
  const temperatureValues = historyForStation.map((row) => row.temperature).filter(Number.isFinite);
  const humidityValues = historyForStation.map((row) => row.humidity).filter(Number.isFinite);
  const pressureValues = historyForStation.map((row) => row.pressure).filter(Number.isFinite);

  const vector = currentFeatures(observation, historyForStation);
  const rawIsolation = profile
    ? profile.forest.score(robustStandardize(vector, profile.robustCenter, profile.robustSigma))
    : 0.5;

  const deviations = profile
    ? {
        temperature: (observation.temperature - profile.robustCenter[0]) / profile.robustSigma[0],
        humidity: (observation.humidity - profile.robustCenter[1]) / profile.robustSigma[1],
        pressure: (observation.pressure - profile.robustCenter[2]) / profile.robustSigma[2],
      }
    : {
        temperature: temperatureValues.length ? getDeviation(observation.temperature, temperatureValues) : 0,
        humidity: humidityValues.length ? getDeviation(observation.humidity, humidityValues) : 0,
        pressure: pressureValues.length ? getDeviation(observation.pressure, pressureValues) : 0,
      };

  // Isolation Forest scores depend on the size/shape of the training sample.
  // Blend the forest score with robust multivariate deviation so the dashboard
  // remains stable during the first few hours of a new station.
  const zSignal = clamp(
    (Math.abs(deviations.temperature) / 4 + Math.abs(deviations.humidity) / 4 + Math.abs(deviations.pressure) / 3) / 3,
    0,
    1,
  );
  const isolationSignal = clamp((rawIsolation - 0.35) / 0.5, 0, 1);
  const anomalyScore = Number(clamp(profile ? isolationSignal * 0.7 + zSignal * 0.3 : zSignal, 0.01, 0.99).toFixed(2));
  const limits = thresholds ?? config;
  const status: Status = anomalyScore >= limits.critical_score ? "Critical" : anomalyScore >= limits.warning_score ? "Warning" : "Healthy";
  const health = Math.round(100 - anomalyScore * 65);
  const affected = [
    Math.abs(deviations.temperature) >= AFFECTED_DEVIATION ? "temperature" : "",
    Math.abs(deviations.humidity) >= AFFECTED_DEVIATION ? "humidity" : "",
    Math.abs(deviations.pressure) >= AFFECTED_DEVIATION ? "pressure" : "",
  ].filter(Boolean);

  const strongest = [
    ["temperature", Math.abs(deviations.temperature)],
    ["humidity", Math.abs(deviations.humidity)],
    ["pressure", Math.abs(deviations.pressure)],
  ].sort((a, b) => Number(b[1]) - Number(a[1]))[0][0];

  let explanation = "No anomaly was flagged for this observation; sensor condition has not been verified.";
  let suspectedCause = "Cause not determined";
  if (status === "Warning") {
    explanation = `The observation exceeded the warning threshold. Its largest baseline deviation is ${strongest}; review the reading and its context.`;
  }
  if (status === "Critical") {
    explanation = `The observation exceeded the critical threshold. Its largest baseline deviation is ${strongest}. This is not proof of a sensor fault.`;
  }

  const locationMeta = STATIONS.find((station) => station.station_id === observation.station_id);
  const previous = [...historyForStation]
    .filter((row) => Date.parse(row.timestamp) < Date.parse(observation.timestamp))
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0];
  const physicalFlags = physicalConsistency(observation, previous);
  return {
    ...observation,
    state: locationMeta?.state ?? "Unknown",
    region: locationMeta?.region ?? "Unknown",
    status,
    health: clamp(health, 20, 100),
    anomaly_score: anomalyScore,
    // No probability has been calibrated against labeled sensor faults.
    confidence: null,
    color: status === "Critical" ? "red" : status === "Warning" ? "amber" : "green",
    deviations: {
      temperature: Number(deviations.temperature.toFixed(1)),
      humidity: Number(deviations.humidity.toFixed(1)),
      pressure: Number(deviations.pressure.toFixed(1)),
    },
    affected,
    explanation,
    suspected_cause: suspectedCause,
    recommended_action: recommendationFor(source, status, String(strongest)),
    physical_flags: physicalFlags,
    detector_evidence: {
      model_version: MODEL_VERSION,
      config_fingerprint: configFingerprint(config),
      warning_threshold: limits.warning_score,
      critical_threshold: limits.critical_score,
      baseline_samples: profile?.samples ?? null,
      baseline_center: profile
        ? { temperature: profile.robustCenter[0], humidity: profile.robustCenter[1], pressure: profile.robustCenter[2] }
        : null,
      previous: previous
        ? { timestamp: previous.timestamp, temperature: previous.temperature, humidity: previous.humidity, pressure: previous.pressure }
        : null,
    },
    spatial_context: null,
  };
}

export function haversineKm(a: SpatialPoint, b: SpatialPoint) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const x = Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

const FIELD_FLOORS = { temperature: 0.5, humidity: 1, pressure: 0.5 } as const;

/**
 * Cheap physical-plausibility checks. These add review context; they never
 * change the status on their own.
 */
export function physicalConsistency(observation: Observation, previous?: Observation | null): string[] {
  const flags: string[] = [];
  const humidity = observation.humidity;
  const temperature = observation.temperature;
  if (humidity > 0 && humidity <= 100 && Number.isFinite(temperature)) {
    const gamma = Math.log(humidity / 100) + (17.625 * temperature) / (243.04 + temperature);
    const dewPoint = (243.04 * gamma) / (17.625 - gamma);
    if (Number.isFinite(dewPoint) && dewPoint > temperature + 0.5) flags.push("dew_point_above_temperature");
  }
  if (previous) {
    const hours = (Date.parse(observation.timestamp) - Date.parse(previous.timestamp)) / 3_600_000;
    if (Number.isFinite(hours) && hours > 0) {
      if (Math.abs(observation.temperature - previous.temperature) / hours > 10) flags.push("rapid_temperature_change");
      if (Math.abs(observation.humidity - previous.humidity) / hours > 40) flags.push("rapid_humidity_change");
      if (Math.abs(observation.pressure - previous.pressure) / hours > 15) flags.push("rapid_pressure_change");
    }
  }
  return flags;
}

/**
 * Compare a station with an inverse-distance-weighted estimate from nearby
 * stations. A large residual means the reading disagrees with its neighbours;
 * a small residual means the whole area moved together (weather, not a sensor).
 */
export function spatialContext(station: SpatialPoint, all: SpatialPoint[], radiusKm = SPATIAL_RADIUS_KM): SpatialContext | null {
  const neighbours = all.filter((candidate) => {
    if (candidate.station_id === station.station_id) return false;
    if (![candidate.latitude, candidate.longitude].every(Number.isFinite)) return false;
    return haversineKm(station, candidate) <= radiusKm;
  });
  if (neighbours.length < 3) return null;

  const weighted = (field: "temperature" | "humidity" | "pressure") => {
    let weightSum = 0;
    let valueSum = 0;
    for (const neighbour of neighbours) {
      const distance = Math.max(haversineKm(station, neighbour), 1);
      const weight = 1 / (distance * distance);
      weightSum += weight;
      valueSum += neighbour[field] * weight;
    }
    return weightSum ? valueSum / weightSum : station[field];
  };

  const expected = {
    temperature: weighted("temperature"),
    humidity: weighted("humidity"),
    pressure: weighted("pressure"),
  };
  const residual = {
    temperature: station.temperature - expected.temperature,
    humidity: station.humidity - expected.humidity,
    pressure: station.pressure - expected.pressure,
  };
  const z = {
    temperature: residual.temperature / robustSigma(neighbours.map((row) => row.temperature), median(neighbours.map((row) => row.temperature)), FIELD_FLOORS.temperature),
    humidity: residual.humidity / robustSigma(neighbours.map((row) => row.humidity), median(neighbours.map((row) => row.humidity)), FIELD_FLOORS.humidity),
    pressure: residual.pressure / robustSigma(neighbours.map((row) => row.pressure), median(neighbours.map((row) => row.pressure)), FIELD_FLOORS.pressure),
  };
  const round = (value: number) => Number(value.toFixed(2));
  return {
    neighbours: neighbours.length,
    radius_km: radiusKm,
    expected: { temperature: round(expected.temperature), humidity: round(expected.humidity), pressure: round(expected.pressure) },
    residual: { temperature: round(residual.temperature), humidity: round(residual.humidity), pressure: round(residual.pressure) },
    z: { temperature: round(z.temperature), humidity: round(z.humidity), pressure: round(z.pressure) },
    local_deviation: Object.values(z).some((value) => Math.abs(value) >= 3),
  };
}

export function classifyWeatherEvent(stations: ApiStation[], config: DetectorConfig): WeatherEvent {
  const affected = stations.filter((station) => station.status !== "Healthy");
  const critical = stations.filter((station) => station.status === "Critical");
  if (!affected.length) {
    return {
      classification: "mixed",
      label: "No network anomalies flagged",
      confidence: null,
      evidence:
        "No station currently exceeds the configured anomaly threshold. This does not establish that sensors are fault-free.",
      affected_stations: [],
    };
  }

  let supported = 0;
  for (const station of affected) {
    const nearby = stations.filter((candidate) => candidate.station_id !== station.station_id && haversineKm(station, candidate) <= SPATIAL_RADIUS_KM);
    const peers = nearby.filter((candidate) => candidate.status !== "Healthy");
    if (peers.length >= 1) supported++;
  }
  const spatialAgreement = supported / affected.length;
  const withContext = affected.filter((station) => station.spatial_context);
  const localFraction = withContext.length
    ? withContext.filter((station) => station.spatial_context!.local_deviation).length / withContext.length
    : null;
  const regionalCount = affected.length >= Math.max(2, Math.ceil(stations.length * config.regional_fraction));
  const regional = regionalCount && (localFraction === null ? spatialAgreement >= 0.4 : localFraction <= 0.4);

  if (regional) {
    return {
      classification: "regional_weather",
      label: "Regional pattern needs review",
      confidence: null,
      evidence: `${affected.length} of ${stations.length} stations exceed the threshold${localFraction === null ? ` and ${Math.round(spatialAgreement * 100)}% have nearby anomalies` : `, and ${Math.round((1 - localFraction) * 100)}% of those with neighbours agree with the local area`}. Compare independent observations before determining the cause.`,
      affected_stations: affected.map((station) => station.station_id),
    };
  }

  if (critical.length) {
    return {
      classification: "localized_anomaly",
      label: "Localized anomaly needs review",
      confidence: null,
      evidence: `${critical.length} station${critical.length > 1 ? "s" : ""} exceed the critical threshold without broad spatial agreement${localFraction === null ? "" : `; ${Math.round(localFraction * 100)}% of affected stations disagree with their neighbours`}. Compare nearby observations and investigate possible data or equipment issues.`,
      affected_stations: critical.map((station) => station.station_id),
    };
  }

  return {
    classification: "mixed",
    label: "Localized deviation needs review",
    confidence: null,
    evidence: `${affected.length} station${affected.length > 1 ? "s" : ""} exceed the warning threshold, but the network does not yet show enough spatial agreement for a regional-event call.`,
    affected_stations: affected.map((station) => station.station_id),
  };
}
