import type {
  TelemetrySnapshot,
  TelemetryValue,
  DataValidity,
  SampleValidationResult,
  SnapshotValidationReport,
} from "../types/telemetry";
import type { TelemetrySourceType } from "../types/status";

const VALID_DATA_VALIDITIES: DataValidity[] = [
  "valid",
  "invalid",
  "stale",
  "unavailable",
];

export interface ValidationConfig {
  freshnessThresholdMs: number;
  futureSkewToleranceMs: number;
}

export const DEFAULT_VALIDATION_CONFIG: ValidationConfig = {
  freshnessThresholdMs: 3000,
  futureSkewToleranceMs: 2000,
};

/**
 * Validates a measurement timestamp:
 * 1. Must be a valid ISO-8601 string.
 * 2. Checks staleness: (now - measurementTime > freshnessThresholdMs).
 * 3. Checks future-dating: (measurementTime - now > futureSkewToleranceMs).
 */
export function validateTimestamp(
  timestampStr: unknown,
  now = Date.now(),
  thresholdMs = DEFAULT_VALIDATION_CONFIG.freshnessThresholdMs,
  futureToleranceMs = DEFAULT_VALIDATION_CONFIG.futureSkewToleranceMs
): {
  isValid: boolean;
  measurementTime: number;
  isStale: boolean;
  isFutureDated: boolean;
  reason?: string;
} {
  if (typeof timestampStr !== "string" || timestampStr.trim().length === 0) {
    return {
      isValid: false,
      measurementTime: 0,
      isStale: true,
      isFutureDated: false,
      reason: "Timestamp is missing or not a string",
    };
  }

  const measurementTime = Date.parse(timestampStr);
  if (isNaN(measurementTime)) {
    return {
      isValid: false,
      measurementTime: 0,
      isStale: true,
      isFutureDated: false,
      reason: "Timestamp is not a valid ISO date",
    };
  }

  const isFutureDated = measurementTime - now > futureToleranceMs;
  if (isFutureDated) {
    return {
      isValid: false,
      measurementTime,
      isStale: false,
      isFutureDated: true,
      reason: `Measurement timestamp is excessively future-dated (${(
        (measurementTime - now) /
        1000
      ).toFixed(1)}s ahead)`,
    };
  }

  const isStale = now - measurementTime > thresholdMs;

  return {
    isValid: true,
    measurementTime,
    isStale,
    isFutureDated: false,
    reason: isStale
      ? `Measurement is stale (${(
          (now - measurementTime) /
          1000
        ).toFixed(1)}s old)`
      : undefined,
  };
}

/**
 * Classifies telemetry source origin:
 * - HARDWARE: From verified embedded controllers / CAN gateway / Pi 5.
 * - SIMULATOR: From synthetic software simulator.
 * - UNKNOWN: Unverified or unclassified source.
 */
export function classifySource(
  dataSource: unknown,
  samples: TelemetryValue[] = []
): TelemetrySourceType {
  const ds = typeof dataSource === "string" ? dataSource.toLowerCase() : "";

  if (ds.includes("sim") || samples.some((s) => s.source.toLowerCase().includes("sim"))) {
    return "SIMULATOR";
  }

  if (
    ds.includes("hardware") ||
    ds.includes("rover") ||
    samples.some(
      (s) =>
        s.source.includes("pi5") ||
        s.source.includes("mega") ||
        s.source.includes("hardware") ||
        s.source.includes("can_bus")
    )
  ) {
    return "HARDWARE";
  }

  return "UNKNOWN";
}

/**
 * Validates a single telemetry sample against the schema v1.0,
 * its timestamp, and sequence tracking.
 *
 * Sequence validation:
 * Rejects samples where sample.sequence <= lastSequence for (source:name).
 */
