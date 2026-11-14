import { useEffect, useRef, useState, useCallback } from "react";
import type { DeviceConnectionStatus, SystemStatus } from "../types/status";
import type { LogEvent, EventSeverity, EventSource } from "../types/events";
import {
  validateSnapshot,
  DEFAULT_VALIDATION_CONFIG,
  type ValidationConfig,
} from "./telemetryValidator";

export interface NetworkConfig {
  httpBaseUrl: string;
  wsUrl: string;
  validationConfig: ValidationConfig;
}

const RECONNECT_DELAY_MS = 2500;
const CONNECTION_TIMEOUT_MS = 5000;
const MAX_LOG_EVENTS = 200;

/**
 * Resolves network and validation configuration from environment variables
 * with robust fallbacks.
 */
export function resolveNetworkConfig(): NetworkConfig {
  const httpBaseUrl =
    (typeof import.meta !== "undefined" &&
      (import.meta.env?.VITE_ROVER_BACKEND_HTTP_URL ||
        import.meta.env?.VITE_ROVER_HTTP_URL)) ||
    "http://127.0.0.1:8000";

  let wsUrl =
    (typeof import.meta !== "undefined" &&
      (import.meta.env?.VITE_ROVER_BACKEND_WS_URL ||
        import.meta.env?.VITE_ROVER_WS_URL)) ||
    "";

  if (!wsUrl) {
    try {
      const url = new URL(httpBaseUrl);
      const wsProtocol = url.protocol === "https:" ? "wss:" : "ws:";
      wsUrl = `${wsProtocol}//${url.host}/ws`;
    } catch {
      wsUrl = "ws://127.0.0.1:8000/ws";
    }
  }

  const freshnessThresholdMs = Number(
    (typeof import.meta !== "undefined" &&
      import.meta.env?.VITE_FRESHNESS_THRESHOLD_MS) ||
      DEFAULT_VALIDATION_CONFIG.freshnessThresholdMs
  );

  const futureSkewToleranceMs = Number(
    (typeof import.meta !== "undefined" &&
      import.meta.env?.VITE_FUTURE_SKEW_TOLERANCE_MS) ||
      DEFAULT_VALIDATION_CONFIG.futureSkewToleranceMs
  );

  return {
    httpBaseUrl,
    wsUrl,
    validationConfig: {
      freshnessThresholdMs: isNaN(freshnessThresholdMs)
        ? 3000
        : freshnessThresholdMs,
      futureSkewToleranceMs: isNaN(futureSkewToleranceMs)
        ? 2000
        : futureSkewToleranceMs,
    },
  };
}

export interface ConnectionAndLogServiceState {
  // Device connectivity states (strictly independent)
  pi5GatewayStatus: DeviceConnectionStatus;
  esp32ArmStatus: DeviceConnectionStatus;
  esp32LocomotionStatus: DeviceConnectionStatus;
  overallStatus: SystemStatus;

  // Timestamped logs
  events: LogEvent[];
  addEvent: (severity: EventSeverity, source: EventSource, description: string) => void;
  clearEvents: () => void;
  config: NetworkConfig;

  // Backwards compatibility aliases
  transportState?: DeviceConnectionStatus;
  backendStatus?: SystemStatus;
  lastMessageReceived?: string | null;
}

/**
 * Dedicated Connection and Logging Service.
 * Manages operator communication link to the Raspberry Pi 5 Gateway.
 * Reports independent status for:
 * 1. Raspberry Pi 5 Gateway
 * 2. ESP32 Arm (via USB Serial on Pi 5)
 * 3. ESP32 Locomotion (via USB Serial on Pi 5)
 *
 * ESP32 connectivity is NEVER inferred from Gateway connectivity.
 * Retains backend simulation validation while ensuring simulation remains isolated from hardware.
 */
