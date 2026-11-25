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
        if (isArmedRef.current && onDriveIntent) {
          onDriveIntent("STOP");
        }
        return [];
      }
      return prev;
    });
  }, [onDriveIntent]);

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

          if (isArmedRef.current && onDriveIntent) {
            onDriveIntent(intent);
            onLogEvent?.("INFO", "DRIVE_INPUT", `Drive intent: ${intent} [${updated.join(",").toUpperCase()}] (ARMED • TRANSMITTED)`);
          } else {
            onLogEvent?.("INFO", "DRIVE_INPUT", `Drive input: '${key.toUpperCase()}' (TRANSMISSION INHIBITED - DISARMED)`);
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
          if (isArmedRef.current && onDriveIntent) {
            onDriveIntent(intent);
          }
          return updated;
        });
      }
    };

    const handleBlur = () => {
      clearAllKeys();
      onLogEvent?.("INFO", "DRIVE_INPUT", "Window blur detected: cleared all active drive keys.");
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
  }, [isTabActive, clearAllKeys, onDriveIntent, onLogEvent]);

  // Continuous keep-alive transmission while keys remain held down
  useEffect(() => {
    if (!isArmed || activeKeys.length === 0 || !onDriveIntent) return;
    const intent = resolveIntent(activeKeys);
    if (intent === "STOP") return;

    const interval = setInterval(() => {
      if (isArmedRef.current && onDriveIntent) {
        onDriveIntent(intent);
      }
    }, 200);

    return () => clearInterval(interval);
  }, [isArmed, activeKeys, onDriveIntent]);

  return {
    activeKeys,
    clearAllKeys,
  };
}
