import { describe, expect, it } from "vitest";
import {
  BASELINE_WINDOW,
  buildProfile,
  classifyWeatherEvent,
  scoreObservation,
  spatialContext,
  type ApiStation,
  type DetectorConfig,
} from "./detector";

const config: DetectorConfig = { warning_score: 0.32, critical_score: 0.62, regional_fraction: 0.5 };
const at = (index: number) => new Date(Date.UTC(2024, 0, 1, 0, index)).toISOString();
const reading = (index: number, temperature = 25, station = "A", latitude = 13, longitude = 80) => ({
  station_id: station,
  station_name: station,
  latitude,
  longitude,
  temperature,
  humidity: 60,
  pressure: 1000,
  timestamp: at(index),
});

describe("detector profile", () => {
  it("uses the same 96-reading window for every source", () => {
    const history = Array.from({ length: 200 }, (_, index) => reading(index, 25 + Math.sin(index / 5)));
    const profile = buildProfile(history);
    expect(profile?.samples).toBe(BASELINE_WINDOW);
    expect(buildProfile(history.slice(0, 23))).toBeNull();
  });

  it("applies per-station thresholds without changing the score", () => {
    const history = Array.from({ length: 30 }, (_, index) => reading(index, 25 + (index % 2 ? 0.4 : -0.4)));
    const profile = buildProfile(history)!;
    const observation = reading(30, 31);
    const global = scoreObservation("station-api", observation, history, profile, config);
    const strict = scoreObservation("station-api", observation, history, profile, config, {
      warning_score: 0.9,
      critical_score: 0.99,
    });
    expect(strict.anomaly_score).toBe(global.anomaly_score);
    expect(global.status).toBe("Warning");
    expect(strict.status).toBe("Healthy");
    expect(strict.detector_evidence.warning_threshold).toBe(0.9);
  });

  it("records physical plausibility flags without changing the status", () => {
    const history = Array.from({ length: 30 }, (_, index) => reading(index, 25));
    const profile = buildProfile(history)!;
    const scored = scoreObservation("station-api", reading(30, 45), history, profile, config);
    expect(scored.physical_flags).toContain("rapid_temperature_change");
    expect(scored.status).toBe(scored.anomaly_score >= config.critical_score ? "Critical" : scored.anomaly_score >= config.warning_score ? "Warning" : "Healthy");
  });

  it("marks a station that disagrees with its neighbours as a local deviation", () => {
    const make = (station: string, temperature: number, latitude: number, longitude: number): ApiStation => ({
      ...scoreObservation("station-api", reading(0, temperature, station, latitude, longitude), [], null, config),
      status: temperature > 30 ? "Critical" : "Healthy",
    });
    const target = make("A", 40, 13, 80);
    const neighbours = [make("B", 25, 13.1, 80.1), make("C", 25, 13.2, 80.2), make("D", 25, 13.3, 80.3)];
    const context = spatialContext(target, [target, ...neighbours])!;
    expect(context.neighbours).toBe(3);
    expect(context.local_deviation).toBe(true);
    expect(context.residual.temperature).toBeGreaterThan(10);
    const event = classifyWeatherEvent([target, ...neighbours], { ...config, regional_fraction: 0.9 });
    expect(event.classification).toBe("localized_anomaly");
  });
});
