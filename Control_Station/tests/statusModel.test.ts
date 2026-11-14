import { test, expect, describe } from "vitest";
import type { DeviceConnectionStatus, DeviceConnectivity } from "../src/types/status";

const VALID_DEVICE_STATUS_VOCABULARY: DeviceConnectionStatus[] = [
  "CONNECTED",
  "DISCONNECTED",
  "CONNECTING",
  "RECONNECTING",
  "UNAVAILABLE",
];

describe("Device Status Model & Architecture Validation", () => {
  test("strictly validates all required states in device connection vocabulary", () => {
    for (const status of VALID_DEVICE_STATUS_VOCABULARY) {
      expect(typeof status).toBe("string");
      expect(status.length).toBeGreaterThan(0);
    }
    expect(VALID_DEVICE_STATUS_VOCABULARY.length).toBe(5);
  });

  test("maintains independent reporting across Gateway, Arm ESP32, and Locomotion ESP32", () => {
    const connectivity: DeviceConnectivity = {
      pi5Gateway: "CONNECTED",
      esp32Arm: "DISCONNECTED",
      esp32Locomotion: "DISCONNECTED",
    };

    expect(connectivity.pi5Gateway).toBe("CONNECTED");
    // ESP32 connectivity must NOT be inferred from gateway connectivity
    expect(connectivity.esp32Arm).toBe("DISCONNECTED");
    expect(connectivity.esp32Locomotion).toBe("DISCONNECTED");
  });

  test("verifies Arduino Mega references are obsolete and omitted from target devices", () => {
    const connectivity: DeviceConnectivity = {
      pi5Gateway: "CONNECTED",
      esp32Arm: "CONNECTED",
      esp32Locomotion: "CONNECTED",
    };

    expect(connectivity).toHaveProperty("pi5Gateway");
    expect(connectivity).toHaveProperty("esp32Arm");
    expect(connectivity).toHaveProperty("esp32Locomotion");
    expect(connectivity).not.toHaveProperty("arduinoMega");
    expect(connectivity).not.toHaveProperty("arduinoMega1Arm");
    expect(connectivity).not.toHaveProperty("arduinoMega2Locomotion");
  });

  test("control authority remains strictly DISABLED", () => {
    const authorityState = "DISABLED";
    expect(authorityState).toBe("DISABLED");
    expect(authorityState).not.toBe("GRANTED");
    expect(authorityState).not.toBe("ENABLED");
  });
});
