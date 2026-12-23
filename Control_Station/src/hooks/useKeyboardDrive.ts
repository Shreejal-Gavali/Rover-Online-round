import { useEffect, useState, useCallback, useRef } from "react";
import type { EventSeverity, EventSource } from "../types/events";

export type DriveIntent = "FORWARD" | "REVERSE" | "LEFT" | "RIGHT" | "STOP";

// The rover's corner steering limit, +-90 deg (2026-12-23). The rover clamps to
// its own limit (nav_bridge.yaml max_steer_deg); there is no selector any more.
export const STEERING_LIMIT_DEG = 90;

export interface DriveMix {
  linearThrottle: number;
  angularThrottle: number;
  steeringAngleDeg: number;
  label: string;
}

export function computeSidePowers(
  intent: DriveIntent,
  linearThrottle = 0,
  angularThrottle = 0
): { left: number; right: number } {
  if (intent === "STOP" || (Math.abs(linearThrottle) < 0.01 && Math.abs(angularThrottle) < 0.01)) {
    return { left: 0, right: 0 };
  }
  if (Math.abs(linearThrottle) >= 0.05 && Math.abs(angularThrottle) >= 0.05) {
    const outer = Math.min(1, Math.abs(linearThrottle));
    // Option 2 Hybrid: front servo steers + gentle inner wheel speed (~70%) to assist arc without braking
    const inner = outer * Math.max(0.55, 1 - 0.45 * Math.min(1, Math.abs(angularThrottle)));
    const sign = linearThrottle >= 0 ? 1 : -1;
    return angularThrottle < 0
      ? { left: sign * inner, right: sign * outer }
      : { left: sign * outer, right: sign * inner };
  }
  if (Math.abs(linearThrottle) >= 0.05) {
    const p = Math.max(-1, Math.min(1, linearThrottle));
    return { left: p, right: p };
  }
  if (Math.abs(angularThrottle) >= 0.05) {
    const p = Math.min(1, Math.abs(angularThrottle));
    return angularThrottle < 0 ? { left: 0, right: p } : { left: p, right: 0 };
  }
  return { left: 0, right: 0 };
}

interface UseKeyboardDriveProps {
  isTabActive?: boolean;
  isArmed?: boolean;
  speedLimit?: number;
  steeringLimit?: number;
  onDriveIntent?: (
    intent: DriveIntent,
    throttle?: number,
    mix?: {
      linearThrottle?: number;
      angularThrottle?: number;
      steeringAngleDeg?: number;
      steeringLimitDeg?: number;
    }
  ) => void;
  onLogEvent?: (severity: EventSeverity, source: EventSource, description: string) => void;
}

const ALLOWED_KEYS = ["w", "a", "s", "d"] as const;
type DriveKey = (typeof ALLOWED_KEYS)[number];

function isTextInputElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toUpperCase();
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

export function resolveDriveCommand(
  keys: DriveKey[],
  speed: number,
  steeringLimit = STEERING_LIMIT_DEG
): { intent: DriveIntent; mix: DriveMix } {
  const hasW = keys.includes("w");
  const hasS = keys.includes("s");
  const hasA = keys.includes("a");
  const hasD = keys.includes("d");

  const linDir = hasW && !hasS ? 1 : hasS && !hasW ? -1 : 0;
  const angDir = hasD && !hasA ? 1 : hasA && !hasD ? -1 : 0;
  const steerDeg = angDir === 0 ? 0 : angDir * steeringLimit;

  if (linDir > 0 && angDir < 0) {
    return {
      intent: "FORWARD",
      mix: { linearThrottle: speed, angularThrottle: -0.65, steeringAngleDeg: steerDeg, label: `GENTLE LEFT (${steerDeg}°)` },
    };
  }
  if (linDir > 0 && angDir > 0) {
    return {
      intent: "FORWARD",
      mix: { linearThrottle: speed, angularThrottle: 0.65, steeringAngleDeg: steerDeg, label: `GENTLE RIGHT (+${steerDeg}°)` },
    };
  }
  if (linDir < 0 && angDir < 0) {
    return {
      intent: "REVERSE",
      mix: { linearThrottle: -speed, angularThrottle: -0.65, steeringAngleDeg: steerDeg, label: `REV LEFT (${steerDeg}°)` },
    };
  }
  if (linDir < 0 && angDir > 0) {
    return {
      intent: "REVERSE",
      mix: { linearThrottle: -speed, angularThrottle: 0.65, steeringAngleDeg: steerDeg, label: `REV RIGHT (+${steerDeg}°)` },
    };
  }
  if (linDir > 0) {
    return {
      intent: "FORWARD",
      mix: { linearThrottle: speed, angularThrottle: 0, steeringAngleDeg: 0, label: "FORWARD (0°)" },
    };
  }
  if (linDir < 0) {
    return {
      intent: "REVERSE",
      mix: { linearThrottle: -speed, angularThrottle: 0, steeringAngleDeg: 0, label: "REVERSE (0°)" },
    };
  }
  if (angDir < 0) {
    return {
      intent: "LEFT",
      mix: { linearThrottle: 0, angularThrottle: -speed, steeringAngleDeg: steerDeg, label: `PIVOT LEFT (${steerDeg}°)` },
    };
  }
  if (angDir > 0) {
    return {
      intent: "RIGHT",
      mix: { linearThrottle: 0, angularThrottle: speed, steeringAngleDeg: steerDeg, label: `PIVOT RIGHT (+${steerDeg}°)` },
    };
  }
  return {
    intent: "STOP",
    mix: { linearThrottle: 0, angularThrottle: 0, steeringAngleDeg: 0, label: "STOP (0°)" },
  };
}

