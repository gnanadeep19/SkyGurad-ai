# Operations: calibration, retention, sessions, TOTP and metrics

These features are additive to the prototype. None of them turns a flag into a verified sensor fault.

## Per-station threshold calibration

A single global threshold transfers poorly between stations: in the saved 2024 replays the current detector flagged 21% of Singapore July readings and 54.3% of London January readings. Calibration replaces the global thresholds with per-station score quantiles chosen from a **review budget** — how many readings an operator is willing to review.

```powershell
npm run calibrate -- --dry-run
npm run calibrate
```

- Input defaults to `data/runtime/anomaly-results.jsonl` (file storage) and can be changed with `--input=`.
- Output defaults to `data/runtime/detector-calibration.json`; override with `--output=`.
- Defaults are a 5% warning budget and a 1% critical budget; set `--warning-budget=` and `--critical-budget=`.
- A station needs at least 24 scored readings; others keep the global thresholds.
- The backend loads the file at startup (`SKYGUARD_CALIBRATION_FILE` overrides the path). Restart after calibrating.
- `GET /api/calibration` returns the loaded thresholds.

The budgets are policy, not probability. Report the resulting flag rate; do not describe it as precision or recall.

## JSONL retention and compaction

File storage reads the whole JSONL history per request, which is fine for a demo but grows without bound. Compact it periodically:

```powershell
npm run compact -- --days=30 --dry-run
npm run compact -- --days=30
```

The script filters `observations.jsonl`, `observation-events.jsonl`, `anomaly-results.jsonl`, `alerts.jsonl` and `audit.jsonl` by age, removes duplicate observation/result keys, keeps a `.bak` copy and rewrites atomically. It never touches `station-incidents.jsonl` or notification state. PostgreSQL deployments should use a database retention job instead.

## Session persistence

By default sessions live in memory and a restart signs everyone out. To survive restarts:

```text
SKYGUARD_PERSIST_SESSIONS=1
```

Sessions are stored as hashed tokens in `data/runtime/sessions.json` with mode `0600` and expire after eight hours. Disabling an account, changing its role or resetting its password still revokes its sessions. Treat the file as a credential.

## Administrator two-factor authentication

TOTP is optional and applies only to administrator sign-in:

```powershell
npm run totp:enrol -- --account=admin
```

Set the printed secret as `SKYGUARD_TOTP_SECRET` and restart. The dashboard then asks administrators for a 6-digit code; operators are unaffected. The verifier accepts one 30-second step of clock drift. Keep the secret out of source control; rotate it by enrolling again and updating the environment.

This is not a replacement for HTTPS, MFA on the host, or key management. See the threat-model notes in the README.

## Metrics and structured logs

Every API request receives an `X-Request-Id` and emits one JSON log line with method, path, status and duration. Counters cover HTTP requests, ingestion runs and station scoring outcomes; gauges cover the pending scoring queue.

```powershell
curl -b cookies.txt http://localhost:3001/api/metrics
```

`GET /api/metrics` is administrator-only and also returns notification queue counts. Counters reset when the process restarts; scrape them if you need history.

## CI

`.github/workflows/ci.yml` runs `npm run check`, `npm test` and `npm run build` on every push and pull request. `npm run lint` is the same TypeScript check used locally.

## Retention and metrics

- `GET /metrics` exposes Prometheus text metrics (request counts, duration sums, and counters). Keep it on the private network or behind the reverse proxy; it is intentionally unauthenticated for scraping.
- `npm run retention:postgres -- --days=365 --dry-run` reports rows older than the cutoff. Drop `--dry-run` to delete anomaly results, alerts, observations, and observation events in one transaction. The default retention is 365 days; the minimum is 30.
- Schedule compaction and retention with the host scheduler, for example a daily `npm run compact` and a monthly `npm run retention:postgres -- --days=365`.
- Calibration files now carry `model_version`, `config_fingerprint`, and `generated_at`. The backend ignores a calibration built for a different model version and reports `stale: true` when it is missing or older than 30 days. Use `npm run calibrate -- --csv=<file>` to derive thresholds from a CSV replay when no runtime results exist.
