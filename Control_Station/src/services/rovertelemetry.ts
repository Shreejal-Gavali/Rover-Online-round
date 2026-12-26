import { useEffect, useRef, useState, useCallback } from "react";
import { STEERING_LIMIT_DEG } from "../hooks/useKeyboardDrive";
import { STEER_STALE_MS, steerFromMessage, type SteerAngles } from "./steerCommanded";
import type { DeviceConnectionStatus, SystemStatus, Pi5SystemMetrics } from "../types/status";
import type { LogEvent, EventSeverity, EventSource } from "../types/events";
import {
  validateSnapshot,
  DEFAULT_VALIDATION_CONFIG,
  type ValidationConfig,
} from "./telemetryValidator";

export interface NetworkConfig {
  httpBaseUrl: string;
  wsUrl: string;
  operatorToken: string;
  validationConfig: ValidationConfig;
}

export interface RoverWheelMetrics {
  fl?: number;
  fr?: number;
  ml?: number;
  mr?: number;
  rl?: number;
  rr?: number;
}

export interface RoverWheelEncoders {
  [key: string]: number | undefined;
  fl?: number;
  fr?: number;
  ml?: number;
  mr?: number;
  rl?: number;
  rr?: number;
}

export interface RoverWheelStates {
  [key: string]: string | undefined;
  fl?: string;
  fr?: string;
  ml?: string;
  mr?: string;
  rl?: string;
  rr?: string;
}

const RECONNECT_DELAY_MS = 2500;
const CONNECTION_TIMEOUT_MS = 5000;
const MAX_LOG_EVENTS = 200;

