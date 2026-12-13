import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { calibrateThresholds, DEFAULT_CALIBRATION_TARGET } from "../backend/calibration.js";
import { MODEL_VERSION } from "../backend/detector.js";

function argument(name: string, fallback: string) {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const input = argument("input", "data/runtime/anomaly-results.jsonl");
const csv = argument("csv", "");
const output = argument("output", "data/runtime/detector-calibration.json");
const settingsPath = argument("settings", "data/runtime/detector-settings.json");
const warningBudget = Number(argument("warning-budget", String(DEFAULT_CALIBRATION_TARGET.warning_budget)));
const criticalBudget = Number(argument("critical-budget", String(DEFAULT_CALIBRATION_TARGET.critical_budget)));
const dryRun = process.argv.includes("--dry-run");

const scores = new Map<string, number[]>();
let parsed = 0;

if (csv) {
  try {
    // @ts-expect-error The evaluation helper is plain ESM without a declaration file.
    const { analyzeIsolated } = await import("./evaluate-detector.mjs");
    const report = await analyzeIsolated(await fs.readFile(csv, "utf8"));
    for (const point of report.series) {
      if (typeof point.station_id !== "string" || !Number.isFinite(point.anomaly_score)) continue;
      const list = scores.get(point.station_id) ?? [];
      list.push(Number(point.anomaly_score));
      scores.set(point.station_id, list);
      parsed++;
    }
  } catch (error: any) {
    console.error(`Unable to evaluate ${csv}: ${error?.message ?? error}`);
    process.exit(1);
  }
} else {
  try {
    const content = await fs.readFile(input, "utf8");
    for (const line of content.split("\n")) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line);
        if (typeof row.station_id !== "string" || !Number.isFinite(row.anomaly_score)) continue;
        const list = scores.get(row.station_id) ?? [];
        list.push(Number(row.anomaly_score));
        scores.set(row.station_id, list);
        parsed++;
      } catch {
        /* Keep unreadable lines untouched; compaction reports them separately. */
      }
    }
  } catch (error: any) {
    console.error(`Unable to read ${input}: ${error?.message ?? error}`);
    console.error("Pass --csv=<path> to derive thresholds from a labeled or unlabeled CSV replay instead.");
    process.exit(1);
  }
}

if (!scores.size) {
  console.error(`No scored station results found in ${csv || input}. Submit station readings first.`);
  process.exit(1);
}

const stations: Record<string, unknown> = {};
for (const [stationId, values] of scores) {
  const calibrated = calibrateThresholds(values, { warning_budget: warningBudget, critical_budget: criticalBudget });
  if (calibrated) stations[stationId] = calibrated;
}

let settings = { warning_score: 0.32, critical_score: 0.62, regional_fraction: 0.5 };
try {
  settings = { ...settings, ...JSON.parse(await fs.readFile(settingsPath, "utf8")) };
} catch {
  /* Defaults are the shipped detector settings. */
}
const configFingerprint = createHash("sha256")
  .update(JSON.stringify([settings.warning_score, settings.critical_score, settings.regional_fraction]))
  .digest("hex")
  .slice(0, 16);

const payload = {
  generated_at: new Date().toISOString(),
  model_version: MODEL_VERSION,
  config_fingerprint: configFingerprint,
  source: csv || input,
  target: { warning_budget: warningBudget, critical_budget: criticalBudget },
  stations,
  description: "Thresholds are score quantiles that meet a review budget; they are not fault probabilities.",
};

const calibratedCount = Object.keys(stations).length;
console.log(`Scored rows read: ${parsed}`);
console.log(`Stations calibrated: ${calibratedCount} of ${scores.size} (at least 24 scored readings each)`);
if (dryRun) {
  process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
} else {
  await fs.mkdir(path.dirname(output), { recursive: true });
  const temporary = `${output}.${process.pid}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(payload, null, 2) + "\n", "utf8");
  await fs.rename(temporary, output);
  console.log(`Wrote ${output}. Restart the backend to load it.`);
}
