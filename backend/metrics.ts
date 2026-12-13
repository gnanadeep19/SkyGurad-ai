import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

type LabelValue = string | number | boolean | undefined;
type Labels = Record<string, LabelValue>;

const counters = new Map<string, number>();
const gauges = new Map<string, number>();
const startedAt = new Date().toISOString();

function labelKey(labels?: Labels) {
  if (!labels) return "";
  const entries = Object.entries(labels)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? `{${entries.map(([key, value]) => `${key}="${value}"`).join(",")}}` : "";
}

export function increment(name: string, labels?: Labels, amount = 1) {
  const key = `${name}${labelKey(labels)}`;
  counters.set(key, (counters.get(key) ?? 0) + amount);
}

export function setGauge(name: string, value: number, labels?: Labels) {
  gauges.set(`${name}${labelKey(labels)}`, value);
}

export function snapshot() {
  return {
    started_at: startedAt,
    counters: Object.fromEntries(Array.from(counters.entries()).sort(([a], [b]) => a.localeCompare(b))),
    gauges: Object.fromEntries(Array.from(gauges.entries()).sort(([a], [b]) => a.localeCompare(b))),
  };
}

/** Prometheus text exposition. Keys already carry quoted labels. */
export function prometheus() {
  const lines: string[] = [];
  for (const [key, value] of Array.from(counters.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const name = key.split("{")[0];
    lines.push(`skyguard_${name}${key.slice(name.length)} ${value}`);
  }
  for (const [key, value] of Array.from(gauges.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const name = key.split("{")[0];
    lines.push(`skyguard_${name}${key.slice(name.length)} ${value}`);
  }
  lines.push(`skyguard_uptime_seconds ${((Date.now() - Date.parse(startedAt)) / 1000).toFixed(1)}`);
  return `${lines.join("\n")}\n`;
}

/** Attach a request id, structured access log and request counters. */
export const requestMetrics: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  const started = process.hrtime.bigint();
  res.setHeader("X-Request-Id", requestId);
  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    if (!req.path.startsWith("/api")) return;
    increment("http_requests_total", { method: req.method, status: res.statusCode });
    increment("http_request_duration_ms_sum", { method: req.method }, durationMs);
    increment("http_request_duration_ms_count", { method: req.method });
    if (req.path !== "/healthz") {
      console.log(
        JSON.stringify({
          level: "info",
          msg: "http_request",
          request_id: requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          duration_ms: Number(durationMs.toFixed(1)),
        }),
      );
    }
  });
  next();
};
