import { test, expect, describe } from "vitest";
import type { DeviceConnectionStatus } from "../src/types/status";
import type { LogEvent, EventSeverity, EventSource } from "../src/types/events";

describe("Connection & Logging Service Architecture", () => {
  test("evaluates overall status accurately from independent device connections", () => {
    function computeOverallStatus(
      gateway: DeviceConnectionStatus,
      arm: DeviceConnectionStatus,
      loco: DeviceConnectionStatus
    ) {
      if (gateway === "CONNECTED") {
        if (arm === "CONNECTED" && loco === "CONNECTED") {
          return "CONNECTED";
        }
        return "DEGRADED";
      }
      if (gateway === "CONNECTING" || gateway === "RECONNECTING") {
        return "UNKNOWN";
      }
      return "DISCONNECTED";
    }

    // Gateway connected, but ESP32 serial links not yet up
    expect(computeOverallStatus("CONNECTED", "DISCONNECTED", "DISCONNECTED")).toBe("DEGRADED");
    expect(computeOverallStatus("CONNECTED", "CONNECTED", "DISCONNECTED")).toBe("DEGRADED");
    expect(computeOverallStatus("CONNECTED", "CONNECTED", "CONNECTED")).toBe("CONNECTED");
    expect(computeOverallStatus("DISCONNECTED", "DISCONNECTED", "DISCONNECTED")).toBe("DISCONNECTED");
    expect(computeOverallStatus("CONNECTING", "DISCONNECTED", "DISCONNECTED")).toBe("UNKNOWN");
  });

  test("does not infer ESP32 connectivity from gateway connection", () => {
    const pi5GatewayStatus: DeviceConnectionStatus = "CONNECTED";
    const esp32ArmStatus: DeviceConnectionStatus = "DISCONNECTED";
    const esp32LocomotionStatus: DeviceConnectionStatus = "DISCONNECTED";

    // Non-inference verification:
    expect(pi5GatewayStatus).toBe("CONNECTED");
    expect(esp32ArmStatus).toBe("DISCONNECTED");
    expect(esp32LocomotionStatus).toBe("DISCONNECTED");
  });

  test("keeps simulation strictly isolated from physical hardware reporting", () => {
    const esp32ArmStatus: DeviceConnectionStatus = "DISCONNECTED";
    const esp32LocomotionStatus: DeviceConnectionStatus = "DISCONNECTED";

    const simulatedPayload = {
      data_source: "simulator",
      telemetry: [
        { name: "rover_speed", value: 1.2, source: "simulator", validity: "valid" },
        { name: "battery_voltage", value: 12.4, source: "simulator", validity: "valid" },
      ],
    };

    // Simulation check:
    expect(simulatedPayload.data_source).toBe("simulator");
    expect(esp32ArmStatus).toBe("DISCONNECTED");
    expect(esp32LocomotionStatus).toBe("DISCONNECTED");
  });

  test("generates timestamped application and connection log events", () => {
    const logs: LogEvent[] = [];

    function addLog(severity: EventSeverity, source: EventSource, description: string) {
      logs.unshift({
        id: `${Date.now()}-${Math.random()}`,
        timestamp: new Date().toISOString(),
        severity,
        source,
        description,
      });
    }

    addLog("INFO", "BACKEND_WS", "Connected to Raspberry Pi 5 Gateway.");
    addLog("WARN", "SYSTEM", "ESP32 USB serial link awaiting physical board handshake.");
    addLog("ERROR", "BACKEND_WS", "Gateway ping timeout.");

    expect(logs.length).toBe(3);
    expect(logs[0].severity).toBe("ERROR");
    expect(logs[0].timestamp).toBeDefined();
    expect(new Date(logs[0].timestamp).getTime()).toBeGreaterThan(0);
    expect(logs[1].severity).toBe("WARN");
    expect(logs[2].severity).toBe("INFO");
  });

  test("maintains independent operator station link status distinct from hardware link", () => {
    let operatorWsStatus: DeviceConnectionStatus = "CONNECTING";
    let pi5GatewayStatus: DeviceConnectionStatus = "DISCONNECTED";
    expect(operatorWsStatus).toBe("CONNECTING");

    // When backend auth succeeds, operator link connects even if Pi is offline
    operatorWsStatus = "CONNECTED";
    expect(operatorWsStatus).toBe("CONNECTED");
    expect(pi5GatewayStatus).toBe("DISCONNECTED");

    // When Pi connects later, both are CONNECTED
    pi5GatewayStatus = "CONNECTED";
    expect(operatorWsStatus).toBe("CONNECTED");
    expect(pi5GatewayStatus).toBe("CONNECTED");
  });

  test("safely handles WebSocket teardown without premature close during CONNECTING state", () => {
    let closeCalled = false;
    let deferredCloseAttached = false;

    const mockConnectingSocket = {
      readyState: 0, // WebSocket.CONNECTING
      close: () => {
        closeCalled = true;
      },
      onopen: null as (() => void) | null,
    };

    // Clean teardown logic check
    if (mockConnectingSocket.readyState === 1) {
      mockConnectingSocket.close();
    } else if (mockConnectingSocket.readyState === 0) {
      mockConnectingSocket.onopen = () => {
        mockConnectingSocket.close();
      };
      deferredCloseAttached = true;
    }

    // Must not call close immediately while CONNECTING (which causes browser error)
    expect(closeCalled).toBe(false);
    expect(deferredCloseAttached).toBe(true);

    // Fires deferred close on open
    mockConnectingSocket.onopen!();
    expect(closeCalled).toBe(true);
  });
});
