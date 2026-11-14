/**
 * Telemetry schemas matching the Rover Backend v1.0 contract.
 * Verified from Backend/app/schemas/telemetry.py and Backend/app/services/state_manager.py
 */

export type RoverMode = "autonomous" | "semi_autonomous" | "full_controlled";

export type DataValidity = "valid" | "invalid" | "stale" | "unavailable";

export interface ModeContext {
  selected_mode: RoverMode | null;
  confirmed_mode: RoverMode | null;
  autonomy_active: boolean | null;
}

export interface TelemetryValue {
  name: string;
  value: number | string | boolean | null;
  unit: string | null;
  validity: DataValidity;
  timestamp: string;
  source: string;
  sequence: number;
}

export interface TelemetrySnapshot {
  schema_version: "1.0";
  message_type: "telemetry_snapshot";
  data_source: string;
  last_message_time: string | null;
  mode_context: ModeContext | null;
  telemetry: TelemetryValue[];
}

export interface SampleValidationResult {
  sample: TelemetryValue;
  accepted: boolean;
  rejectionReason?: string;
  isStale: boolean;
  isFutureDated: boolean;
}

export interface SnapshotValidationReport {
  snapshotValid: boolean;
  acceptedSamples: TelemetryValue[];
  rejectedSamples: Array<{ sample: unknown; reason: string }>;
  hasStaleSamples: boolean;
  hasFutureDatedSamples: boolean;
  sourceClassification: "HARDWARE" | "SIMULATOR" | "UNKNOWN";
}
