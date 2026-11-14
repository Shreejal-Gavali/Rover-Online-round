import { test, expect, describe } from "vitest";
import {
  validateSample,
  validateSnapshot,
} from "../src/services/telemetryValidator";

describe("Sequence and Validity Handling", () => {
  test("rejects duplicate and out-of-order samples per source", () => {
    const sequenceTracker = new Map<string, number>();
    const now = Date.now();

    const sample1 = {
      name: "rover_speed",
      value: 1.0,
      unit: "m/s",
      validity: "valid",
      timestamp: new Date(now).toISOString(),
      source: "pi5_gateway",
      sequence: 5,
    };

    const res1 = validateSample(sample1, sequenceTracker, undefined, now);
    expect(res1.accepted).toBe(true);
    sequenceTracker.set("pi5_gateway:rover_speed", 5);

    // Incoming sample with sequence 5 (duplicate) -> must be rejected
    const duplicateSample = {
      ...sample1,
      value: 1.5,
      sequence: 5,
    };
    const res2 = validateSample(duplicateSample, sequenceTracker, undefined, now);
    expect(res2.accepted).toBe(false);
    expect(res2.rejectionReason).toContain("duplicate or out-of-order");

    // Incoming sample with sequence 3 (out-of-order) -> must be rejected
    const olderSample = {
      ...sample1,
      value: 0.8,
      sequence: 3,
    };
    const res3 = validateSample(olderSample, sequenceTracker, undefined, now);
    expect(res3.accepted).toBe(false);
    expect(res3.rejectionReason).toContain("duplicate or out-of-order");

    // Incoming sample with sequence 6 (newer) -> must be accepted
    const newerSample = {
      ...sample1,
      value: 1.2,
      sequence: 6,
    };
    const res4 = validateSample(newerSample, sequenceTracker, undefined, now);
    expect(res4.accepted).toBe(true);
  });

  test("source-specific sequence tracking does not cross-pollute", () => {
    const sequenceTracker = new Map<string, number>();
    const now = Date.now();

    // Source A at sequence 10
    const sampleA = {
      name: "battery_voltage",
      value: 12.5,
      unit: "V",
      validity: "valid",
      timestamp: new Date(now).toISOString(),
      source: "simulator",
      sequence: 10,
    };
    const resA = validateSample(sampleA, sequenceTracker, undefined, now);
    expect(resA.accepted).toBe(true);
    sequenceTracker.set("simulator:battery_voltage", 10);

    // Source B at sequence 1 (different source) -> must NOT be rejected
    const sampleB = {
      name: "battery_voltage",
      value: 12.2,
      unit: "V",
      validity: "valid",
      timestamp: new Date(now).toISOString(),
      source: "hardware_can",
      sequence: 1,
    };
    const resB = validateSample(sampleB, sequenceTracker, undefined, now);
    expect(resB.accepted).toBe(true);
  });

  test("mixed-validity snapshot protects trusted state", () => {
    const sequenceTracker = new Map<string, number>();
    sequenceTracker.set("simulator:rover_speed", 10);
    const now = Date.now();

    const mixedSnapshot = {
      schema_version: "1.0",
      message_type: "telemetry_snapshot",
      data_source: "simulator",
      last_message_time: new Date(now).toISOString(),
      telemetry: [
        {
          name: "rover_speed",
          value: 99.0, // Should be rejected due to sequence 8 <= 10
          unit: "m/s",
          validity: "valid",
          timestamp: new Date(now).toISOString(),
          source: "simulator",
          sequence: 8,
        },
        {
          name: "battery_voltage",
          value: 12.3, // Should be accepted (sequence 1)
          unit: "V",
          validity: "valid",
          timestamp: new Date(now).toISOString(),
          source: "simulator",
          sequence: 1,
        },
      ],
    };

    const report = validateSnapshot(mixedSnapshot, sequenceTracker, undefined, now);

    expect(report.snapshotValid).toBe(true);
    expect(report.acceptedSamples.length).toBe(1);
    expect(report.acceptedSamples[0].name).toBe("battery_voltage");
    expect(report.rejectedSamples.length).toBe(1);
    expect(report.rejectedSamples[0].reason).toContain("duplicate or out-of-order");
  });

  test("rejects invalid validity enums and malformed timestamps", () => {
    const sequenceTracker = new Map<string, number>();
    const now = Date.now();

    const badValiditySample = {
      name: "temp",
      value: 25,
      unit: "C",
      validity: "TRUSTED_AND_CONFIRMED", // invalid enum
      timestamp: new Date(now).toISOString(),
      source: "sensor",
      sequence: 1,
    };
    expect(validateSample(badValiditySample, sequenceTracker).accepted).toBe(false);

    const badTimestampSample = {
      name: "temp",
      value: 25,
      unit: "C",
      validity: "valid",
      timestamp: "not-a-timestamp",
      source: "sensor",
      sequence: 1,
    };
    expect(validateSample(badTimestampSample, sequenceTracker).accepted).toBe(false);
  });
});

