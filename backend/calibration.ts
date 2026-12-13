import { promises as fs } from "node:fs";
import { clamp, type StationThresholds } from "./detector.js";

export const CALIBRATION_MIN_SAMPLES = 24;
export type CalibrationTarget = { warning_budget: number; critical_budget: number };
export type CalibrationMeta = {
  generated_at?: string;
  model_version?: string;
  config_fingerprint?: string;
  source?: string;
  target?: Partial<CalibrationTarget>;
};
export type CalibrationFile = { stations: Map<string, StationThresholds>; meta: CalibrationMeta | null };

export const DEFAULT_CALIBRATION_TARGET: CalibrationTarget = {
  warning_budget: 0.05,
  critical_budget: 0.01,
};

function quantile(sorted: number[], q: number) {
  if (!sorted.length) return 0;
  const position = (sorted.length - 1) * clamp(q, 0, 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

/**
 * Derive per-station thresholds from a review budget.
 *
 * A budget is a policy statement, not a calibrated probability: "flag at most
 * 5% of this station's scored readings for review". The resulting thresholds
 * are the score quantiles that produce roughly that many flags on the supplied
 * history. They need re-running when the detector or the season changes.
 */
export function calibrateThresholds(
  scores: number[],
  target: Partial<CalibrationTarget> = {},
): (StationThresholds & { samples: number; flag_rate: number }) | null {
  const finite = scores.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (finite.length < CALIBRATION_MIN_SAMPLES) return null;
  const warningBudget = clamp(target.warning_budget ?? DEFAULT_CALIBRATION_TARGET.warning_budget, 0.001, 0.5);
  const criticalBudget = clamp(
    target.critical_budget ?? DEFAULT_CALIBRATION_TARGET.critical_budget,
    0.0001,
    Math.min(0.2, warningBudget / 2),
  );
  const warning = clamp(quantile(finite, 1 - warningBudget), 0.05, 0.95);
  const critical = clamp(Math.max(quantile(finite, 1 - criticalBudget), warning + 0.05), warning + 0.05, 0.99);
  const flagged = finite.filter((score) => score >= warning).length;
  return {
    warning_score: Number(warning.toFixed(3)),
    critical_score: Number(critical.toFixed(3)),
    samples: finite.length,
    flag_rate: Number((flagged / finite.length).toFixed(4)),
  };
}

export function parseCalibrationFile(value: unknown): CalibrationFile {
  const stations = new Map<string, StationThresholds>();
  if (!value || typeof value !== "object") return { stations, meta: null };
  const record = value as Record<string, unknown>;
  const meta = record.model_version || record.generated_at || record.config_fingerprint || record.target
    ? {
        generated_at: typeof record.generated_at === "string" ? record.generated_at : undefined,
        model_version: typeof record.model_version === "string" ? record.model_version : undefined,
        config_fingerprint: typeof record.config_fingerprint === "string" ? record.config_fingerprint : undefined,
        source: typeof record.source === "string" ? record.source : undefined,
        target: record.target && typeof record.target === "object" ? (record.target as Partial<CalibrationTarget>) : undefined,
      }
    : null;
  const entries = record.stations;
  if (!entries || typeof entries !== "object") return { stations, meta };
  for (const [stationId, entry] of Object.entries(entries as Record<string, unknown>)) {
    if (!stationId || stationId.length > 128 || !entry || typeof entry !== "object") continue;
    const { warning_score: warning, critical_score: critical } = entry as Record<string, unknown>;
    if (typeof warning !== "number" || typeof critical !== "number") continue;
    if (!Number.isFinite(warning) || !Number.isFinite(critical)) continue;
    if (warning < 0.05 || warning > 0.95 || critical <= warning || critical > 0.99) continue;
    stations.set(stationId, { warning_score: warning, critical_score: critical });
  }
  return { stations, meta };
}

export function parseCalibration(value: unknown): Map<string, StationThresholds> {
  return parseCalibrationFile(value).stations;
}

export async function readCalibration(file: string): Promise<CalibrationFile> {
  try {
    return parseCalibrationFile(JSON.parse(await fs.readFile(file, "utf8")));
  } catch (error: any) {
    if (error?.code === "ENOENT") return { stations: new Map(), meta: null };
    console.warn("Detector calibration file is unreadable; using global thresholds.", error instanceof Error ? error.message : error);
    return { stations: new Map(), meta: null };
  }
}

export async function loadCalibration(
  file: string,
  expected?: { model_version?: string },
): Promise<Map<string, StationThresholds>> {
  const parsed = await readCalibration(file);
  if (expected?.model_version && parsed.meta?.model_version && parsed.meta.model_version !== expected.model_version) {
    console.warn(`Calibration was built for ${parsed.meta.model_version}; current model is ${expected.model_version}. Using global thresholds.`);
    return new Map();
  }
  return parsed.stations;
}
