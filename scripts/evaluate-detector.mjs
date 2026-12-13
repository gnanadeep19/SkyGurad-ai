// Isolated historical evaluation: does not use the user's database or email.
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "csv-parse/sync";

export function summarizeEvaluation(report, rows) {
  const columns = rows.length ? Object.keys(rows[0]).map(key => key.toLowerCase()) : [];
  const labelColumn = columns.includes("fault_label");
  const labels = new Map();
  const identities = new Set(), duplicates = new Set();
  if (labelColumn) for (const row of rows) {
    const item = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]));
    const label = String(item.fault_label ?? "").trim();
    if (label && label !== "0" && label !== "1") throw new Error("fault_label must be 0, 1, or blank.");
    const station = String(item.station_id ?? item.station ?? item.stationid ?? item.call_sign ?? "").trim();
    const rawTime = String(item.timestamp ?? item.time ?? item.datetime ?? item.date_time ?? "").trim();
    const timestamp = /(?:Z|[+-]\d{2}:\d{2})$/i.test(rawTime) ? Date.parse(rawTime) : NaN;
    if (!station || !Number.isFinite(timestamp)) { if (label) throw new Error("Each labeled row needs a station ID and timestamp with timezone."); continue; }
    const key = `${station}\0${new Date(timestamp).toISOString()}`;
    if (identities.has(key)) duplicates.add(key); else identities.add(key);
    if (label) labels.set(key, Number(label));
  }
  if (Array.from(duplicates).some(key => labels.has(key))) throw new Error("Duplicate labeled station timestamps are not supported.");
  const confusion = { true_positive: 0, false_positive: 0, true_negative: 0, false_negative: 0 };
  const scoredPairs = [];
  let scoredLabels = 0;
  for (const point of report.series) {
    const label = labels.get(`${point.station_id}\0${point.timestamp}`);
    if (label === undefined || point.anomaly_score === null) continue;
    scoredLabels++;
    const predicted = point.status === "Warning" || point.status === "Critical";
    scoredPairs.push({ label, predicted });
    if (predicted && label === 1) confusion.true_positive++;
    else if (predicted) confusion.false_positive++;
    else if (label === 1) confusion.false_negative++;
    else confusion.true_negative++;
  }
  const ratio = (numerator, denominator) => denominator ? Number((numerator / denominator).toFixed(4)) : null;
  const labelledSeries = new Map();
  for (const point of report.series) {
    const label = labels.get(`${point.station_id}\0${point.timestamp}`);
    if (label === undefined) continue;
    const time = Date.parse(point.timestamp);
    if (!Number.isFinite(time)) continue;
    const list = labelledSeries.get(point.station_id) ?? [];
    list.push({ time, label, flagged: point.status === "Warning" || point.status === "Critical" });
    labelledSeries.set(point.station_id, list);
  }
  const delays = [];
  let events = 0, missed = 0;
  for (const points of labelledSeries.values()) {
    points.sort((a, b) => a.time - b.time);
    let index = 0;
    while (index < points.length) {
      if (points[index].label !== 1) { index++; continue; }
      const start = points[index].time;
      while (index < points.length && points[index].label === 1) index++;
      events++;
      const detection = points.find((point) => point.flagged && point.time >= start && point.time <= start + 24 * 3600_000);
      if (detection) delays.push((detection.time - start) / 3600_000);
      else missed++;
    }
  }
  const sortedDelays = [...delays].sort((a, b) => a - b);
  const medianDelay = sortedDelays.length
    ? (sortedDelays[Math.floor((sortedDelays.length - 1) / 2)] + sortedDelays[Math.floor(sortedDelays.length / 2)]) / 2
    : null;
  const hourly = new Map();
  const byStation = new Map();
  for (const point of report.series) {
    const time = Date.parse(point.timestamp);
    if (!Number.isFinite(time)) continue;
    const timestamps = byStation.get(point.station_id) ?? [];
    timestamps.push(time); byStation.set(point.station_id, timestamps);
    if (point.anomaly_score === null) continue;
    const hour = new Date(time).getUTCHours();
    const group = hourly.get(hour) ?? { hour_utc: hour, scored: 0, flagged: 0 };
    group.scored++;
    if (point.status === "Warning" || point.status === "Critical") group.flagged++;
    hourly.set(hour, group);
  }
  const gaps = [];
  for (const timestamps of byStation.values()) {
    timestamps.sort((a, b) => a - b);
    for (let i = 1; i < timestamps.length; i++) if (timestamps[i] > timestamps[i - 1]) gaps.push((timestamps[i] - timestamps[i - 1]) / 3600000);
  }
  gaps.sort((a, b) => a - b);
  const medianGap = gaps.length ? (gaps[Math.floor((gaps.length - 1) / 2)] + gaps[Math.floor(gaps.length / 2)]) / 2 : null;
  const percentile = (sorted, q) => {
    const position = (sorted.length - 1) * q;
    const lower = Math.floor(position), upper = Math.ceil(position);
    return lower === upper ? sorted[lower] : sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  };
  const bootstrap = (() => {
    if (!scoredPairs.length) return null;
    let seed = 20240101;
    const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
    const values = { precision: [], recall: [], f1: [] };
    for (let iteration = 0; iteration < 500; iteration++) {
      let tp = 0, fp = 0, tn = 0, fn = 0;
      for (let index = 0; index < scoredPairs.length; index++) {
        const pair = scoredPairs[Math.floor(random() * scoredPairs.length)];
        if (pair.predicted && pair.label === 1) tp++;
        else if (pair.predicted) fp++;
        else if (pair.label === 1) fn++;
        else tn++;
      }
      if (tp + fp) values.precision.push(tp / (tp + fp));
      if (tp + fn) values.recall.push(tp / (tp + fn));
      if (2 * tp + fp + fn) values.f1.push((2 * tp) / (2 * tp + fp + fn));
    }
    const interval = (list) => {
      if (!list.length) return null;
      const sorted = [...list].sort((a, b) => a - b);
      return [Number(percentile(sorted, 0.025).toFixed(4)), Number(percentile(sorted, 0.975).toFixed(4))];
    };
    return { method: "percentile bootstrap", resamples: 500, precision: interval(values.precision), recall: interval(values.recall), f1: interval(values.f1) };
  })();
  const burdenByStation = new Map();
  for (const point of report.series) {
    if (point.anomaly_score === null) continue;
    const time = Date.parse(point.timestamp);
    if (!Number.isFinite(time)) continue;
    const entry = burdenByStation.get(point.station_id) ?? { scored: 0, flagged: 0, first: time, last: time };
    entry.scored++;
    if (point.status === "Warning" || point.status === "Critical") entry.flagged++;
    entry.first = Math.min(entry.first, time);
    entry.last = Math.max(entry.last, time);
    burdenByStation.set(point.station_id, entry);
  }
  const flagBurden = Array.from(burdenByStation, ([station_id, value]) => {
    const days = Math.max((value.last - value.first) / 3_600_000 / 24, 1 / 24);
    return { station_id, scored: value.scored, flagged: value.flagged, flags_per_week: Number(((value.flagged / days) * 7).toFixed(2)) };
  }).sort((a, b) => b.flags_per_week - a.flags_per_week);
  return {
    model_version: report.model_version ?? null,
    rows: report.rows, unique_observations: report.unique_observations, period: report.period,
    historical_summary: report.historical_summary, thresholds: report.thresholds,
    flagged_fraction_of_scored: ratio(report.historical_summary.warning + report.historical_summary.critical, report.historical_summary.scored),
    utc_hour_breakdown: Array.from(hourly.values()).sort((a, b) => a.hour_utc - b.hour_utc).map(group => ({ ...group, flagged_fraction: ratio(group.flagged, group.scored) })),
    observation_spacing_hours: { pairs: gaps.length, median: medianGap, maximum: gaps.length ? gaps[gaps.length - 1] : null },
    labeled_evaluation: scoredLabels ? { labeled_rows: labels.size, scored_labeled_rows: scoredLabels, confusion, precision: ratio(confusion.true_positive, confusion.true_positive + confusion.false_positive), recall: ratio(confusion.true_positive, confusion.true_positive + confusion.false_negative), accuracy: ratio(confusion.true_positive + confusion.true_negative, scoredLabels), false_positive_rate: ratio(confusion.false_positive, confusion.false_positive + confusion.true_negative), f1: ratio(2 * confusion.true_positive, 2 * confusion.true_positive + confusion.false_positive + confusion.false_negative), event_detection_delay: { events, detected: delays.length, missed, median_hours: medianDelay === null ? null : Number(medianDelay.toFixed(2)), max_hours: sortedDelays.length ? Number(sortedDelays[sortedDelays.length - 1].toFixed(2)) : null, window_hours: 24 }, confidence_intervals: bootstrap } : null,
    flag_burden: flagBurden,
    notes: ["Rolling evaluation scores each observation using earlier observations only; it is not an independent deployment validation.", "Flagged observations are not confirmed sensor faults.", "Hourly groups use UTC; flag frequency and gaps do not establish a cause or a sensor fault.", labelColumn ? "Metrics depend on the supplied fault labels; blank, invalid, or baseline-unscored rows are not scored." : "No fault labels were supplied; false-positive rate, precision and recall cannot be determined."]
  };
}

