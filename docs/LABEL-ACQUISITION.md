# Verified fault labels: what to obtain and how to report it

Every saved evaluation in this repository is a **flag rate**, not accuracy, because the observations have no verified sensor-fault labels. This page describes the smallest label set that would change that, and how to run it through the existing evaluation path.

## Label schema

Use one row per station observation, with the existing required columns plus:

| Column | Values | Meaning |
| --- | --- | --- |
| `fault_label` | `1` | Verified sensor fault at this observation |
| `fault_label` | `0` | Verified non-fault at this observation |
| `fault_label` | blank | Unknown |

`station_id` and a timestamp with `Z` or an explicit UTC offset are required on labelled rows. Duplicate labelled station timestamps are rejected. Blank is **unknown**, not healthy: do not fill it with `0`.

## Where labels can come from

1. **USCRN bad-sensor flags.** NOAA documents scientist-identified bad-sensor records in its USCRN ingest specification. Matching those records to compatible temperature, humidity and pressure observations requires its own validation; the repository does not treat them as labels yet.
2. **Station maintenance and calibration logs.** A documented sensor replacement or calibration failure with a start and end time is a stronger label than a model flag. Convert the maintenance window into per-observation labels and keep the source document.
3. **Operator incident outcomes.** `sensor_fault`, `weather_event` and `false_alarm` are recorded in SkyGuard, but they are operator reports, not independent verification. They can prioritise which periods to review; they should not be presented as verified labels without a second review.

Do not derive labels from detector flags or synthetic perturbations. A flag is the thing being evaluated.

## Independence rules

- Choose station-months and thresholds **before** looking at the test period.
- Keep a later period or separate stations untouched for the final report.
- Report exclusions (missing fields, baseline warm-up, duplicate timestamps) and their counts.
- If you tune on the test set, it is no longer a test set.

## Running the evaluation

```powershell
node scripts/evaluate-detector.mjs data/labelled/chennai-labels.csv reports/new-label-report.json
```

The report includes confusion counts, precision, recall, accuracy, false-positive rate, F1 and — for each run of labelled fault observations — the first flag within 24 hours and the delay in hours. A run with no flag is counted as **missed**, not as a zero-delay detection. Metrics are `null` when undefined.

For the Phase 5 comparison (simple rule, combined baseline, LSTM, autoencoder):

```powershell
node scripts/compare-phase5-models.mjs data/labelled/one-station.csv reports/new-phase5-report.json
```

Use one station per file for that script. It rejects positive labels in training and calibration.

## What to report

- The label source, review method, coverage and any uncertainty.
- Confusion counts alongside precision, recall and F1; do not report a rate without its denominator.
- False alarms per station-month, not only per reading.
- Event-level detection delay and the number of missed events.
- A comparison against the current detector on the same held-out cases.

Only after that evidence supports an improvement should a candidate run in shadow mode with a versioned model and a rollback plan.
