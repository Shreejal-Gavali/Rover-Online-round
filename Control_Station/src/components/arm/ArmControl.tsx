import React, { useState, useEffect, useRef, useCallback } from "react";
import type { DeviceConnectionStatus } from "../../types/status";
import { ArmKinematic2D } from "./ArmKinematic2D";

export type ArmAction = "EXTEND" | "RETRACT" | "STOP";

export interface ArmActuatorState {
  id: "a1" | "a2" | "a3";
  name: string;
  joint: string;
  description: string;
  action: ArmAction;
}

interface ArmControlProps {
  isArmed?: boolean;
  esp32ArmStatus?: DeviceConnectionStatus;
  activeFault?: string | null;
  keyboardActions?: Record<"a1" | "a2" | "a3", ArmAction>;
  onSendArmCommand?: (
    targets: Array<{ actuator_id: string; target_value: number; unit?: string }>
  ) => void;
}

const ACTUATOR_CONFIGS = [
  {
    id: "a1" as const,
    label: "A1 • BASE ACTUATOR",
    joint: "Shoulder / Base",
    extendKey: "U",
    retractKey: "J",
  },
  {
    id: "a2" as const,
    label: "A2 • ELBOW ACTUATOR",
    joint: "Elbow Joint",
    extendKey: "I",
    retractKey: "K",
  },
  {
    id: "a3" as const,
    label: "A3 • BUCKET ACTUATOR",
    joint: "End-Effector",
    extendKey: "O",
    retractKey: "L",
  },
];

