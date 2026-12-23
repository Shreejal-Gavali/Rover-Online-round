// Commanded steering servo angles from the rover: FL, FR, RL, RR in servo
// degrees, 90 = straight (pins 35, 37, 39, 41; the middle wheels do not steer).
// They are what the Pi commanded to the Mega; there is no position feedback.
// They arrive in the live WebSocket messages (steer_commanded, and every
// telemetry_snapshot); nothing here polls or recalculates them.

export type SteerAngles = [number, number, number, number];
export const STEER_CORNERS = ["FL", "FR", "RL", "RR"] as const;

// No update for this long (snapshots come every ~1 s): unknown, shown as "--".
export const STEER_STALE_MS = 3000;

export function parseSteerCommanded(value: unknown): SteerAngles | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  if (!value.every((a) => typeof a === "number" && Number.isFinite(a))) return null;
  return [value[0], value[1], value[2], value[3]];
}

/** Angles from a steer_commanded message or a snapshot's steer_commanded field. */
export function steerFromMessage(field: unknown): SteerAngles | null {
  if (!field || typeof field !== "object") return null;
  const f = field as { commanded_deg?: unknown; age_seconds?: unknown };
  if (typeof f.age_seconds === "number" && f.age_seconds * 1000 > STEER_STALE_MS) return null;
  return parseSteerCommanded(f.commanded_deg);
}

/** "155°", or "--" when unknown. */
export function formatSteerDeg(angles: SteerAngles | null | undefined, i: number): string {
  return angles ? `${Math.round(angles[i])}°` : "--";
}

/** Wheel heading in radians, + = turned left (counter-clockwise from above). */
export function steerHeadingRad(angles: SteerAngles | null | undefined, i: number): number {
  return angles ? ((angles[i] - 90) * Math.PI) / 180 : 0;
}

export function isSteering(angles: SteerAngles | null | undefined): boolean {
  return Boolean(angles && angles.some((a) => Math.abs(a - 90) >= 0.5));
}