export function validateSample(
  item: unknown,
  sequenceTracker: Map<string, number>,
  config = DEFAULT_VALIDATION_CONFIG,
  now = Date.now()
): SampleValidationResult {
  if (!item || typeof item !== "object") {
    return {
      sample: {} as TelemetryValue,
      accepted: false,
      rejectionReason: "Sample is not an object",
      isStale: true,
      isFutureDated: false,
    };
  }

  const t = item as Record<string, unknown>;

  // Structural checks
  if (typeof t.name !== "string" || t.name.length === 0) {
    return {
      sample: {} as TelemetryValue,
      accepted: false,
      rejectionReason: "Field 'name' is missing or empty",
      isStale: true,
      isFutureDated: false,
    };
  }

  const hasValidValue =
    typeof t.value === "number" ||
    typeof t.value === "string" ||
    typeof t.value === "boolean" ||
    t.value === null;

  if (!hasValidValue) {
    return {
      sample: {} as TelemetryValue,
      accepted: false,
      rejectionReason: `Field 'value' has invalid type: ${typeof t.value}`,
      isStale: true,
      isFutureDated: false,
    };
  }

  const hasValidUnit = t.unit === null || typeof t.unit === "string";
  if (!hasValidUnit) {
    return {
      sample: {} as TelemetryValue,
      accepted: false,
      rejectionReason: `Field 'unit' must be string or null, got: ${typeof t.unit}`,
      isStale: true,
      isFutureDated: false,
    };
  }

  if (
    typeof t.validity !== "string" ||
    !VALID_DATA_VALIDITIES.includes(t.validity as DataValidity)
  ) {
    return {
      sample: {} as TelemetryValue,
      accepted: false,
      rejectionReason: `Field 'validity' has invalid enum value: ${t.validity}`,
      isStale: true,
      isFutureDated: false,
    };
  }

  if (typeof t.source !== "string" || t.source.length === 0) {
    return {
      sample: {} as TelemetryValue,
      accepted: false,
      rejectionReason: "Field 'source' is missing or empty",
      isStale: true,
      isFutureDated: false,
    };
  }

  if (
    typeof t.sequence !== "number" ||
    !Number.isInteger(t.sequence) ||
    t.sequence < 0
  ) {
    return {
      sample: {} as TelemetryValue,
      accepted: false,
      rejectionReason: `Field 'sequence' must be non-negative integer, got: ${t.sequence}`,
      isStale: true,
      isFutureDated: false,
    };
  }

  // Validate Timestamp
  const tsValidation = validateTimestamp(
    t.timestamp,
    now,
    config.freshnessThresholdMs,
    config.futureSkewToleranceMs
  );

  if (!tsValidation.isValid) {
    return {
      sample: {} as TelemetryValue,
      accepted: false,
      rejectionReason: tsValidation.reason,
      isStale: tsValidation.isStale,
      isFutureDated: tsValidation.isFutureDated,
    };
  }

  // Sequence ordering check per (source:name)
  const key = `${t.source}:${t.name}`;
  const previousSeq = sequenceTracker.get(key);

  if (previousSeq !== undefined && t.sequence <= previousSeq) {
    return {
      sample: {} as TelemetryValue,
      accepted: false,
      rejectionReason: `Rejected duplicate or out-of-order sequence (incoming: ${t.sequence}, previous: ${previousSeq})`,
      isStale: tsValidation.isStale,
      isFutureDated: false,
    };
  }

  const sample: TelemetryValue = {
    name: t.name,
    value: t.value as number | string | boolean | null,
    unit: t.unit as string | null,
    validity: (tsValidation.isStale ? "stale" : t.validity) as DataValidity,
    timestamp: t.timestamp as string,
    source: t.source,
    sequence: t.sequence,
  };

  return {
    sample,
    accepted: true,
    isStale: tsValidation.isStale,
    isFutureDated: false,
  };
}

/**
 * Validates an entire incoming payload as a TelemetrySnapshot v1.0.
 *
 * Implements mixed-validity handling:
 * Samples are individually validated; accepted samples update trusted state,
 * while rejected samples are collected and reported without corrupting state.
 */
export function validateSnapshot(
  data: unknown,
  sequenceTracker: Map<string, number>,
  config = DEFAULT_VALIDATION_CONFIG,
  now = Date.now()
): SnapshotValidationReport {
  if (!data || typeof data !== "object") {
    return {
      snapshotValid: false,
      acceptedSamples: [],
      rejectedSamples: [{ sample: data, reason: "Payload is not an object" }],
      hasStaleSamples: false,
      hasFutureDatedSamples: false,
      sourceClassification: "UNKNOWN",
    };
  }

  const msg = data as Record<string, unknown>;

  if (
    msg.schema_version !== "1.0" ||
    msg.message_type !== "telemetry_snapshot" ||
    typeof msg.data_source !== "string" ||
    !Array.isArray(msg.telemetry)
  ) {
    return {
      snapshotValid: false,
      acceptedSamples: [],
      rejectedSamples: [
        {
          sample: data,
          reason:
            "Header validation failed: schema_version must be '1.0', message_type must be 'telemetry_snapshot', and telemetry must be an array",
        },
      ],
      hasStaleSamples: false,
      hasFutureDatedSamples: false,
      sourceClassification: "UNKNOWN",
    };
  }

  const acceptedSamples: TelemetryValue[] = [];
  const rejectedSamples: Array<{ sample: unknown; reason: string }> = [];
  let hasStale = false;
  let hasFuture = false;

  for (const item of msg.telemetry) {
    const res = validateSample(item, sequenceTracker, config, now);
    if (res.accepted) {
      acceptedSamples.push(res.sample);
      // Update sequence tracker for accepted sample
      sequenceTracker.set(`${res.sample.source}:${res.sample.name}`, res.sample.sequence);
      if (res.isStale) hasStale = true;
    } else {
      rejectedSamples.push({
        sample: item,
        reason: res.rejectionReason || "Validation failed",
      });
      if (res.isStale) hasStale = true;
      if (res.isFutureDated) hasFuture = true;
    }
  }

  const sourceClassification = classifySource(msg.data_source, acceptedSamples);

  return {
    snapshotValid: true,
    acceptedSamples,
    rejectedSamples,
    hasStaleSamples: hasStale,
    hasFutureDatedSamples: hasFuture,
    sourceClassification,
  };
}

/**
 * Backwards-compatible validator function for simple boolean check.
 */
export function isTelemetrySnapshot(data: unknown): data is TelemetrySnapshot {
  const dummyTracker = new Map<string, number>();
  const report = validateSnapshot(data, dummyTracker);
  return report.snapshotValid && report.rejectedSamples.length === 0;
}

/**
 * Checks if a message timestamp string is stale.
 */
export function isTelemetryStale(
  lastMessageTimeIso: string | null,
  freshnessThresholdMs = DEFAULT_VALIDATION_CONFIG.freshnessThresholdMs,
  now = Date.now()
): boolean {
  if (!lastMessageTimeIso) return true;
  const res = validateTimestamp(lastMessageTimeIso, now, freshnessThresholdMs);
  return !res.isValid || res.isStale;
}

/**
 * Determines whether the snapshot originated from a simulator.
 */
export function isSimulatorSource(snapshot: TelemetrySnapshot | null): boolean {
  if (!snapshot) return false;
  return classifySource(snapshot.data_source, snapshot.telemetry) === "SIMULATOR";
}