export const ArmControl: React.FC<ArmControlProps> = ({
  isArmed = false,
  esp32ArmStatus = "DISCONNECTED",
  activeFault = null,
  keyboardActions,
  onSendArmCommand,
}) => {
  // Track live movement state for each actuator ("STOP", "EXTEND", "RETRACT")
  const [activeActions, setActiveActions] = useState<Record<string, ArmAction>>({
    a1: "STOP",
    a2: "STOP",
    a3: "STOP",
  });

  const HOLD_KEEPALIVE_MS = 150;
  const activeActionsRef = useRef(activeActions);
  const isArmedRef = useRef(isArmed);
  const onSendArmCommandRef = useRef(onSendArmCommand);

  useEffect(() => {
    activeActionsRef.current = activeActions;
    isArmedRef.current = isArmed;
    onSendArmCommandRef.current = onSendArmCommand;
  }, [activeActions, isArmed, onSendArmCommand]);

  // Per-actuator keep-alive intervals while button is held (prevents 800ms ESP32 watchdog stop)
  const holdTimersRef = useRef<Record<string, ReturnType<typeof setInterval> | null>>({
    a1: null,
    a2: null,
    a3: null,
  });

  const clearHoldTimer = useCallback((actuatorId: string) => {
    const timer = holdTimersRef.current[actuatorId];
    if (timer) {
      clearInterval(timer);
      holdTimersRef.current[actuatorId] = null;
    }
  }, []);

  const clearAllHoldTimers = useCallback(() => {
    for (const key of Object.keys(holdTimersRef.current)) {
      clearHoldTimer(key);
    }
  }, [clearHoldTimer]);

  // Send an action for a specific actuator (1.0 = EXTEND, -1.0 = RETRACT, 0.0 = STOP)
  const dispatchAction = useCallback(
    (actuatorId: string, action: ArmAction) => {
      const targetVal = action === "EXTEND" ? 1.0 : action === "RETRACT" ? -1.0 : 0.0;
      if (onSendArmCommandRef.current) {
        onSendArmCommandRef.current([
          {
            actuator_id: actuatorId,
            target_value: targetVal,
            unit: "action",
          },
        ]);
      }
    },
    []
  );

  // Stop a specific actuator
  const stopActuator = useCallback(
    (actuatorId: string) => {
      clearHoldTimer(actuatorId);
      if (activeActionsRef.current[actuatorId] !== "STOP") {
        setActiveActions((prev) => ({ ...prev, [actuatorId]: "STOP" }));
        dispatchAction(actuatorId, "STOP");
      }
    },
    [clearHoldTimer, dispatchAction]
  );

  // Global stop for all actuators
  const stopAllActuators = useCallback(() => {
    clearAllHoldTimers();
    let hadActive = false;
    for (const key of Object.keys(activeActionsRef.current)) {
      if (activeActionsRef.current[key] !== "STOP") {
        hadActive = true;
      }
    }
    clearAllHoldTimers();
    setActiveActions({ a1: "STOP", a2: "STOP", a3: "STOP" });
    if (hadActive || isArmedRef.current) {
      if (onSendArmCommandRef.current) {
        onSendArmCommandRef.current([
          { actuator_id: "a1", target_value: 0.0, unit: "action" },
          { actuator_id: "a2", target_value: 0.0, unit: "action" },
          { actuator_id: "a3", target_value: 0.0, unit: "action" },
        ]);
      }
    }
  }, [clearAllHoldTimers]);

  // Hold-to-run press handler with 150ms keep-alive heartbeat
  const handleHoldStart = (
    actuatorId: string,
    action: "EXTEND" | "RETRACT",
    e?: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (!isArmedRef.current) return;
    if (e) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Fallback if pointer capture unsupported
      }
    }
    clearHoldTimer(actuatorId);
    setActiveActions((prev) => ({ ...prev, [actuatorId]: action }));
    dispatchAction(actuatorId, action);

    holdTimersRef.current[actuatorId] = setInterval(() => {
      if (!isArmedRef.current) {
        stopActuator(actuatorId);
        return;
      }
      dispatchAction(actuatorId, action);
    }, HOLD_KEEPALIVE_MS);
  };

  // Hold-to-run release handler
  const handleHoldEnd = (actuatorId: string, e?: React.PointerEvent<HTMLButtonElement>) => {
    if (e) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Fallback
      }
    }
    stopActuator(actuatorId);
  };

  // Disarm immediately stops any active hold timers
  useEffect(() => {
    if (!isArmed) {
      clearAllHoldTimers();
      const resetTimer = window.setTimeout(() => {
        setActiveActions({ a1: "STOP", a2: "STOP", a3: "STOP" });
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }
  }, [isArmed, clearAllHoldTimers]);

  // Safety watchdogs: window blur or unmount must instantly stop all actuators
  useEffect(() => {
    const handleBlur = () => {
      stopAllActuators();
    };

    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("blur", handleBlur);
      stopAllActuators();
      clearAllHoldTimers();
    };
  }, [clearAllHoldTimers, stopAllActuators]);

  const isArmControllerConnected = esp32ArmStatus === "CONNECTED";

  return (
    <div className="workspace-panel arm-workspace">
      {/* Workspace Header */}
      <div className="workspace-header">
        <h2>ROBOTIC ARM</h2>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          {isArmed ? (
            <span
              className="pill active"
              style={{
                backgroundColor: "rgba(34, 197, 94, 0.14)",
                color: "#22c55e",
                border: "1px solid rgba(34, 197, 94, 0.45)",
              }}
            >
              ACTIVE
            </span>
          ) : (
            <span className="pill locked">DISARMED</span>
          )}
        </div>
      </div>

      <div className="arm-content">
        <ArmKinematic2D
          a1Action={keyboardActions?.a1 && keyboardActions.a1 !== "STOP" ? keyboardActions.a1 : activeActions.a1 || "STOP"}
          a2Action={keyboardActions?.a2 && keyboardActions.a2 !== "STOP" ? keyboardActions.a2 : activeActions.a2 || "STOP"}
          a3Action={keyboardActions?.a3 && keyboardActions.a3 !== "STOP" ? keyboardActions.a3 : activeActions.a3 || "STOP"}
          isConnected={isArmControllerConnected}
          hasFault={Boolean(activeFault)}
          compact
        />

        {/* 3 Independent Actuator Control Panels */}
        <div className="actuators-grid">
          {ACTUATOR_CONFIGS.map((act) => {
            const pointerAction = activeActions[act.id] || "STOP";
            const keyAction = keyboardActions?.[act.id] || "STOP";
            const currentAction = keyAction !== "STOP" ? keyAction : pointerAction;
            const isExtending = currentAction === "EXTEND";
            const isRetracting = currentAction === "RETRACT";

            return (
              <div
                key={act.id}
                className={`actuator-card ${isExtending || isRetracting ? "is-moving" : ""}`}
                style={{
                  background: "var(--bg-surface-elevated)",
                  border: isExtending
                    ? "1px solid #ffffff"
                    : isRetracting
                    ? "1px solid #d4d4d8"
                    : "1px solid var(--border-subtle)",
                  borderRadius: "8px",
                  padding: "8px 12px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                }}
              >
                {/* Header row */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "8px",
                  }}
                >
                  <div>
                    <h3
                      style={{
                        margin: 0,
                        fontSize: "15px",
                        fontWeight: 800,
                        letterSpacing: "0.7px",
                        color: "var(--text-primary)",
                      }}
                    >
                      {act.label}
                    </h3>
                  </div>

                  <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                    <span
                      className="font-mono"
                      style={{
                        fontSize: "11px",
                        fontWeight: 700,
                        padding: "3px 9px",
                        borderRadius: "4px",
                        background: isArmControllerConnected ? "rgba(34, 197, 94, 0.12)" : "rgba(239, 68, 68, 0.12)",
                        color: isArmControllerConnected ? "#22c55e" : "#ef4444",
                        border: `1px solid ${isArmControllerConnected ? "rgba(34, 197, 94, 0.4)" : "rgba(239, 68, 68, 0.4)"}`,
                      }}
                    >
                      {isArmControllerConnected ? "READY" : "OFFLINE"}
                    </span>

                    {activeFault && (
                      <span
                        className="font-mono"
                        style={{
                          fontSize: "9.5px",
                          fontWeight: 600,
                          padding: "2px 7px",
                          borderRadius: "4px",
                          background: "rgba(239, 68, 68, 0.12)",
                          color: "#f87171",
                          border: "1px solid rgba(239, 68, 68, 0.35)",
                        }}
                      >
                        FAULT: {activeFault}
                      </span>
                    )}
                  </div>
                </div>

                {/* Live Movement Bar */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    background: "var(--bg-card)",
                    padding: "7px 12px",
                    borderRadius: "5px",
                    border: "1px solid var(--border-subtle)",
                    fontSize: "11px",
                  }}
                >
                  <span style={{ color: "var(--text-muted)", fontSize: "11.5px", fontWeight: 700 }}>
                    STATE
                  </span>
                  <strong
                    className="font-mono"
                    style={{
                      color: isExtending
                        ? "#ffffff"
                        : isRetracting
                        ? "#d4d4d8"
                        : "var(--text-secondary)",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    <span
                      className={isExtending || isRetracting ? "live-pulse-dot" : ""}
                      style={{
                        width: "7px",
                        height: "7px",
                        borderRadius: "50%",
                        backgroundColor: isExtending
                          ? "#ffffff"
                          : isRetracting
                          ? "#d4d4d8"
                          : "#52525b",
                        display: "inline-block",
                      }}
                    />
                    {currentAction === "EXTEND"
                      ? "EXTENDING"
                      : currentAction === "RETRACT"
                      ? "RETRACTING"
                      : "IDLE"}
                  </strong>
                </div>

                {/* Hold-to-Run Operator Controls */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                  {/* EXTEND BUTTON */}
                  <button
                    type="button"
                    disabled={!isArmed}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      handleHoldStart(act.id, "EXTEND", e);
                    }}
                    onPointerUp={(e) => handleHoldEnd(act.id, e)}
                    onPointerLeave={(e) => handleHoldEnd(act.id, e)}
                    onPointerCancel={(e) => handleHoldEnd(act.id, e)}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`control-btn ${!isArmed ? "disabled" : ""}`}
                    style={{
                      background: isExtending ? "#ffffff" : "var(--bg-card)",
                      color: isExtending ? "#060607" : "#f4f4f5",
                      borderColor: isExtending ? "#ffffff" : "var(--border-medium)",
                      boxShadow: isExtending ? "0 0 12px rgba(255, 255, 255, 0.25)" : "none",
                      userSelect: "none",
                      touchAction: "none",
                      padding: "12px 12px",
                      fontSize: "14px",
                      fontWeight: 800,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "6px",
                    }}
                    title={`Hold or press '${act.extendKey}' to EXTEND actuator (stops on release)`}
                  >
                    <span>&#9650;</span>
                    <span>EXTEND [{act.extendKey}]</span>
                  </button>

                  {/* RETRACT BUTTON */}
                  <button
                    type="button"
                    disabled={!isArmed}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      handleHoldStart(act.id, "RETRACT", e);
                    }}
                    onPointerUp={(e) => handleHoldEnd(act.id, e)}
                    onPointerLeave={(e) => handleHoldEnd(act.id, e)}
                    onPointerCancel={(e) => handleHoldEnd(act.id, e)}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`control-btn ${!isArmed ? "disabled" : ""}`}
                    style={{
                      background: isRetracting ? "#d4d4d8" : "var(--bg-card)",
                      color: isRetracting ? "#060607" : "#d4d4d8",
                      borderColor: isRetracting ? "#ffffff" : "var(--border-medium)",
                      boxShadow: isRetracting ? "0 0 10px rgba(255, 255, 255, 0.2)" : "none",
                      userSelect: "none",
                      touchAction: "none",
                      padding: "12px 12px",
                      fontSize: "14px",
                      fontWeight: 800,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "6px",
                    }}
                    title={`Hold or press '${act.retractKey}' to RETRACT actuator (stops on release)`}
                  >
                    <span>&#9660;</span>
                    <span>RETRACT [{act.retractKey}]</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const ArmTab = ArmControl;