export function useConnectionAndLogService(customConfig?: Partial<NetworkConfig>): ConnectionAndLogServiceState {
  const [resolvedConfig] = useState<NetworkConfig>(() => ({
    ...resolveNetworkConfig(),
    ...customConfig,
  }));

  // Independent device connection states
  const [pi5GatewayStatus, setPi5GatewayStatus] =
    useState<DeviceConnectionStatus>("CONNECTING");
  const [esp32ArmStatus, setEsp32ArmStatus] =
    useState<DeviceConnectionStatus>("DISCONNECTED");
  const [esp32LocomotionStatus, setEsp32LocomotionStatus] =
    useState<DeviceConnectionStatus>("DISCONNECTED");

  const [lastMessageReceived, setLastMessageReceived] = useState<string | null>(null);
  const [events, setEvents] = useState<LogEvent[]>([]);

  const sequenceTracker = useRef<Map<string, number>>(new Map());
  const isConnectingRef = useRef(false);
  const simLoggedRef = useRef(false);

  const addEvent = useCallback(
    (severity: EventSeverity, source: EventSource, description: string) => {
      const newEvent: LogEvent = {
        id: `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
        timestamp: new Date().toISOString(),
        severity,
        source,
        description,
      };

      setEvents((prev) => [newEvent, ...prev.slice(0, MAX_LOG_EVENTS - 1)]);
    },
    []
  );

  const clearEvents = useCallback(() => {
    setEvents([]);
  }, []);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    const { wsUrl, validationConfig } = resolvedConfig;

    const connect = () => {
      if (stopped || isConnectingRef.current) return;
      isConnectingRef.current = true;

      setPi5GatewayStatus((prev) =>
        prev === "DISCONNECTED" ? "RECONNECTING" : "CONNECTING"
      );
      addEvent("INFO", "BACKEND_WS", `Connecting to Raspberry Pi 5 Gateway at ${wsUrl}`);

      try {
        socket = new WebSocket(wsUrl);

        connectTimeoutTimer = setTimeout(() => {
          if (socket && socket.readyState !== WebSocket.OPEN) {
            addEvent(
              "WARN",
              "BACKEND_WS",
              `Gateway connection timeout (${CONNECTION_TIMEOUT_MS / 1000}s) to ${wsUrl}`
            );
            socket.close();
          }
        }, CONNECTION_TIMEOUT_MS);

        socket.onopen = () => {
          if (stopped) return;
          isConnectingRef.current = false;
          if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);

          setPi5GatewayStatus("CONNECTED");
          addEvent(
            "INFO",
            "BACKEND_WS",
            `Raspberry Pi 5 Gateway transport established (${wsUrl}).`
          );
          // Note: ESP32 states are NOT changed here; ESP32 connectivity must not be inferred from gateway.
        };

        socket.onmessage = (event: MessageEvent) => {
          if (stopped) return;

          try {
            const raw = JSON.parse(event.data);
            const now = Date.now();

            // Validate payload structure (supports simulation and hardware validation)
            const report = validateSnapshot(
              raw,
              sequenceTracker.current,
              validationConfig,
              now
            );

            setLastMessageReceived(new Date().toISOString());

            if (report.sourceClassification === "SIMULATOR") {
              if (!simLoggedRef.current) {
                simLoggedRef.current = true;
                addEvent(
                  "INFO",
                  "SYSTEM",
                  "Backend simulation data stream detected (isolated from hardware)."
                );
              }
              // Simulation must remain isolated from hardware.
              // Do NOT mark ESP32 hardware boards as connected on simulated traffic.
              return;
            }

            // Independent evaluation of physical ESP32 boards from hardware reports
            if (raw.devices && typeof raw.devices === "object") {
              if (raw.devices.esp32_arm !== undefined) {
                const armState = raw.devices.esp32_arm ? "CONNECTED" : "DISCONNECTED";
                setEsp32ArmStatus(armState);
              }
              if (raw.devices.esp32_locomotion !== undefined) {
                const locoState = raw.devices.esp32_locomotion ? "CONNECTED" : "DISCONNECTED";
                setEsp32LocomotionStatus(locoState);
              }
            } else if (Array.isArray(raw.telemetry)) {
              // Check for actual hardware samples from respective serial ports
              const armSample = raw.telemetry.find(
                (s: { source?: string; validity?: string }) =>
                  s.source === "esp32_arm" && s.validity === "valid"
              );
              if (armSample) {
                setEsp32ArmStatus("CONNECTED");
              }

              const locoSample = raw.telemetry.find(
                (s: { source?: string; validity?: string }) =>
                  (s.source === "esp32_locomotion" || s.source === "esp32_loco") &&
                  s.validity === "valid"
              );
              if (locoSample) {
                setEsp32LocomotionStatus("CONNECTED");
              }
            }
          } catch {
            addEvent("ERROR", "BACKEND_WS", "Corrupted message payload received from gateway.");
          }
        };

        socket.onerror = () => {
          if (stopped) return;
          isConnectingRef.current = false;
          addEvent("ERROR", "BACKEND_WS", "Gateway WebSocket transport error.");
        };

        socket.onclose = () => {
          if (stopped) return;
          isConnectingRef.current = false;
          if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);

          setPi5GatewayStatus("DISCONNECTED");
          // If gateway is down, communication to downstream boards through gateway is also unavailable
          setEsp32ArmStatus("DISCONNECTED");
          setEsp32LocomotionStatus("DISCONNECTED");

          addEvent(
            "WARN",
            "BACKEND_WS",
            `Gateway link disconnected. Retrying in ${RECONNECT_DELAY_MS / 1000}s...`
          );

          reconnectTimer = setTimeout(() => {
            if (!stopped) {
              connect();
            }
          }, RECONNECT_DELAY_MS);
        };
      } catch (err) {
        isConnectingRef.current = false;
        setPi5GatewayStatus("DISCONNECTED");
        setEsp32ArmStatus("DISCONNECTED");
        setEsp32LocomotionStatus("DISCONNECTED");
        addEvent("ERROR", "BACKEND_WS", `Connection creation failed: ${String(err)}`);

        reconnectTimer = setTimeout(() => {
          if (!stopped) {
            connect();
          }
        }, RECONNECT_DELAY_MS);
      }
    };

    connect();

    return () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
      }
    };
  }, [resolvedConfig, addEvent]);

  // Overall operational status
  let overallStatus: SystemStatus;
  if (pi5GatewayStatus === "CONNECTED") {
    if (esp32ArmStatus === "CONNECTED" && esp32LocomotionStatus === "CONNECTED") {
      overallStatus = "CONNECTED";
    } else {
      overallStatus = "DEGRADED"; // Gateway is reachable, but downstream controllers not yet online
    }
  } else if (pi5GatewayStatus === "CONNECTING" || pi5GatewayStatus === "RECONNECTING") {
    overallStatus = "UNKNOWN";
  } else {
    overallStatus = "DISCONNECTED";
  }

  return {
    pi5GatewayStatus,
    esp32ArmStatus,
    esp32LocomotionStatus,
    overallStatus,
    events,
    addEvent,
    clearEvents,
    config: resolvedConfig,
    transportState: pi5GatewayStatus,
    backendStatus: overallStatus,
    lastMessageReceived,
  };
}

// Backwards-compatible export
export const useRoverTelemetry = useConnectionAndLogService;