export function useKeyboardDrive({
  isTabActive = true,
  isArmed = false,
  speedLimit = 0.8,
  steeringLimit = STEERING_LIMIT_DEG,
  onDriveIntent,
  onLogEvent,
}: UseKeyboardDriveProps = {}) {
  const [activeKeys, setActiveKeys] = useState<DriveKey[]>([]);
  const isArmedRef = useRef(isArmed);
  const speedLimitRef = useRef(speedLimit);
  const steeringLimitRef = useRef(steeringLimit);
  const onDriveIntentRef = useRef(onDriveIntent);
  const onLogEventRef = useRef(onLogEvent);

  useEffect(() => {
    isArmedRef.current = isArmed;
    speedLimitRef.current = speedLimit;
    steeringLimitRef.current = steeringLimit;
    onDriveIntentRef.current = onDriveIntent;
    onLogEventRef.current = onLogEvent;
  }, [isArmed, speedLimit, steeringLimit, onDriveIntent, onLogEvent]);

  const clearAllKeys = useCallback(() => {
    setActiveKeys((prev) => {
      if (prev.length > 0) {
        if (isArmedRef.current && onDriveIntentRef.current) {
          onDriveIntentRef.current("STOP", speedLimitRef.current, {
            linearThrottle: 0,
            angularThrottle: 0,
            steeringAngleDeg: 0,
            steeringLimitDeg: steeringLimitRef.current,
          });
        }
        return [];
      }
      return prev;
    });
  }, []);

  useEffect(() => {
    if (!isTabActive) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTextInputElement(event.target)) return;
      if (event.repeat) return;

      const key = event.key.toLowerCase();

      if (ALLOWED_KEYS.includes(key as DriveKey)) {
        event.preventDefault();

        setActiveKeys((prev) => {
          if (prev.includes(key as DriveKey)) return prev;
          const updated = [...prev, key as DriveKey];
          const spd = speedLimitRef.current;
          const steerLim = steeringLimitRef.current;
          const { intent, mix } = resolveDriveCommand(updated, spd, steerLim);

          if (isArmedRef.current && onDriveIntentRef.current) {
            onDriveIntentRef.current(intent, spd, {
              ...mix,
              steeringLimitDeg: steerLim,
            });
            onLogEventRef.current?.(
              "INFO",
              "DRIVE_INPUT",
              `Drive intent: ${mix.label} [${updated.join("+").toUpperCase()}] @ ${Math.round(spd * 100)}% (ARMED)`
            );
          } else {
            onLogEventRef.current?.("INFO", "DRIVE_INPUT", `Drive input: '${key.toUpperCase()}' (TRANSMISSION INHIBITED - DISARMED)`);
          }
          return updated;
        });
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();

      if (ALLOWED_KEYS.includes(key as DriveKey)) {
        event.preventDefault();

        setActiveKeys((prev) => {
          const updated = prev.filter((k) => k !== key);
          const spd = speedLimitRef.current;
          const steerLim = steeringLimitRef.current;
          const { intent, mix } = resolveDriveCommand(updated, spd, steerLim);
          if (isArmedRef.current && onDriveIntentRef.current) {
            onDriveIntentRef.current(intent, spd, {
              ...mix,
              steeringLimitDeg: steerLim,
            });
          }
          return updated;
        });
      }
    };

    const handleBlur = () => {
      clearAllKeys();
      onLogEventRef.current?.("INFO", "DRIVE_INPUT", "Window blur detected: cleared all active drive keys.");
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
      clearAllKeys();
    };
  }, [isTabActive, clearAllKeys]);

  // Continuous push-and-hold keep-alive transmission while keys remain held down (every 150ms)
  useEffect(() => {
    if (!isArmed || activeKeys.length === 0) return;

    const interval = setInterval(() => {
      const spd = speedLimitRef.current;
      const steerLim = steeringLimitRef.current;
      const { intent, mix } = resolveDriveCommand(activeKeys, spd, steerLim);
      if (intent !== "STOP" && isArmedRef.current && onDriveIntentRef.current) {
        onDriveIntentRef.current(intent, spd, {
          ...mix,
          steeringLimitDeg: steerLim,
        });
      }
    }, 150);

    return () => clearInterval(interval);
  }, [isArmed, activeKeys]);

  const currentResolved = resolveDriveCommand(activeKeys, speedLimit, steeringLimit);

  return {
    activeKeys,
    activeMix: currentResolved.mix,
    activeIntent: currentResolved.intent,
    clearAllKeys,
  };
}
