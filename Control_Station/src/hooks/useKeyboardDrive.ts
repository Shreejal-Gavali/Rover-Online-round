import { useEffect, useState, useCallback } from "react";
import type { EventSeverity, EventSource } from "../types/events";

interface UseKeyboardDriveProps {
  isTabActive?: boolean;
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

export function useKeyboardDrive({ isTabActive = true, onLogEvent }: UseKeyboardDriveProps = {}) {
  const [activeKeys, setActiveKeys] = useState<DriveKey[]>([]);

  const clearAllKeys = useCallback(() => {
    setActiveKeys((prev) => (prev.length > 0 ? [] : prev));
  }, []);

  useEffect(() => {
    if (!isTabActive) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      // 1. Ignore if typing in text inputs, textareas, selects, or editable elements
      if (isTextInputElement(event.target)) {
        return;
      }

      // 2. Ignore browser key-repeat events to prevent stuck states or flood
      if (event.repeat) {
        return;
      }

      const key = event.key.toLowerCase();

      if (ALLOWED_KEYS.includes(key as DriveKey)) {
        event.preventDefault();

        setActiveKeys((prev) => {
          if (prev.includes(key as DriveKey)) return prev;
          const updated = [...prev, key as DriveKey];
          onLogEvent?.(
            "INFO",
            "DRIVE_INPUT",
            `Drive input: '${key.toUpperCase()}' (transmission DISABLED)`
          );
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
          return updated;
        });
      }
    };

    // 3. Clear pressed-key state when window loses focus (preventing keys stuck down)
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
  }, [isTabActive, clearAllKeys, onLogEvent]);

  return {
    activeKeys,
    clearAllKeys,
  };
}
