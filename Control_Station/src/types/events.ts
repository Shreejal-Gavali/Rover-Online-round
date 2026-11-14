export type EventSeverity = "INFO" | "WARN" | "ERROR";

export type EventSource =
  | "SYSTEM"
  | "BACKEND_WS"
  | "TELEMETRY"
  | "DRIVE_INPUT"
  | "ARM_INPUT"
  | "SAFETY";

export interface LogEvent {
  id: string;
  timestamp: string;
  severity: EventSeverity;
  source: EventSource;
  description: string;
}

