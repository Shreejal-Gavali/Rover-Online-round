import { useEffect, useState, useCallback, useRef } from "react";
import type { EventSeverity, EventSource } from "../types/events";

interface UseKeyboardDriveProps {
  isTabActive?: boolean;
  isArmed?: boolean;
  onDriveIntent?: (intent: "FORWARD" | "REVERSE" | "LEFT" | "RIGHT" | "STOP") => void;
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

export function useKeyboardDrive({
  isTabActive = true,
  isArmed = false,
  onDriveIntent,
  onLogEvent,
}: UseKeyboardDriveProps = {}) {
  const [activeKeys, setActiveKeys] = useState<DriveKey[]>([]);
  const isArmedRef = useRef(isArmed);
  isArmedRef.current = isArmed;

  const onDriveIntentRef = useRef(onDriveIntent);
  onDriveIntentRef.current = onDriveIntent;

  const onLogEventRef = useRef(onLogEvent);
  onLogEventRef.current = onLogEvent;

  const resolveIntent = (keys: DriveKey[]): "FORWARD" | "REVERSE" | "LEFT" | "RIGHT" | "STOP" => {
    if (keys.includes("w")) return "FORWARD";
    if (keys.includes("s")) return "REVERSE";
    if (keys.includes("a")) return "LEFT";
    if (keys.includes("d")) return "RIGHT";
    return "STOP";
  };

  const clearAllKeys = useCallback(() => {
    setActiveKeys((prev) => {
      if (prev.length > 0) {
        if (isArmedRef.current && onDriveIntentRef.current) {
          onDriveIntentRef.current("STOP");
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
          const intent = resolveIntent(updated);

          if (isArmedRef.current && onDriveIntentRef.current) {
            onDriveIntentRef.current(intent);
            onLogEventRef.current?.("INFO", "DRIVE_INPUT", `Drive intent: ${intent} [${updated.join(",").toUpperCase()}] (ARMED • TRANSMITTED)`);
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
          const intent = resolveIntent(updated);
          if (isArmedRef.current && onDriveIntentRef.current) {
            onDriveIntentRef.current(intent);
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
    const intent = resolveIntent(activeKeys);
    if (intent === "STOP") return;

    const interval = setInterval(() => {
      if (isArmedRef.current && onDriveIntentRef.current) {
        onDriveIntentRef.current(intent);
      }
    }, 150);

    return () => clearInterval(interval);
  }, [isArmed, activeKeys]);

  return {
    activeKeys,
    clearAllKeys,
  };
}