export async function analyzeIsolated(csv) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "skyguard-historical-eval-"));
  let child;
  try {
    const probe = createServer(); await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve)); const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
    const base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [path.resolve("node_modules/tsx/dist/cli.mjs"), "backend/index.ts"], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), DATABASE_URL: "", SKYGUARD_DATA_DIR: root, SKYGUARD_USERS_FILE: path.join(root, "users.json"), SKYGUARD_SOURCE_MODE: "replay", SKYGUARD_BACKGROUND_INGESTION: "0", SKYGUARD_EMAIL_ENABLED: "0" }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "", code = ""; child.stdout.on("data", chunk => { output += String(chunk); code = output.match(/setup code: ([a-f0-9]{36})/)?.[1] ?? code; }); child.stderr.on("data", () => {});
    let ready = false;
    for (let i = 0; i < 100; i++) { try { ready = (await fetch(`${base}/api/auth/status`)).ok; } catch {} if (ready && code) break; if (child.exitCode !== null) throw Error("Evaluation backend exited."); await new Promise(resolve => setTimeout(resolve, 100)); }
    if (!ready || !code) throw Error("Evaluation backend did not start.");
    const setup = await fetch(`${base}/api/auth/setup`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "evaluation-admin", password: "isolated-evaluation-password", code }) });
    if (!setup.ok) throw Error("Could not start isolated evaluation.");
    const cookie = setup.headers.get("set-cookie").split(";")[0];
    const response = await fetch(`${base}/api/analyze`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ csv }) });
    const report = await response.json(); if (!response.ok) throw Error(report.error ?? "Analysis failed.");
    return report;
  } finally {
    if (child && child.exitCode === null) await new Promise(resolve => { child.once("exit", resolve); child.kill(); });
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function evaluate(file) {
  const csv = await fs.readFile(file, "utf8");
  const rows = parse(csv, { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true });
  const report = await analyzeIsolated(csv);
  return { dataset: path.basename(file), sha256: createHash("sha256").update(csv).digest("hex"), evaluated_at: new Date().toISOString(), ...summarizeEvaluation(report, rows) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = process.argv[2];
  if (!input) { console.error("Usage: node scripts/evaluate-detector.mjs <observations.csv> [new-report.json]"); process.exitCode = 1; }
  else evaluate(input).then(async report => {
    const output = JSON.stringify(report, null, 2) + "\n";
    if (process.argv[3]) { await fs.writeFile(process.argv[3], output, { flag: "wx" }); console.log(`Evaluation report written to ${process.argv[3]}`); }
    else process.stdout.write(output);
  }).catch(error => { console.error(`Evaluation failed: ${error.message}`); process.exitCode = 1; });
}
