import { describe, expect, it } from "vitest";
import { calibrateThresholds, parseCalibration } from "./calibration";

describe("threshold calibration", () => {
  it("derives thresholds from a review budget", () => {
    const scores = Array.from({ length: 100 }, (_, index) => (index + 1) / 100);
    const calibrated = calibrateThresholds(scores, { warning_budget: 0.1, critical_budget: 0.05 })!;
    expect(calibrated.warning_score).toBeCloseTo(0.901, 2);
    expect(calibrated.critical_score).toBeCloseTo(0.951, 2);
    expect(calibrated.flag_rate).toBeCloseTo(0.1, 2);
    expect(calibrated.samples).toBe(100);
  });

  it("refuses to calibrate without enough history", () => {
    expect(calibrateThresholds(Array.from({ length: 23 }, (_, index) => index / 100))).toBeNull();
  });

  it("ignores invalid persisted entries", () => {
    const parsed = parseCalibration({
      stations: {
        GOOD: { warning_score: 0.2, critical_score: 0.6 },
        INVERTED: { warning_score: 0.7, critical_score: 0.6 },
        OUT_OF_RANGE: { warning_score: 0.01, critical_score: 0.5 },
        MISSING: { warning_score: 0.2 },
      },
    });
    expect(Array.from(parsed.keys())).toEqual(["GOOD"]);
  });
});
