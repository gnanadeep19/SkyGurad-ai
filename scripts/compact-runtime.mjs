// Retention and compaction for transitional JSONL storage.
// Rewrites files atomically, keeps a .bak copy, and never touches incidents.
import { promises as fs } from "node:fs";
import path from "node:path";

function argument(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const directory = path.resolve(argument("dir", "data/runtime"));
const days = Number(argument("days", "30"));
const dryRun = process.argv.includes("--dry-run");
if (!Number.isFinite(days) || days < 1 || days > 3650) {
  console.error("--days must be between 1 and 3650.");
  process.exit(1);
}
const cutoff = Date.now() - days * 86_400_000;

const files = [
  { name: "observations.jsonl", time: "timestamp", key: (row) => `${row.source}|${row.station_id}|${row.timestamp}` },
  { name: "observation-events.jsonl", time: "received_at" },
  { name: "anomaly-results.jsonl", time: "timestamp", key: (row) => `${row.source}|${row.station_id}|${row.timestamp}|${row.model_version}` },
  { name: "alerts.jsonl", time: "opened_at" },
  { name: "audit.jsonl", time: "created_at" },
];

const report = [];
for (const file of files) {
  const target = path.join(directory, file.name);
  let lines;
  try {
    lines = (await fs.readFile(target, "utf8")).split("\n").filter(Boolean);
  } catch (error) {
    if (error?.code === "ENOENT") continue;
    throw error;
  }

  const kept = [];
  const seen = new Map();
  let removed = 0;
  let unreadable = 0;
  for (const line of lines) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      unreadable++;
      kept.push(line);
      continue;
    }
    const time = Date.parse(row[file.time] ?? "");
    if (Number.isFinite(time) && time < cutoff) {
      removed++;
      continue;
    }
    if (file.key) {
      const key = file.key(row);
      if (seen.has(key)) {
        kept[seen.get(key)] = line;
        removed++;
        continue;
      }
      seen.set(key, kept.length);
    }
    kept.push(line);
  }

  report.push({ file: file.name, before: lines.length, after: kept.length, removed, unreadable });
  if (dryRun || kept.length === lines.length) continue;

  const temporary = `${target}.${process.pid}.tmp`;
  await fs.writeFile(temporary, kept.join("\n") + (kept.length ? "\n" : ""), "utf8");
  await fs.copyFile(target, `${target}.bak`).catch(() => undefined);
  await fs.rename(temporary, target);
}

console.log(JSON.stringify({ directory, days, dry_run: dryRun, cutoff: new Date(cutoff).toISOString(), files: report }, null, 2));
