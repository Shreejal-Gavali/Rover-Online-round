import React, { useState, useEffect, useRef, useCallback } from "react";
import type { DeviceConnectionStatus } from "../../types/status";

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
    label: "ACTUATOR 1 (A1) • BASE ACTUATOR",
    joint: "Base / Shoulder Joint",
    description: "Extends/retracts linear drive to change base arm angle",
    extendKey: "U",
    retractKey: "J",
  },
  {
    id: "a2" as const,
    label: "ACTUATOR 2 (A2) • ELBOW ACTUATOR",
    joint: "Elbow / Middle Joint",
    description: "Extends/retracts linear drive to change elbow joint angle",
    extendKey: "I",
    retractKey: "K",
  },
  {
    id: "a3" as const,
    label: "ACTUATOR 3 (A3) • BUCKET ACTUATOR",
    joint: "Bucket / End-Effector Joint",
    description: "Extends/retracts linear drive to change bucket angle",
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
  activeActionsRef.current = activeActions;

  const isArmedRef = useRef(isArmed);
  isArmedRef.current = isArmed;

  const onSendArmCommandRef = useRef(onSendArmCommand);
  onSendArmCommandRef.current = onSendArmCommand;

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
      setActiveActions({ a1: "STOP", a2: "STOP", a3: "STOP" });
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
        <div className="title-group">
          <span className="workspace-tag">WORKSPACE 02 • CONTROLLED MVP</span>
          <h2>ROBOTIC ARM CONTROL (3 LINEAR ACTUATORS)</h2>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          {isArmed ? (
            <span
              className="pill active"
              style={{
                backgroundColor: "#0f2719",
                color: "#3fb950",
                border: "1px solid #1e4a2d",
              }}
            >
              HOLD-TO-RUN ACTIVE
            </span>
          ) : (
            <span className="pill locked">TRANSMISSION INHIBITED (DISARMED)</span>
          )}
        </div>
      </div>

      <div className="arm-content" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
        {/* Hardware Baseline & Notice Banner */}
        <div
          style={{
            background: "var(--bg-surface-elevated)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "10px 14px",
            fontSize: "11px",
            color: "var(--text-secondary)",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ color: "var(--text-primary)" }}>
              SPECIFICATION: 3x 12V Linear Actuators • 100mm Stroke @ 7 mm/s • 3 Drivers
            </strong>
            <span
              style={{
                fontSize: "10px",
                padding: "2px 6px",
                borderRadius: "3px",
                background: "#2b2510",
                color: "#e3b341",
                border: "1px solid #594a1b",
                fontWeight: 600,
              }}
            >
              NO LIMIT SWITCHES (HOLD-TO-RUN ONLY)
            </span>
          </div>
          <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>
            Actuators lack physical limit switches. Timed stroke ~14.3s. Movement strictly requires holding
            the control button and stops immediately upon release or window focus loss.
          </span>
        </div>

        {/* 3 Independent Actuator Control Panels */}
        <div className="actuators-grid" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {ACTUATOR_CONFIGS.map((act) => {
            const pointerAction = activeActions[act.id] || "STOP";
            const keyAction = keyboardActions?.[act.id] || "STOP";
            const currentAction = keyAction !== "STOP" ? keyAction : pointerAction;
            const isExtending = currentAction === "EXTEND";
            const isRetracting = currentAction === "RETRACT";

            return (
              <div
                key={act.id}
                className="actuator-card"
                style={{
                  background: "var(--bg-surface-elevated)",
                  border: isExtending
                    ? "1px solid #1f6feb"
                    : isRetracting
                    ? "1px solid #d29922"
                    : "1px solid var(--border-subtle)",
                  borderRadius: "6px",
                  padding: "14px 16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                  transition: "border-color 0.15s ease",
                }}
              >
                {/* Header row: ID, Joint Location, Status Badges */}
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
                        fontSize: "13px",
                        fontWeight: 700,
                        letterSpacing: "0.8px",
                        color: "var(--text-primary)",
                      }}
                    >
                      {act.label}
                    </h3>
                    <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>
                      {act.joint} &bull; {act.description}
                    </span>
                  </div>

                  <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                    {/* Controller Link */}
                    <span
                      style={{
                        fontSize: "9px",
                        fontWeight: 600,
                        padding: "2px 6px",
                        borderRadius: "3px",
                        background: isArmControllerConnected ? "#0f2719" : "#2b1212",
                        color: isArmControllerConnected ? "var(--accent-green)" : "var(--accent-red)",
                        border: `1px solid ${isArmControllerConnected ? "#1e4a2d" : "#592424"}`,
                      }}
                    >
                      {isArmControllerConnected ? "LINK: READY" : "LINK: UNATTACHED"}
                    </span>

                    {/* Fault Status */}
                    <span
                      style={{
                        fontSize: "9px",
                        fontWeight: 600,
                        padding: "2px 6px",
                        borderRadius: "3px",
                        background: activeFault ? "#2b1212" : "#171b1f",
                        color: activeFault ? "var(--accent-red)" : "var(--text-secondary)",
                        border: `1px solid ${activeFault ? "#592424" : "#2b333c"}`,
                      }}
                    >
                      {activeFault ? `FAULT: ${activeFault}` : "FAULT: NONE"}
                    </span>
                  </div>
                </div>

                {/* Status Bar: Movement State & Position Notice */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    background: "var(--bg-surface)",
                    padding: "8px 12px",
                    borderRadius: "4px",
                    border: "1px solid var(--border-subtle)",
                    fontSize: "11px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ color: "var(--text-muted)", fontSize: "10px", fontWeight: 600 }}>
                      MOVEMENT STATE:
                    </span>
                    <strong
                      style={{
                        fontFamily: "var(--font-mono)",
                        color: isExtending
                          ? "var(--accent-blue)"
                          : isRetracting
                          ? "var(--accent-amber)"
                          : "var(--text-secondary)",
                        display: "flex",
                        alignItems: "center",
                        gap: "5px",
                      }}
                    >
                      <span
                        style={{
                          width: "6px",
                          height: "6px",
                          borderRadius: "50%",
                          backgroundColor: isExtending
                            ? "var(--accent-blue)"
                            : isRetracting
                            ? "var(--accent-amber)"
                            : "#484f58",
                          display: "inline-block",
                        }}
                      />
                      {currentAction === "EXTEND"
                        ? "EXTENDING (PUSHING LINKAGE)"
                        : currentAction === "RETRACT"
                        ? "RETRACTING (PULLING LINKAGE)"
                        : "STOPPED (IDLE)"}
                    </strong>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <span style={{ color: "var(--text-muted)", fontSize: "10px" }}>POSITION:</span>
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: "10px",
                        color: "var(--text-muted)",
                      }}
                    >
                      UNCALIBRATED (NO FEEDBACK)
                    </span>
                  </div>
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
                      background: isExtending ? "#1b3c66" : "var(--bg-card)",
                      color: isExtending ? "#ffffff" : "#58a6ff",
                      borderColor: isExtending ? "#388bfd" : "#1f6feb",
                      boxShadow: isExtending ? "0 0 8px rgba(56, 139, 253, 0.4)" : "none",
                      userSelect: "none",
                      touchAction: "none",
                      padding: "12px 10px",
                      fontSize: "12px",
                      fontWeight: 700,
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
                      background: isRetracting ? "#4d3800" : "var(--bg-card)",
                      color: isRetracting ? "#ffffff" : "var(--accent-amber)",
                      borderColor: isRetracting ? "var(--accent-yellow)" : "var(--accent-amber)",
                      boxShadow: isRetracting ? "0 0 8px rgba(210, 153, 34, 0.4)" : "none",
                      userSelect: "none",
                      touchAction: "none",
                      padding: "12px 10px",
                      fontSize: "12px",
                      fontWeight: 700,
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
