import { test, expect, describe } from "vitest";
import {
  isTelemetrySnapshot,
  isTelemetryStale,
  isSimulatorSource,
  validateTimestamp,
  classifySource,
} from "../src/services/telemetryValidator";

describe("Telemetry Validator", () => {
  test("isTelemetrySnapshot - accepts valid schema 1.0 snapshot", () => {
    const validSnapshot = {
      schema_version: "1.0",
      message_type: "telemetry_snapshot",
      data_source: "simulator",
      last_message_time: new Date().toISOString(),
      mode_context: {
        selected_mode: "full_controlled",
        confirmed_mode: "full_controlled",
        autonomy_active: false,
      },
      telemetry: [
        {
          name: "rover_speed",
          value: 0.8,
          unit: "m/s",
          validity: "valid",
          timestamp: new Date().toISOString(),
          source: "simulator",
          sequence: 1,
        },
        {
          name: "battery_voltage",
          value: 12.4,
          unit: "V",
          validity: "valid",
          timestamp: new Date().toISOString(),
          source: "simulator",
          sequence: 1,
        },
      ],
    };

    expect(isTelemetrySnapshot(validSnapshot)).toBe(true);
    expect(isSimulatorSource(validSnapshot)).toBe(true);
    expect(isTelemetryStale(null)).toBe(true);
  });

  test("isTelemetrySnapshot - rejects invalid message types or versions", () => {
    expect(isTelemetrySnapshot(null)).toBe(false);
    expect(isTelemetrySnapshot(undefined)).toBe(false);
    expect(isTelemetrySnapshot("raw string")).toBe(false);
    expect(isTelemetrySnapshot({ schema_version: "2.0" })).toBe(false);
    expect(
      isTelemetrySnapshot({
        schema_version: "1.0",
        message_type: "wrong_type",
        data_source: "simulator",
        telemetry: [],
      })
    ).toBe(false);
    expect(
      isTelemetrySnapshot({
        schema_version: "1.0",
        message_type: "telemetry_snapshot",
        // missing data_source
        telemetry: [],
      })
    ).toBe(false);
  });

  test("isTelemetrySnapshot - rejects corrupted telemetry samples", () => {
    const corruptedSnapshot = {
      schema_version: "1.0",
      message_type: "telemetry_snapshot",
      data_source: "simulator",
      last_message_time: null,
      mode_context: null,
      telemetry: [
        {
          name: "bad_item",
          value: 12,
          unit: "V",
          validity: "NOT_A_VALID_VALIDITY",
          timestamp: new Date().toISOString(),
          source: "test",
          sequence: 1,
        },
      ],
    };

    expect(isTelemetrySnapshot(corruptedSnapshot)).toBe(false);
  });

  test("validateTimestamp - detects fresh, stale, and future-dated timestamps", () => {
    const now = Date.now();
    const freshIso = new Date(now - 1000).toISOString();
    const staleIso = new Date(now - 4500).toISOString();
    const futureIso = new Date(now + 10000).toISOString();

    const freshRes = validateTimestamp(freshIso, now, 3000, 2000);
    expect(freshRes.isValid).toBe(true);
    expect(freshRes.isStale).toBe(false);
    expect(freshRes.isFutureDated).toBe(false);

    const staleRes = validateTimestamp(staleIso, now, 3000, 2000);
    expect(staleRes.isValid).toBe(true);
    expect(staleRes.isStale).toBe(true);
    expect(staleRes.isFutureDated).toBe(false);

    const futureRes = validateTimestamp(futureIso, now, 3000, 2000);
    expect(futureRes.isValid).toBe(false);
    expect(futureRes.isFutureDated).toBe(true);

    const malformedRes = validateTimestamp("invalid-date-string", now);
    expect(malformedRes.isValid).toBe(false);
  });

  test("classifySource & isSimulatorSource - correctly classifies sources", () => {
    expect(classifySource("simulator", [])).toBe("SIMULATOR");
    expect(
      classifySource("unknown", [
        {
          name: "s",
          value: 1,
          unit: "v",
          validity: "valid",
          timestamp: new Date().toISOString(),
          source: "simulator",
          sequence: 1,
        },
      ])
    ).toBe("SIMULATOR");

    expect(classifySource("hardware", [])).toBe("HARDWARE");
    expect(
      classifySource("unknown", [
        {
          name: "s",
          value: 1,
          unit: "v",
          validity: "valid",
          timestamp: new Date().toISOString(),
          source: "pi5_gateway",
          sequence: 1,
        },
      ])
    ).toBe("HARDWARE");

    expect(classifySource("random_string", [])).toBe("UNKNOWN");
  });
});