export function resolveNetworkConfig(): NetworkConfig {
  const defaultHttpBase =
    typeof window !== "undefined" && window.location?.hostname
      ? `http://${window.location.hostname}:8000`
      : "http://127.0.0.1:8000";

  const httpBaseUrl =
    (typeof import.meta !== "undefined" &&
      (import.meta.env?.VITE_ROVER_BACKEND_HTTP_URL ||
        import.meta.env?.VITE_ROVER_HTTP_URL)) ||
    defaultHttpBase;

  let wsUrl =
    (typeof import.meta !== "undefined" &&
      (import.meta.env?.VITE_ROVER_BACKEND_WS_URL ||
        import.meta.env?.VITE_ROVER_WS_URL)) ||
    "";

  if (!wsUrl) {
    try {
      const url = new URL(httpBaseUrl);
      const wsProtocol = url.protocol === "https:" ? "wss:" : "ws:";
      wsUrl = `${wsProtocol}//${url.host}/ws/operator`;
    } catch {
      wsUrl = "ws://127.0.0.1:8000/ws/operator";
    }
  }

  const operatorToken =
    (typeof import.meta !== "undefined" &&
      import.meta.env?.VITE_OPERATOR_TOKEN) ||
    "dev-operator-secret-2026";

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
    operatorToken,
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
  // Operator WebSocket connection status to Windows Backend
  operatorWsStatus: DeviceConnectionStatus;

  // Device connectivity states (all 4 independent)
  pi5GatewayStatus: DeviceConnectionStatus;
  esp32ArmStatus: DeviceConnectionStatus;
  esp32LocomotionStatus: DeviceConnectionStatus;
  dataLoggerStatus: DeviceConnectionStatus;
  overallStatus: SystemStatus;
  pi5SystemMetrics?: Pi5SystemMetrics | null;

  // Software arming state
  armingState: "DISARMED" | "ARMED" | "FAULT_LATCHED";
  activeFault: string | null;
  operationMode: "CONTROLLED" | "AUTONOMY";
  latencyMs: number | null;

  // Live 6-wheel telemetry
  wheelRpms: RoverWheelMetrics;
  wheelEncoders: RoverWheelEncoders;
  wheelStates: RoverWheelStates;
  roverSpeed: number;
  batteryVoltage: number;
  dataLoggerReadings: {
    temp?: number;
    humidity?: number;
    pressure?: number;
  };

  // Arm joints telemetry
  armJoints: {
    baseYaw?: number;
    shoulderPitch?: number;
    elbowPitch?: number;
    wristPitch?: number;
    wristRoll?: number;
    gripper?: number;
  };

  // Rover autonomy (one-way from the Pi's mission node)
  mission: MissionStatus | null;
  confirmedMode: "CONTROLLED" | "AUTONOMY" | null; // what the rover reports; null = unknown
  // Commanded steering servo angles FL, FR, RL, RR (90 = straight); null = unknown
  steerCommandedDeg: SteerAngles | null;

  // Actions
  sendMissionCommand: (command: MissionCommand, round?: { round_s: number; round: string }) => Promise<boolean>;
  armRover: () => Promise<boolean>;
  disarmRover: () => Promise<boolean>;
  clearFault: () => Promise<boolean>;
  setOperationMode: (mode: "CONTROLLED" | "AUTONOMY") => Promise<boolean>;
  sendDriveCommand: (
    intent: "FORWARD" | "REVERSE" | "LEFT" | "RIGHT" | "STOP",
    throttle?: number,
    mix?: {
      linearThrottle?: number;
      angularThrottle?: number;
      steeringAngleDeg?: number;
      steeringLimitDeg?: number;
    }
  ) => Promise<boolean>;
  sendArmCommand: (targets: Array<{ actuator_id: string; target_value: number; unit?: string }>) => Promise<boolean>;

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

export type MissionCommand = "START" | "INHIBIT" | "DECLARE_FAILURE" | "AUTO_DIG" | "AUTO_DUMP";

export interface MissionStatus {
  state: string;               // MANUAL, ARMED, LOCALIZE, ..., DONE, FAULT
  reason: string;              // fault / done reason
  cycle: number;
  time_left_s: number | null;
  inhibited: boolean;
  reply?: string | null;       // the mission's answer to the last command
  nav_link_fault?: boolean | null;
  sensor_age_s?: Record<string, number | null>;
}

export function useConnectionAndLogService(
  customConfig?: Partial<NetworkConfig>
): ConnectionAndLogServiceState {
  const [resolvedConfig] = useState<NetworkConfig>(() => ({
    ...resolveNetworkConfig(),
    ...customConfig,
  }));

  // Operator WebSocket connection state to Windows Backend
  const [operatorWsStatus, setOperatorWsStatus] =
    useState<DeviceConnectionStatus>("CONNECTING");

  // Independent device connection states
  const [pi5GatewayStatus, setPi5GatewayStatus] =
    useState<DeviceConnectionStatus>("CONNECTING");
  const [esp32ArmStatus, setEsp32ArmStatus] =
    useState<DeviceConnectionStatus>("DISCONNECTED");
  const [esp32LocomotionStatus, setEsp32LocomotionStatus] =
    useState<DeviceConnectionStatus>("DISCONNECTED");
  const [dataLoggerStatus, setDataLoggerStatus] =
    useState<DeviceConnectionStatus>("DISCONNECTED");

  // Software Arming State
  const [armingState, setArmingState] = useState<"DISARMED" | "ARMED" | "FAULT_LATCHED">("DISARMED");
  const [activeFault, setActiveFault] = useState<string | null>(null);
  const [operationMode, setOperationModeState] = useState<"CONTROLLED" | "AUTONOMY">("CONTROLLED");
  const [mission, setMission] = useState<MissionStatus | null>(null);
  const [confirmedMode, setConfirmedMode] = useState<"CONTROLLED" | "AUTONOMY" | null>(null);
  const [steerCmd, setSteerCmd] = useState<{ deg: SteerAngles | null; atMs: number }>({ deg: null, atMs: 0 });
  const operationModeRef = useRef<"CONTROLLED" | "AUTONOMY">("CONTROLLED");
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  useEffect(() => {
    operationModeRef.current = operationMode;
  }, [operationMode]);

  // Telemetry metrics
  const [wheelRpms, setWheelRpms] = useState<RoverWheelMetrics>({});
  const [wheelEncoders, setWheelEncoders] = useState<RoverWheelEncoders>({});
  const [wheelStates, setWheelStates] = useState<RoverWheelStates>({});
  const [roverSpeed, setRoverSpeed] = useState<number>(0.0);
  const [batteryVoltage, setBatteryVoltage] = useState<number>(24.0);
  const [dataLoggerReadings, setDataLoggerReadings] = useState<{ temp?: number; humidity?: number; pressure?: number }>({});
  const [armJoints, setArmJoints] = useState<{
    baseYaw?: number;
    shoulderPitch?: number;
    elbowPitch?: number;
    wristPitch?: number;
    wristRoll?: number;
    gripper?: number;
  }>({});
  const [pi5SystemMetrics, setPi5SystemMetrics] = useState<Pi5SystemMetrics | null>(null);

  const [lastMessageReceived, setLastMessageReceived] = useState<string | null>(null);
  const [events, setEvents] = useState<LogEvent[]>([]);

  const sequenceTracker = useRef<Map<string, number>>(new Map());
  const isConnectingRef = useRef(false);
  const activeSocketRef = useRef<WebSocket | null>(null);
  const lastDriveLogKeyRef = useRef<string>("");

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

  // Poll system status from /api/v1/system/status
  const syncSystemStatus = useCallback(async () => {
    try {
      const res = await fetch(`${resolvedConfig.httpBaseUrl}/api/v1/system/status`);
      if (res.ok) {
        const data = await res.json();
        if (data.software_arming_state) {
          setArmingState(data.software_arming_state);
        }
        setActiveFault(data.active_fault || null);
      }
    } catch {
      // Backend not reached
    }
  }, [resolvedConfig.httpBaseUrl]);

  useEffect(() => {
    const initialSyncTimer = window.setTimeout(() => {
      void syncSystemStatus();
    }, 0);
    const timer = setInterval(syncSystemStatus, 3000);
    return () => {
      window.clearTimeout(initialSyncTimer);
      clearInterval(timer);
    };
  }, [syncSystemStatus]);

  // WebSocket Connection
  useEffect(() => {
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let stopped = false;

    const { wsUrl, validationConfig } = resolvedConfig;

    const connect = () => {
      if (stopped || isConnectingRef.current) return;
      isConnectingRef.current = true;

      setOperatorWsStatus((prev) =>
        prev === "DISCONNECTED" ? "RECONNECTING" : "CONNECTING"
      );
      setPi5GatewayStatus((prev) =>
        prev === "DISCONNECTED" ? "RECONNECTING" : "CONNECTING"
      );
      addEvent("INFO", "BACKEND_WS", `Connecting to Operator WebSocket at ${wsUrl}`);

      try {
        socket = new WebSocket(wsUrl);
        activeSocketRef.current = socket;

        connectTimeoutTimer = setTimeout(() => {
          if (socket && socket.readyState !== WebSocket.OPEN) {
            addEvent(
              "WARN",
              "BACKEND_WS",
              `Operator WS connection timeout (${CONNECTION_TIMEOUT_MS / 1000}s) to ${wsUrl}`
            );
            socket.close();
          }
        }, CONNECTION_TIMEOUT_MS);

        socket.onopen = () => {
          if (stopped) return;
          isConnectingRef.current = false;
          if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);

          // 1. Submit in-band authentication to /ws/operator within 5s requirement
          const authPacket = {
            type: "AUTH",
            token: resolvedConfig.operatorToken,
          };
          socket?.send(JSON.stringify(authPacket));

          // 2. Start keepalive PING heartbeat every 500ms (to prevent operator watchdog timeout)
          if (pingTimer) clearInterval(pingTimer);
          socket?.send(JSON.stringify({ type: "PING", timestamp: new Date().toISOString() }));
          pingTimer = setInterval(() => {
            if (socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: "PING", timestamp: new Date().toISOString() }));
            }
          }, 500);

          addEvent(
            "INFO",
            "BACKEND_WS",
            `Station link to Windows Backend established (${wsUrl}). In-band auth submitted.`
          );
        };

        socket.onmessage = (event: MessageEvent) => {
          if (stopped) return;

          try {
            const raw = JSON.parse(event.data);
            const now = Date.now();

            // Handle in-band auth responses & heartbeats
            if (raw.type === "AUTH_SUCCESS") {
              setOperatorWsStatus("CONNECTED");
              addEvent(
                "INFO",
                "BACKEND_WS",
                `Operator session authenticated successfully (${raw.message || "Authorized"}).`
              );
              return;
            }

            if (raw.type === "AUTH_ERROR") {
              setOperatorWsStatus("DISCONNECTED");
              addEvent(
                "ERROR",
                "BACKEND_WS",
                `Operator session auth rejected: ${raw.message || "Unauthorized"}`
              );
              return;
            }

            if (raw.type === "PONG") {
              if (raw.timestamp) {
                const sentMs = Date.parse(String(raw.timestamp));
                if (!Number.isNaN(sentMs)) {
                  setLatencyMs(Math.max(0, Math.round(Date.now() - sentMs)));
                }
              }
              return;
            }

            if (raw.type === "MODE_RESULT") {
              if (raw.success) {
                const isAuto = Boolean(raw.autonomy_active) || raw.mode === "autonomous";
                setOperationModeState(isAuto ? "AUTONOMY" : "CONTROLLED");
              } else {
                addEvent("WARN", "SAFETY", `Mode change not sent: ${raw.message || raw.error || "unknown"}`);
              }
              return;
            }

            if (raw.type === "MODE_ACK") {
              if (!raw.accepted) {
                addEvent("WARN", "SAFETY", `Rover refused ${raw.requested}: ${raw.reason}`);
              }
              return;
            }

            // Commanded steering angles, pushed by the backend when they change.
            if (raw.message_type === "steer_commanded") {
              setSteerCmd({ deg: steerFromMessage(raw), atMs: Date.now() });
              return;
            }

            if (raw.type === "MISSION_RESULT" || raw.type === "MISSION_ACK") {
              const ok = raw.type === "MISSION_RESULT" ? raw.success : raw.ok;
              addEvent(ok ? "INFO" : "WARN", "SAFETY",
                `Mission ${raw.command}: ${ok ? "sent" : "NOT sent"}${raw.message || raw.reason ? ` (${raw.message || raw.reason})` : ""}`);
              return;
            }

            validateSnapshot(
              raw,
              sequenceTracker.current,
              validationConfig,
              now
            );

            setLastMessageReceived(new Date().toISOString());

            // Operation Mode synchronization (Controlled vs Autonomy)
            if (raw.mode_context && typeof raw.mode_context === "object") {
              const mc = raw.mode_context;
              const isAuto =
                Boolean(mc.autonomy_active) ||
                mc.selected_mode === "autonomous" ||
                mc.confirmed_mode === "autonomous";
              setOperationModeState(isAuto ? "AUTONOMY" : "CONTROLLED");
              setConfirmedMode(
                mc.confirmed_mode === "autonomous" ? "AUTONOMY"
                  : mc.confirmed_mode === "full_controlled" ? "CONTROLLED" : null
              );
            }

            // Commanded steering angles also ride in every snapshot (~1 s).
            if (raw.message_type === "telemetry_snapshot" && "steer_commanded" in raw) {
              setSteerCmd({ deg: steerFromMessage(raw.steer_commanded), atMs: Date.now() });
            }

            // Mission telemetry from the rover (state, cycle, time left, faults)
            if (raw.message_type === "telemetry_snapshot") {
              const au = raw.autonomy;
              if (au && typeof au === "object" && au.mission && typeof au.mission === "object") {
                const nextState = String(au.mission.state ?? "");
                setMission((prev) => {
                  if (prev && prev.state !== nextState) {
                    addEvent(nextState === "FAULT" ? "ERROR" : "INFO", "SAFETY",
                      `Mission ${prev.state} -> ${nextState}${au.mission.reason ? `: ${au.mission.reason}` : ""}`);
                  }
                  return {
                    state: nextState,
                    reason: String(au.mission.reason ?? ""),
                    cycle: Number(au.mission.cycle ?? 0),
                    time_left_s: typeof au.mission.time_left_s === "number" ? au.mission.time_left_s : null,
                    inhibited: Boolean(au.mission.inhibited),
                    reply: au.mission.reply ?? null,
                    nav_link_fault: au.nav_link_fault ?? null,
                    sensor_age_s: au.sensor_age_s ?? undefined,
                  };
                });
              } else {
                setMission(null);
              }
            }

            // Handle Raspberry Pi 5 Gateway Link Status
            if (raw.gateway_status && typeof raw.gateway_status === "object") {
              const gw = raw.gateway_status;
              if (gw.connected) {
                if (gw.link_state === "STALE" || raw.data_source === "hardware_stale") {
                  setPi5GatewayStatus("STALE");
                } else {
                  setPi5GatewayStatus("CONNECTED");
                }
              } else {
                setPi5GatewayStatus("DISCONNECTED");
              }

              const sm = gw.system_metrics || raw.system_metrics;
              if (sm && typeof sm === "object") {
                setPi5SystemMetrics({
                  cpuTemp: sm.cpu_temp_c,
                  cpuUsage: sm.cpu_usage_percent,
                  ramTotalMb: sm.ram_total_mb,
                  ramUsedMb: sm.ram_used_mb,
                  ramAvailableMb: sm.ram_available_mb,
                  ramPercent: sm.ram_percent,
                  diskTotalGb: sm.disk_total_gb,
                  diskUsedGb: sm.disk_used_gb,
                  diskFreeGb: sm.disk_free_gb,
                  diskPercent: sm.disk_percent,
                  uptimeSeconds: sm.uptime_seconds,
                  softwareHealth: sm.software_health || "OK",
                  timestamp: sm.timestamp,
                  telemetryAgeSeconds: gw.telemetry_age_seconds,
                });
              }
            } else if (raw.devices && typeof raw.devices === "object") {
              if (raw.devices.pi5_gateway !== undefined) {
                setPi5GatewayStatus(raw.devices.pi5_gateway ? "CONNECTED" : "DISCONNECTED");
              }
              if (raw.system_metrics && typeof raw.system_metrics === "object") {
                const sm = raw.system_metrics;
                setPi5SystemMetrics({
                  cpuTemp: sm.cpu_temp_c,
                  cpuUsage: sm.cpu_usage_percent,
                  ramTotalMb: sm.ram_total_mb,
                  ramUsedMb: sm.ram_used_mb,
                  ramAvailableMb: sm.ram_available_mb,
                  ramPercent: sm.ram_percent,
                  diskTotalGb: sm.disk_total_gb,
                  diskUsedGb: sm.disk_used_gb,
                  diskFreeGb: sm.disk_free_gb,
                  diskPercent: sm.disk_percent,
                  uptimeSeconds: sm.uptime_seconds,
                  softwareHealth: sm.software_health || "OK",
                  timestamp: sm.timestamp,
                });
              }
            }

            // Real physical devices evaluation
            if (raw.devices && typeof raw.devices === "object") {
              if (raw.devices.esp32_arm !== undefined) {
                setEsp32ArmStatus(raw.devices.esp32_arm ? "CONNECTED" : "DISCONNECTED");
              }
              if (raw.devices.esp32_locomotion !== undefined) {
                setEsp32LocomotionStatus(raw.devices.esp32_locomotion ? "CONNECTED" : "DISCONNECTED");
              }
              if (raw.devices.data_logger !== undefined) {
                setDataLoggerStatus(raw.devices.data_logger ? "CONNECTED" : "DISCONNECTED");
              }
            }

            // Parse telemetry samples
            if (Array.isArray(raw.telemetry)) {
              const newRpms: RoverWheelMetrics = {};
              const newEncoders: RoverWheelEncoders = {};
              const newStates: RoverWheelStates = {};
              const newLogger: { temp?: number; humidity?: number; pressure?: number } = {};
              const newArm: Record<string, number> = {};

              for (const s of raw.telemetry) {
                if (typeof s !== "object" || !s || s.validity !== "valid") continue;

                const name: string = s.name || "";

                if (name === "esp32_locomotion_heartbeat") {
                  setEsp32LocomotionStatus("CONNECTED");
                }
                if (name === "esp32_arm_heartbeat") {
                  setEsp32ArmStatus("CONNECTED");
                }

                // Pi 5 host diagnostics fallback
                if (name === "pi5_cpu_temperature") {
                  setPi5SystemMetrics((prev) => ({ ...prev, cpuTemp: Number(s.value) }));
                } else if (name === "pi5_cpu_usage_percent") {
                  setPi5SystemMetrics((prev) => ({ ...prev, cpuUsage: Number(s.value) }));
                } else if (name === "pi5_ram_used_mb") {
                  setPi5SystemMetrics((prev) => ({ ...prev, ramUsedMb: Number(s.value) }));
                } else if (name === "pi5_ram_total_mb") {
                  setPi5SystemMetrics((prev) => ({ ...prev, ramTotalMb: Number(s.value) }));
                } else if (name === "pi5_ram_percent") {
                  setPi5SystemMetrics((prev) => ({ ...prev, ramPercent: Number(s.value) }));
                } else if (name === "pi5_disk_used_gb") {
                  setPi5SystemMetrics((prev) => ({ ...prev, diskUsedGb: Number(s.value) }));
                } else if (name === "pi5_disk_free_gb") {
                  setPi5SystemMetrics((prev) => ({ ...prev, diskFreeGb: Number(s.value) }));
                } else if (name === "pi5_disk_total_gb") {
                  setPi5SystemMetrics((prev) => ({ ...prev, diskTotalGb: Number(s.value) }));
                } else if (name === "pi5_uptime_seconds") {
                  setPi5SystemMetrics((prev) => ({ ...prev, uptimeSeconds: Number(s.value) }));
                }

                // Wheel string states
                if (typeof s.value === "string") {
                  if (name === "wheel_state_fl") newStates.fl = s.value;
                  else if (name === "wheel_state_fr") newStates.fr = s.value;
                  else if (name === "wheel_state_ml") newStates.ml = s.value;
                  else if (name === "wheel_state_mr") newStates.mr = s.value;
                  else if (name === "wheel_state_rl") newStates.rl = s.value;
                  else if (name === "wheel_state_rr") newStates.rr = s.value;
                  continue;
                }

                const val: number = typeof s.value === "number" ? s.value : parseFloat(s.value);
                if (isNaN(val)) continue;

                // 6 Wheels RPM
                if (name === "wheel_rpm_fl") newRpms.fl = val;
                else if (name === "wheel_rpm_fr") newRpms.fr = val;
                else if (name === "wheel_rpm_ml") newRpms.ml = val;
                else if (name === "wheel_rpm_mr") newRpms.mr = val;
                else if (name === "wheel_rpm_rl") newRpms.rl = val;
                else if (name === "wheel_rpm_rr") newRpms.rr = val;

                // 6 Wheels Encoders
                else if (name === "wheel_encoder_fl") newEncoders.fl = val;
                else if (name === "wheel_encoder_fr") newEncoders.fr = val;
                else if (name === "wheel_encoder_ml") newEncoders.ml = val;
                else if (name === "wheel_encoder_mr") newEncoders.mr = val;
                else if (name === "wheel_encoder_rl") newEncoders.rl = val;
                else if (name === "wheel_encoder_rr") newEncoders.rr = val;

                // Speed & Battery
                else if (name === "rover_speed") setRoverSpeed(val);
                else if (name === "battery_voltage") setBatteryVoltage(val);

                // Data Logger
                else if (name.includes("temp")) newLogger.temp = val;
                else if (name.includes("humidity")) newLogger.humidity = val;
                else if (name.includes("pressure")) newLogger.pressure = val;

                // Arm
                else if (name === "arm_base_yaw") newArm.baseYaw = val;
                else if (name === "arm_shoulder_pitch") newArm.shoulderPitch = val;
                else if (name === "arm_elbow_pitch") newArm.elbowPitch = val;
                else if (name === "arm_wrist_pitch") newArm.wristPitch = val;
                else if (name === "arm_wrist_roll") newArm.wristRoll = val;
                else if (name === "gripper_position") newArm.gripper = val;
              }

              if (Object.keys(newRpms).length > 0) {
                setWheelRpms((prev) => ({ ...prev, ...newRpms }));
              }
              if (Object.keys(newEncoders).length > 0) {
                setWheelEncoders((prev) => ({ ...prev, ...newEncoders }));
              }
              if (Object.keys(newStates).length > 0) {
                setWheelStates((prev) => ({ ...prev, ...newStates }));
              }
              if (Object.keys(newLogger).length > 0) {
                setDataLoggerReadings((prev) => ({ ...prev, ...newLogger }));
              }
              if (Object.keys(newArm).length > 0) {
                setArmJoints((prev) => ({ ...prev, ...newArm }));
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

        socket.onclose = (event: CloseEvent) => {
          activeSocketRef.current = null;
          if (stopped) return;
          setSteerCmd({ deg: null, atMs: 0 });
          isConnectingRef.current = false;
          if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);
          if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
          }

          setOperatorWsStatus("DISCONNECTED");
          setPi5GatewayStatus("DISCONNECTED");
          setEsp32ArmStatus("DISCONNECTED");
          setEsp32LocomotionStatus("DISCONNECTED");
          setDataLoggerStatus("DISCONNECTED");
          setPi5SystemMetrics(null);
          setLatencyMs(null);

          let closeReason = `code ${event.code}`;
          if (event.code === 4001) {
            closeReason = "Auth timeout (packet not received in 5s)";
          } else if (event.code === 4002) {
            closeReason = "Invalid auth payload";
          } else if (event.code === 4003) {
            closeReason = "Unauthorized (invalid operator token)";
          } else if (event.reason) {
            closeReason = event.reason;
          }

          addEvent(
            "WARN",
            "BACKEND_WS",
            `Gateway link disconnected (${closeReason}). Retrying in ${RECONNECT_DELAY_MS / 1000}s...`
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
        setDataLoggerStatus("DISCONNECTED");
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
      activeSocketRef.current = null;
      isConnectingRef.current = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        if (socket.readyState === WebSocket.OPEN) {
          socket.close(1000, "Component unmounted");
        } else if (socket.readyState === WebSocket.CONNECTING) {
          // Avoid closing in-flight handshake to eliminate browser 'closed before connection established' warning
          const pending = socket;
          pending.onopen = () => {
            try {
              pending.close(1000, "Component unmounted during handshake");
            } catch {
              // Ignore
            }
          };
        }
      }
    };
  }, [resolvedConfig, addEvent]);

  // Overall operational status
  let overallStatus: SystemStatus;
  if (pi5GatewayStatus === "CONNECTED") {
    if (esp32ArmStatus === "CONNECTED" && esp32LocomotionStatus === "CONNECTED") {
      overallStatus = "CONNECTED";
    } else {
      overallStatus = "DEGRADED";
    }
  } else if (pi5GatewayStatus === "CONNECTING" || pi5GatewayStatus === "RECONNECTING") {
    overallStatus = "UNKNOWN";
  } else {
    overallStatus = "DISCONNECTED";
  }

  // Safety Arm / Disarm Actions
  const armRover = useCallback(async (): Promise<boolean> => {
    try {
      if (activeSocketRef.current && activeSocketRef.current.readyState === WebSocket.OPEN) {
        activeSocketRef.current.send(JSON.stringify({ type: "PING", timestamp: new Date().toISOString() }));
      }
      const res = await fetch(`${resolvedConfig.httpBaseUrl}/api/v1/safety/arm`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${resolvedConfig.operatorToken}`,
          "Content-Type": "application/json",
        },
      });
      const data = await res.json();
      if (res.ok) {
        setArmingState("ARMED");
        setActiveFault(null);
        addEvent("INFO", "SAFETY", "Rover software armed: transmission enabled.");
        return true;
      } else {
        addEvent("WARN", "SAFETY", `Arm failed: ${data.detail || data.message}`);
        return false;
      }
    } catch (e) {
      addEvent("ERROR", "SAFETY", `Failed to call arm endpoint: ${e}`);
      return false;
    }
  }, [resolvedConfig, addEvent]);

  const disarmRover = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch(`${resolvedConfig.httpBaseUrl}/api/v1/safety/disarm`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${resolvedConfig.operatorToken}`,
          "Content-Type": "application/json",
        },
      });
      if (res.ok) {
        setArmingState("DISARMED");
        addEvent("INFO", "SAFETY", "Rover software disarmed: transmission inhibited.");
        return true;
      }
      return false;
    } catch (e) {
      addEvent("ERROR", "SAFETY", `Failed to call disarm endpoint: ${e}`);
      return false;
    }
  }, [resolvedConfig, addEvent]);

  const clearFault = useCallback(async (): Promise<boolean> => {
    try {
      if (activeSocketRef.current && activeSocketRef.current.readyState === WebSocket.OPEN) {
        activeSocketRef.current.send(JSON.stringify({ type: "PING", timestamp: new Date().toISOString() }));
      }
      const res = await fetch(`${resolvedConfig.httpBaseUrl}/api/v1/safety/clear-fault`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${resolvedConfig.operatorToken}`,
          "Content-Type": "application/json",
        },
      });
      if (res.ok) {
        setArmingState("DISARMED");
        setActiveFault(null);
        addEvent("INFO", "SAFETY", "Fault cleared. System in DISARMED state.");
        return true;
      }
      return false;
    } catch (e) {
      addEvent("ERROR", "SAFETY", `Failed to clear fault: ${e}`);
      return false;
    }
  }, [resolvedConfig, addEvent]);

  const setOperationMode = useCallback(
    async (mode: "CONTROLLED" | "AUTONOMY"): Promise<boolean> => {
      const backendMode = mode === "AUTONOMY" ? "autonomous" : "full_controlled";
      const ws = activeSocketRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "SET_MODE", mode: backendMode }));
          setOperationModeState(mode);
          addEvent(
            "INFO",
            "SAFETY",
            mode === "AUTONOMY"
              ? "AUTONOMY mode enabled (hands-free lock active)."
              : "CONTROLLED mode enabled (manual controls unlocked)."
          );
          return true;
        } catch {
          // Fall through to HTTP POST
        }
      }

      try {
        const res = await fetch(`${resolvedConfig.httpBaseUrl}/api/v1/safety/mode`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${resolvedConfig.operatorToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ mode: backendMode }),
        });
        if (res.ok) {
          setOperationModeState(mode);
          addEvent(
            "INFO",
            "SAFETY",
            mode === "AUTONOMY"
              ? "AUTONOMY mode enabled (hands-free lock active)."
              : "CONTROLLED mode enabled (manual controls unlocked)."
          );
          return true;
        }
        return false;
      } catch (e) {
        addEvent("ERROR", "SAFETY", `Failed to switch mode: ${e}`);
        return false;
      }
    },
    [resolvedConfig, addEvent]
  );

  // Mission commands: Start (needs autonomy mode, mission ARMED) and INHIBIT,
  // which must always get through (WebSocket first, then REST).
  const sendMissionCommand = useCallback(
    async (command: MissionCommand, round?: { round_s: number; round: string }): Promise<boolean> => {
      const body = { command, ...(round ?? {}) };
      const ws = activeSocketRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "MISSION_COMMAND", ...body }));
          addEvent("INFO", "SAFETY", `Mission ${command} requested.`);
          return true;
        } catch {
          // Fall through to HTTP POST
        }
      }
      try {
        const res = await fetch(`${resolvedConfig.httpBaseUrl}/api/v1/mission/command`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${resolvedConfig.operatorToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });
        addEvent(res.ok ? "INFO" : "WARN", "SAFETY", `Mission ${command} ${res.ok ? "sent" : "rejected"}.`);
        return res.ok;
      } catch (e) {
        addEvent("ERROR", "SAFETY", `Failed to send mission ${command}: ${e}`);
        return false;
      }
    },
    [resolvedConfig, addEvent]
  );

  // Command submission actions
  const sendDriveCommand = useCallback(
    async (
      intent: "FORWARD" | "REVERSE" | "LEFT" | "RIGHT" | "STOP",
      throttle = 0.8,
      mix?: {
        linearThrottle?: number;
        angularThrottle?: number;
        steeringAngleDeg?: number;
        steeringLimitDeg?: number;
      }
    ): Promise<boolean> => {
      if (operationModeRef.current === "AUTONOMY" && intent !== "STOP") {
        return false;
      }
      const linearThrottle =
        mix?.linearThrottle !== undefined
          ? mix.linearThrottle
          : intent === "FORWARD"
          ? throttle
          : intent === "REVERSE"
          ? -throttle
          : 0.0;
      const angularThrottle =
        mix?.angularThrottle !== undefined
          ? mix.angularThrottle
          : intent === "LEFT"
          ? -throttle
          : intent === "RIGHT"
          ? throttle
          : 0.0;
      const steeringLimitDeg = mix?.steeringLimitDeg ?? STEERING_LIMIT_DEG;
      const steeringAngleDeg =
        mix?.steeringAngleDeg !== undefined
          ? mix.steeringAngleDeg
          : Math.abs(angularThrottle) >= 0.05
          ? (angularThrottle < 0 ? -steeringLimitDeg : steeringLimitDeg)
          : 0;

      // Sent as pressed: W = FORWARD, +linear_throttle (the W/S swap is gone,
      // 2026-12-23; the rover's Mega is DIR HIGH = forward).
      const paramsPayload = {
        intent,
        linear_throttle: linearThrottle,
        angular_throttle: angularThrottle,
        speed_limit_factor: throttle,
        steering_angle_deg: steeringAngleDeg,
        steering_limit_deg: steeringLimitDeg,
      };

      const logKey = `${intent}:${linearThrottle.toFixed(2)}:${angularThrottle.toFixed(2)}:${steeringAngleDeg}`;
      const shouldLog = lastDriveLogKeyRef.current !== logKey;
      lastDriveLogKeyRef.current = logKey;

      // Low-latency path: send directly over authenticated persistent Operator WebSocket when open
      const ws = activeSocketRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(
            JSON.stringify({
              type: "DRIVE_COMMAND",
              command: {
                target: "drive",
                command_type: "HIGH_LEVEL_DRIVE",
                params: paramsPayload,
              },
            })
          );
          if (shouldLog) {
            addEvent("INFO", "DRIVE_INPUT", `Drive intent '${intent}' (steer ${steeringAngleDeg}°) sent via WS.`);
          }
          return true;
        } catch {
          // Fall through to HTTP POST fallback
        }
      }

      try {
        const res = await fetch(`${resolvedConfig.httpBaseUrl}/api/v1/commands/drive`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${resolvedConfig.operatorToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            target: "drive",
            command_type: "HIGH_LEVEL_DRIVE",
            params: paramsPayload,
          }),
        });
        if (res.ok) {
          if (shouldLog) {
            addEvent("INFO", "DRIVE_INPUT", `Drive intent '${intent}' (steer ${steeringAngleDeg}°) sent.`);
          }
          return true;
        } else {
          const err = await res.json();
          addEvent("WARN", "DRIVE_INPUT", `Drive intent rejected: ${err.detail || err.message}`);
          return false;
        }
      } catch (e) {
        addEvent("ERROR", "DRIVE_INPUT", `Failed to send drive intent: ${e}`);
        return false;
      }
    },
    [resolvedConfig, addEvent]
  );

  const sendArmCommand = useCallback(
    async (targets: Array<{ actuator_id: string; target_value: number; unit?: string }>): Promise<boolean> => {
      if (operationModeRef.current === "AUTONOMY") {
        const isAllStop = targets.every((t) => t.target_value === 0);
        if (!isAllStop) {
          return false;
        }
      }
      try {
        const res = await fetch(`${resolvedConfig.httpBaseUrl}/api/v1/commands/arm`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${resolvedConfig.operatorToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            target: "arm",
            command_type: "ARM_ACTUATE",
            targets,
          }),
        });
        if (res.ok) {
          addEvent("INFO", "ARM_INPUT", `Arm targets sent: ${targets.map(t => `${t.actuator_id}=${t.target_value}`).join(", ")}`);
          return true;
        } else {
          const err = await res.json();
          addEvent("WARN", "ARM_INPUT", `Arm command rejected: ${err.detail || err.message}`);
          return false;
        }
      } catch (e) {
        addEvent("ERROR", "ARM_INPUT", `Failed to send arm command: ${e}`);
        return false;
      }
    },
    [resolvedConfig, addEvent]
  );

  // No steering update for STEER_STALE_MS: unknown ("--"), never the old angles.
  useEffect(() => {
    const id = setInterval(() => {
      setSteerCmd((prev) =>
        prev.deg && Date.now() - prev.atMs > STEER_STALE_MS ? { deg: null, atMs: prev.atMs } : prev
      );
    }, 500);
    return () => clearInterval(id);
  }, []);

  return {
    pi5GatewayStatus,
    esp32ArmStatus,
    esp32LocomotionStatus,
    dataLoggerStatus,
    overallStatus,
    pi5SystemMetrics,
    armingState,
    activeFault,
    operationMode,
    mission,
    confirmedMode,
    steerCommandedDeg: steerCmd.deg,
    sendMissionCommand,
    latencyMs,
    wheelRpms,
    wheelEncoders,
    wheelStates,
    roverSpeed,
    batteryVoltage,
    dataLoggerReadings,
    armJoints,
    armRover,
    disarmRover,
    clearFault,
    setOperationMode,
    sendDriveCommand,
    sendArmCommand,
    events,
    addEvent,
    clearEvents,
    config: resolvedConfig,
    operatorWsStatus,
    transportState: operatorWsStatus,
    backendStatus: overallStatus,
    lastMessageReceived,
  };
}

export const useRoverTelemetry = useConnectionAndLogService;
