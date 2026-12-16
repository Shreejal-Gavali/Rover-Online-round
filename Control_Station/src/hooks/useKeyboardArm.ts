import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import type { EventSeverity, EventSource } from "../types/events";
import type { ArmAction } from "../components/arm/ArmControl";

interface ArmTargetCommand {
  actuator_id: string;
  target_value: number;
  unit?: string;
}

interface UseKeyboardArmProps {
  isTabActive?: boolean;
  isArmed?: boolean;
  onSendArmCommand?: (targets: ArmTargetCommand[]) => void;
  onLogEvent?: (severity: EventSeverity, source: EventSource, description: string) => void;
}

const KEY_TO_ACTUATOR = {
  u: { actuatorId: "a1" as const, action: "EXTEND" as const, label: "Base" },
  j: { actuatorId: "a1" as const, action: "RETRACT" as const, label: "Base" },
  i: { actuatorId: "a2" as const, action: "EXTEND" as const, label: "Elbow" },
  k: { actuatorId: "a2" as const, action: "RETRACT" as const, label: "Elbow" },
  o: { actuatorId: "a3" as const, action: "EXTEND" as const, label: "Bucket" },
  l: { actuatorId: "a3" as const, action: "RETRACT" as const, label: "Bucket" },
} as const;

export type ArmKey = keyof typeof KEY_TO_ACTUATOR;
export type ArmActuatorId = "a1" | "a2" | "a3";

const ALLOWED_ARM_KEYS = Object.keys(KEY_TO_ACTUATOR) as ArmKey[];
const ACTUATOR_IDS: ArmActuatorId[] = ["a1", "a2", "a3"];
const HOLD_KEEPALIVE_MS = 150;

function isTextInputElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toUpperCase();
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

function actionToValue(action: ArmAction): number {
  if (action === "EXTEND") return 1.0;
  if (action === "RETRACT") return -1.0;
  return 0.0;
}

function resolveActuatorActions(keys: ArmKey[]): Record<ArmActuatorId, ArmAction> {
  const actions: Record<ArmActuatorId, ArmAction> = {
    a1: "STOP",
    a2: "STOP",
    a3: "STOP",
  };

  for (const actId of ACTUATOR_IDS) {
    const extPressed = keys.some(
      (k) => KEY_TO_ACTUATOR[k].actuatorId === actId && KEY_TO_ACTUATOR[k].action === "EXTEND"
    );
    const retPressed = keys.some(
      (k) => KEY_TO_ACTUATOR[k].actuatorId === actId && KEY_TO_ACTUATOR[k].action === "RETRACT"
    );

    if (extPressed && !retPressed) actions[actId] = "EXTEND";
    else if (retPressed && !extPressed) actions[actId] = "RETRACT";
    else actions[actId] = "STOP";
  }

  return actions;
}

export function useKeyboardArm({
  isTabActive = true,
  isArmed = false,
  onSendArmCommand,
  onLogEvent,
}: UseKeyboardArmProps = {}) {
  const [activeKeys, setActiveKeys] = useState<ArmKey[]>([]);

  const isArmedRef = useRef(isArmed);
  const onSendArmCommandRef = useRef(onSendArmCommand);
  const onLogEventRef = useRef(onLogEvent);

  useEffect(() => {
    isArmedRef.current = isArmed;
    onSendArmCommandRef.current = onSendArmCommand;
    onLogEventRef.current = onLogEvent;
  }, [isArmed, onSendArmCommand, onLogEvent]);

  const dispatchTargets = useCallback((targets: ArmTargetCommand[]) => {
    if (targets.length === 0) return;
    if (isArmedRef.current && onSendArmCommandRef.current) {
      onSendArmCommandRef.current(targets);
    }
  }, []);

  const clearAllArmKeys = useCallback(() => {
    setActiveKeys((prev) => {
      if (prev.length > 0) {
        dispatchTargets(
          ACTUATOR_IDS.map((id) => ({ actuator_id: id, target_value: 0.0, unit: "action" }))
        );
        return [];
      }
      return prev;
    });
  }, [dispatchTargets]);

  useEffect(() => {
    if (!isArmed) {
      const clearTimer = window.setTimeout(() => {
        clearAllArmKeys();
      }, 0);
      return () => window.clearTimeout(clearTimer);
    }
  }, [isArmed, clearAllArmKeys]);

  useEffect(() => {
    if (!isTabActive) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTextInputElement(event.target)) return;
      if (event.repeat) return;

      const key = event.key.toLowerCase() as ArmKey;
      if (!ALLOWED_ARM_KEYS.includes(key)) return;

      event.preventDefault();
      const mapping = KEY_TO_ACTUATOR[key];

      setActiveKeys((prev) => {
        if (prev.includes(key)) return prev;
        const updated = [...prev, key];
        const nextActions = resolveActuatorActions(updated);
        const action = nextActions[mapping.actuatorId];

        if (isArmedRef.current && onSendArmCommandRef.current) {
          dispatchTargets([
            {
              actuator_id: mapping.actuatorId,
              target_value: actionToValue(action),
              unit: "action",
            },
          ]);
          onLogEventRef.current?.(
            "INFO",
            "ARM_INPUT",
            `Arm key '${key.toUpperCase()}': ${mapping.label} (${mapping.actuatorId.toUpperCase()}) -> ${action}`
          );
        } else {
          onLogEventRef.current?.(
            "INFO",
            "ARM_INPUT",
            `Arm key '${key.toUpperCase()}' (${mapping.label}) ignored — DISARMED`
          );
        }
        return updated;
      });
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase() as ArmKey;
      if (!ALLOWED_ARM_KEYS.includes(key)) return;

      event.preventDefault();
      const mapping = KEY_TO_ACTUATOR[key];

      setActiveKeys((prev) => {
        if (!prev.includes(key)) return prev;
        const updated = prev.filter((k) => k !== key);
        const nextActions = resolveActuatorActions(updated);
        const action = nextActions[mapping.actuatorId];

        dispatchTargets([
          {
            actuator_id: mapping.actuatorId,
            target_value: actionToValue(action),
            unit: "action",
          },
        ]);
        return updated;
      });
    };

    const handleBlur = () => {
      clearAllArmKeys();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
      clearAllArmKeys();
    };
  }, [isTabActive, clearAllArmKeys, dispatchTargets]);

  const keyboardActions = useMemo(() => resolveActuatorActions(activeKeys), [activeKeys]);

  // Keep-alive refresh every 150ms for held keyboard arm keys to beat 800ms ESP32 watchdog
  useEffect(() => {
    if (!isArmed || activeKeys.length === 0) return;

    const activeTargets: ArmTargetCommand[] = ACTUATOR_IDS.filter(
      (id) => keyboardActions[id] !== "STOP"
    ).map((id) => ({
      actuator_id: id,
      target_value: actionToValue(keyboardActions[id]),
      unit: "action",
    }));

    if (activeTargets.length === 0) return;

    const interval = setInterval(() => {
      dispatchTargets(activeTargets);
    }, HOLD_KEEPALIVE_MS);

    return () => clearInterval(interval);
  }, [isArmed, activeKeys, keyboardActions, dispatchTargets]);

  return {
    activeArmKeys: activeKeys,
    keyboardActions,
    clearAllArmKeys,
  };
}
