/**
 * Status and connectivity vocabulary for Rover Control Station.
 * Laptop Control Station communicates only with Raspberry Pi 5 Gateway.
 * Raspberry Pi 5 Gateway communicates independently with:
 * - ESP32 #1 (Arm) over USB serial
 * - ESP32 #2 (Locomotion) over USB serial
 */

export type TransportState =
  | "CONNECTED"
  | "DISCONNECTED"
  | "CONNECTING"
  | "RECONNECTING";

export type DeviceConnectionStatus =
  | "CONNECTED"
  | "DISCONNECTED"
  | "CONNECTING"
  | "RECONNECTING"
  | "STALE"
  | "UNAVAILABLE";

export type TelemetrySourceType =
  | "HARDWARE"
  | "SIMULATOR"
  | "UNKNOWN";

export type SystemStatus =
  | "CONNECTED"
  | "DISCONNECTED"
  | "STALE"
  | "INVALID"
  | "DEGRADED"
  | "UNAVAILABLE"
  | "UNKNOWN";

export type ControlAuthorityStatus = "DISABLED" | "UNAVAILABLE";

export interface DeviceConnectivity {
  pi5Gateway: DeviceConnectionStatus;
  esp32Arm: DeviceConnectionStatus;
  esp32Locomotion: DeviceConnectionStatus;
  dataLogger: DeviceConnectionStatus;
}

export interface Pi5SystemMetrics {
  cpuTemp?: number | null;
  cpuUsage?: number | null;
  ramTotalMb?: number | null;
  ramUsedMb?: number | null;
  ramAvailableMb?: number | null;
  ramPercent?: number | null;
  diskTotalGb?: number | null;
  diskUsedGb?: number | null;
  diskFreeGb?: number | null;
  diskPercent?: number | null;
  uptimeSeconds?: number | null;
  softwareHealth?: string | null;
  timestamp?: string | null;
  telemetryAgeSeconds?: number | null;
}
