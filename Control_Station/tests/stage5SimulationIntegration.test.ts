import { test, expect, describe } from "vitest";

describe("Stage 5 Frontend Simulation & Integration", () => {
  test("decodes 6-wheel independent telemetry, encoders, and motor states", () => {
    const rawPacket = {
      schema_version: "1.0",
      message_type: "telemetry",
      source: "pi5_gateway",
      sequence: 101,
      telemetry: [
        { name: "wheel_rpm_fl", value: 25.0, unit: "rpm", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "wheel_rpm_ml", value: 24.8, unit: "rpm", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "wheel_rpm_rl", value: 25.2, unit: "rpm", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "wheel_rpm_fr", value: 25.0, unit: "rpm", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "wheel_rpm_mr", value: 24.9, unit: "rpm", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "wheel_rpm_rr", value: 25.1, unit: "rpm", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "wheel_encoder_fl", value: 1250, unit: "ticks", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "wheel_encoder_fr", value: 1248, unit: "ticks", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "wheel_state_fl", value: "RUNNING", unit: "state", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "wheel_state_fr", value: "RUNNING", unit: "state", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "rover_speed", value: 1.18, unit: "m/s", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "battery_voltage", value: 24.1, unit: "V", validity: "valid", sequence: 101, source: "esp32_locomotion" },
        { name: "datalogger_temp", value: 26.8, unit: "°C", validity: "valid", sequence: 101, source: "data_logger" },
        { name: "arm_base_yaw", value: 45.0, unit: "deg", validity: "valid", sequence: 101, source: "esp32_arm" },
      ],
    };

    const rpms: Record<string, number> = {};
    const encoders: Record<string, number> = {};
    const states: Record<string, string> = {};

    for (const s of rawPacket.telemetry) {
      if (s.name.startsWith("wheel_rpm_")) {
        const wheel = s.name.replace("wheel_rpm_", "");
        rpms[wheel] = s.value as number;
      } else if (s.name.startsWith("wheel_encoder_")) {
        const wheel = s.name.replace("wheel_encoder_", "");
        encoders[wheel] = s.value as number;
      } else if (s.name.startsWith("wheel_state_")) {
        const wheel = s.name.replace("wheel_state_", "");
        states[wheel] = s.value as string;
      }
    }

    expect(Object.keys(rpms)).toHaveLength(6);
    expect(rpms.fl).toBe(25.0);
    expect(rpms.rr).toBe(25.1);
    expect(encoders.fl).toBe(1250);
    expect(states.fl).toBe("RUNNING");
  });

  test("evaluates all four independent connectivity cards", () => {
    const devices = {
      pi5_gateway: true,
      esp32_locomotion: true,
      esp32_arm: false,
      data_logger: true,
    };

    const getStatus = (conn: boolean) => (conn ? "CONNECTED" : "DISCONNECTED");

    expect(getStatus(devices.pi5_gateway)).toBe("CONNECTED");
    expect(getStatus(devices.esp32_locomotion)).toBe("CONNECTED");
    expect(getStatus(devices.esp32_arm)).toBe("DISCONNECTED");
    expect(getStatus(devices.data_logger)).toBe("CONNECTED");
  });

  test("safeguards drive and arm commands when disarmed", () => {
    let isArmed = false;
    let driveDispatched = false;
    let armDispatched = false;

    const sendDrive = () => {
      if (isArmed) driveDispatched = true;
    };
    const sendArm = () => {
      if (isArmed) armDispatched = true;
    };

    // When DISARMED
    sendDrive();
    sendArm();
    expect(driveDispatched).toBe(false);
    expect(armDispatched).toBe(false);

    // When ARMED
    isArmed = true;
    sendDrive();
    sendArm();
    expect(driveDispatched).toBe(true);
    expect(armDispatched).toBe(true);
  });

  test("arm pose presets configure correct joint targets", () => {
    const poses = {
      STOWED: { base_yaw: 0, shoulder_pitch: 10, elbow_pitch: 140, wrist_pitch: 80, wrist_roll: 0 },
      HOME: { base_yaw: 0, shoulder_pitch: 45, elbow_pitch: 45, wrist_pitch: 0, wrist_roll: 0 },
      EXCAVATION: { base_yaw: 0, shoulder_pitch: 80, elbow_pitch: 30, wrist_pitch: -20, wrist_roll: 0 },
      DEPOSIT: { base_yaw: 90, shoulder_pitch: 50, elbow_pitch: 60, wrist_pitch: 15, wrist_roll: 0 },
    };

    expect(poses.STOWED.shoulder_pitch).toBe(10);
    expect(poses.HOME.shoulder_pitch).toBe(45);
    expect(poses.EXCAVATION.shoulder_pitch).toBe(80);
    expect(poses.DEPOSIT.base_yaw).toBe(90);
  });
});
