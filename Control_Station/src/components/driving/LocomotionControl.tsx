import React, { useState, useRef, useEffect, useCallback } from "react";
import { RoverTopDown, type RoverWheelMetrics } from "./RoverTopDown";
import { WasdIndicator } from "./WasdIndicator";
import type { RoverWheelEncoders, RoverWheelStates } from "../../services/rovertelemetry";
import type { DeviceConnectionStatus } from "../../types/status";
import {
  computeSidePowers,
  SERVO_ANGLE_LIMITS,
  type DriveIntent,
  type DriveMix,
} from "../../hooks/useKeyboardDrive";

interface LocomotionControlProps {
  activeKeys: string[];
  activeMix?: DriveMix;
  isArmed?: boolean;
  esp32LocomotionStatus?: DeviceConnectionStatus;
  speedLimit?: number;
  onChangeSpeedLimit?: (val: number) => void;
  steeringAngleLimit?: number;
  onChangeSteeringAngleLimit?: (val: number) => void;
  wheelRpms?: RoverWheelMetrics;
  wheelEncoders?: RoverWheelEncoders;
  wheelStates?: RoverWheelStates;
  roverSpeed?: number;
  batteryVoltage?: number;
  onSendDriveIntent?: (
    intent: DriveIntent,
    throttle?: number,
    mix?: {
      linearThrottle?: number;
      angularThrottle?: number;
      steeringAngleDeg?: number;
      steeringLimitDeg?: number;
    }
  ) => void;
}

type DirectButtonId =
  | "GENTLE_LEFT"
  | "FORWARD"
  | "GENTLE_RIGHT"
  | "PIVOT_LEFT"
  | "REVERSE"
  | "PIVOT_RIGHT";

export const LocomotionControl: React.FC<LocomotionControlProps> = ({
  activeKeys,
  activeMix,
  isArmed = false,
  esp32LocomotionStatus = "DISCONNECTED",
  speedLimit = 0.8,
  onChangeSpeedLimit,
  steeringAngleLimit = 45,
  onChangeSteeringAngleLimit,
  wheelRpms,
  wheelEncoders,
  wheelStates,
  roverSpeed = 0.0,
  batteryVoltage: _batteryVoltage,
  onSendDriveIntent,
}) => {
  const [wasdHoldMix, setWasdHoldMix] = useState<DriveMix | null>(null);
  const [heldButton, setHeldButton] = useState<DirectButtonId | null>(null);
  const [buttonMix, setButtonMix] = useState<DriveMix | null>(null);

  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isArmedRef = useRef(isArmed);
  isArmedRef.current = isArmed;

  const speedLimitRef = useRef(speedLimit);
  speedLimitRef.current = speedLimit;

  const steeringAngleLimitRef = useRef(steeringAngleLimit);
  steeringAngleLimitRef.current = steeringAngleLimit;

  const onSendDriveIntentRef = useRef(onSendDriveIntent);
  onSendDriveIntentRef.current = onSendDriveIntent;

  const getButtonCommand = (btn: DirectButtonId, spd: number, steerLim: number): { intent: DriveIntent; mix: DriveMix } => {
    switch (btn) {
      case "FORWARD":
        return { intent: "FORWARD", mix: { linearThrottle: spd, angularThrottle: 0, steeringAngleDeg: 0, label: "FORWARD (0°)" } };
      case "REVERSE":
        return { intent: "REVERSE", mix: { linearThrottle: -spd, angularThrottle: 0, steeringAngleDeg: 0, label: "REVERSE (0°)" } };
      case "PIVOT_LEFT":
        return { intent: "LEFT", mix: { linearThrottle: 0, angularThrottle: -spd, steeringAngleDeg: -steerLim, label: `PIVOT LEFT (-${steerLim}°)` } };
      case "PIVOT_RIGHT":
        return { intent: "RIGHT", mix: { linearThrottle: 0, angularThrottle: spd, steeringAngleDeg: steerLim, label: `PIVOT RIGHT (+${steerLim}°)` } };
      case "GENTLE_LEFT":
        return { intent: "FORWARD", mix: { linearThrottle: spd, angularThrottle: -0.65, steeringAngleDeg: -steerLim, label: `GENTLE LEFT (-${steerLim}°)` } };
      case "GENTLE_RIGHT":
        return { intent: "FORWARD", mix: { linearThrottle: spd, angularThrottle: 0.65, steeringAngleDeg: steerLim, label: `GENTLE RIGHT (+${steerLim}°)` } };
    }
  };

  const stopHoldButton = useCallback(() => {
    if (holdTimerRef.current) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (isArmedRef.current && onSendDriveIntentRef.current) {
      onSendDriveIntentRef.current("STOP", speedLimitRef.current, {
        linearThrottle: 0,
        angularThrottle: 0,
        steeringAngleDeg: 0,
        steeringLimitDeg: steeringAngleLimitRef.current,
      });
    }
    setHeldButton(null);
    setButtonMix(null);
  }, []);

  const startHoldButton = useCallback(
    (btn: DirectButtonId, e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      if (!isArmedRef.current || !onSendDriveIntentRef.current) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Fallback
      }

      setHeldButton(btn);
      const dispatchNow = () => {
        const spd = speedLimitRef.current;
        const steerLim = steeringAngleLimitRef.current;
        const { intent, mix } = getButtonCommand(btn, spd, steerLim);
        setButtonMix(mix);
        onSendDriveIntentRef.current?.(intent, spd, {
          ...mix,
          steeringLimitDeg: steerLim,
        });
      };

      dispatchNow();

      if (holdTimerRef.current) clearInterval(holdTimerRef.current);
      holdTimerRef.current = setInterval(() => {
        if (isArmedRef.current && onSendDriveIntentRef.current) {
          dispatchNow();
        }
      }, 150);
    },
    []
  );

  const releaseHoldButton = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Fallback
      }
      stopHoldButton();
    },
    [stopHoldButton]
  );

  const emergencyStopMotors = useCallback(() => {
    if (holdTimerRef.current) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHeldButton(null);
    setButtonMix(null);
    setWasdHoldMix(null);
    if (isArmedRef.current && onSendDriveIntentRef.current) {
      onSendDriveIntentRef.current("STOP", speedLimitRef.current, {
        linearThrottle: 0,
        angularThrottle: 0,
        steeringAngleDeg: 0,
        steeringLimitDeg: steeringAngleLimitRef.current,
      });
    }
  }, []);

  useEffect(() => {
    if (!isArmed && heldButton) {
      stopHoldButton();
    }
  }, [isArmed, heldButton, stopHoldButton]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) clearInterval(holdTimerRef.current);
    };
  }, []);

  // Determine effective live mix for visualization (button hold > WASD mouse hold > keyboard)
  const effectiveMix = buttonMix || wasdHoldMix || activeMix;
  const effectiveIntent: DriveIntent = effectiveMix
    ? effectiveMix.label === "STOP"
      ? "STOP"
      : effectiveMix.linearThrottle > 0
      ? "FORWARD"
      : effectiveMix.linearThrottle < 0
      ? "REVERSE"
      : effectiveMix.angularThrottle < 0
      ? "LEFT"
      : effectiveMix.angularThrottle > 0
      ? "RIGHT"
      : "STOP"
    : "STOP";

  const sidePowers = computeSidePowers(
    effectiveIntent,
    effectiveMix?.linearThrottle ?? 0,
    effectiveMix?.angularThrottle ?? 0
  );

  const effectiveSteerDeg = effectiveMix?.steeringAngleDeg ?? 0;

  const isLocoConnected = esp32LocomotionStatus === "CONNECTED";

  const formatWheelStateLabel = (power: number) => {
    const pct = Math.round(Math.abs(power) * 100);
    if (pct < 1) return { text: "IDLE (0%)", color: "var(--text-muted)" };
    if (power > 0.5) return { text: `FWD ${pct}%`, color: "#3fb950" };
    if (power > 0) return { text: `SLOW ${pct}%`, color: "#58a6ff" };
    return { text: `REV ${pct}%`, color: "#d29922" };
  };

  const wheels: Array<{ key: keyof RoverWheelMetrics; label: string; power: number }> = [
    { key: "fl", label: "FL WHEEL", power: sidePowers.left },
    { key: "ml", label: "ML WHEEL", power: sidePowers.left },
    { key: "rl", label: "RL WHEEL", power: sidePowers.left },
    { key: "fr", label: "FR WHEEL", power: sidePowers.right },
    { key: "mr", label: "MR WHEEL", power: sidePowers.right },
    { key: "rr", label: "RR WHEEL", power: sidePowers.right },
  ];

  const pwmPreview = Math.round(speedLimit * 255);

  return (
    <div className="workspace-panel locomotion-workspace">
      <div className="workspace-header">
        <div className="title-group">
          <span className="workspace-tag">WORKSPACE 01 • 6-MOTOR DRIVE</span>
          <h2>LOCOMOTION CONTROL (6-WHEEL DRIVE)</h2>
        </div>
        {isArmed ? (
          <span
            className="pill active"
            style={{
              backgroundColor: "#163a23",
              color: "#3fb950",
              border: "1px solid #238636",
            }}
          >
            TRANSMISSION ACTIVE (ARMED)
          </span>
        ) : (
          <span className="pill locked">TRANSMISSION INHIBITED (DISARMED)</span>
        )}
      </div>

      <div className="locomotion-content">
        <div className="locomotion-top-row">
          <RoverTopDown
            wheelRpms={wheelRpms}
            wheelEncoders={wheelEncoders}
            wheelStates={wheelStates}
            speed={roverSpeed}
            activeDirection={activeKeys.length > 0 ? activeKeys.join("").toUpperCase() : null}
            esp32LocomotionStatus={esp32LocomotionStatus}
            leftPower={sidePowers.left}
            rightPower={sidePowers.right}
            steerAngleDeg={effectiveSteerDeg}
            steerLimitDeg={steeringAngleLimit}
          />
          <WasdIndicator
            activeKeys={activeKeys}
            activeMix={activeMix}
            isArmed={isArmed}
            speedLimit={speedLimit}
            steeringLimit={steeringAngleLimit}
            onSendDriveIntent={onSendDriveIntent}
            onHoldMixChange={setWasdHoldMix}
          />
        </div>

        {/* Speed / Throttle Control Slider */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "10px 14px",
            marginTop: "12px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "16px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
            <span className="panel-sub-label" style={{ margin: 0 }}>
              6-MOTOR THROTTLE POWER LIMIT
            </span>
            <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>
              Controls PWM output across all 3 Left &amp; 3 Right motors
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "12px", flex: "1 1 220px", maxWidth: "340px" }}>
            <input
              type="range"
              min={30}
              max={100}
              step={5}
              value={Math.round(speedLimit * 100)}
              onChange={(e) => onChangeSpeedLimit?.(Number(e.target.value) / 100)}
              style={{ flex: 1, accentColor: "#3fb950", cursor: "pointer" }}
              aria-label="Drive motor speed percentage"
            />
            <span
              className="font-mono"
              style={{
                minWidth: "96px",
                textAlign: "right",
                fontSize: "11px",
                fontWeight: 700,
                color: "#58a6ff",
              }}
            >
              {Math.round(speedLimit * 100)}% ({pwmPreview} PWM)
            </span>
          </div>
        </div>

        {/* Front Servo Steering Angle Restriction Selector */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "10px 14px",
            marginTop: "10px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
            <span className="panel-sub-label" style={{ margin: 0 }}>
              FRONT SERVO ANGLE RESTRICTION (DIFFERENTIAL STEERING)
            </span>
            <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>
              Initial / straight = 0° &bull; Resets to 0° when A/D released &bull; Active:{" "}
              <strong style={{ color: effectiveSteerDeg === 0 ? "#58a6ff" : "#3fb950" }}>
                {effectiveSteerDeg > 0 ? `+${effectiveSteerDeg}° (RIGHT)` : effectiveSteerDeg < 0 ? `${effectiveSteerDeg}° (LEFT)` : "0° (STRAIGHT)"}
              </strong>
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }} role="group" aria-label="Servo steering angle limit">
            {SERVO_ANGLE_LIMITS.map((deg) => {
              const selected = steeringAngleLimit === deg;
              return (
                <button
                  key={deg}
                  type="button"
                  onClick={() => onChangeSteeringAngleLimit?.(deg)}
                  style={{
                    padding: "5px 11px",
                    fontSize: "11px",
                    fontWeight: 700,
                    borderRadius: "4px",
                    cursor: "pointer",
                    border: selected ? "1px solid #3fb950" : "1px solid var(--border-subtle)",
                    backgroundColor: selected ? "#163a23" : "#161b22",
                    color: selected ? "#3fb950" : "var(--text-secondary)",
                  }}
                  title={`Restrict front servo turn angle to ±${deg}°`}
                >
                  &plusmn;{deg}&deg;
                </button>
              );
            })}
          </div>
        </div>

        {/* 6-Wheel Live Telemetry & Drive Output Bar */}
        <div
          className="telemetry-summary-panel"
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "12px",
            marginTop: "12px",
            display: "grid",
            gridTemplateColumns: "repeat(6, 1fr) 1fr 1fr",
            gap: "8px",
            textAlign: "center",
          }}
        >
          {wheels.map((w) => {
            const rpmVal = wheelRpms?.[w.key];
            const encVal = wheelEncoders?.[w.key];
            const liveCmd = formatWheelStateLabel(w.power);
            return (
              <div key={w.key}>
                <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>{w.label}</div>
                <div
                  style={{
                    fontSize: "11px",
                    fontWeight: "bold",
                    color:
                      rpmVal !== undefined
                        ? "#58a6ff"
                        : isLocoConnected
                        ? liveCmd.color
                        : "var(--text-muted)",
                  }}
                >
                  {rpmVal !== undefined
                    ? `${rpmVal} rpm`
                    : isLocoConnected
                    ? liveCmd.text
                    : "NOT CONNECTED"}
                </div>
                <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>
                  {encVal !== undefined ? `${encVal} ticks` : isLocoConnected ? "PWM Ready" : "N/A"}
                </div>
              </div>
            );
          })}
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>LEFT SIDE</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: sidePowers.left !== 0 ? "#3fb950" : "var(--text-muted)" }}>
              {Math.round(sidePowers.left * 100)}%
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>FL+ML+RL</div>
          </div>
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>RIGHT SIDE</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: sidePowers.right !== 0 ? "#3fb950" : "var(--text-muted)" }}>
              {Math.round(sidePowers.right * 100)}%
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>FR+MR+RR</div>
          </div>
        </div>

        {/* High-Level Hold-to-Run 6-Motor Drive Controls */}
        <div className="drive-actions-panel" style={{ marginTop: "16px" }}>
          <span className="panel-sub-label">
            HOLD-TO-RUN STEERING &amp; DRIVE ACTIONS ({isArmed ? "ARMED • ACTIVE" : "DISARMED • INHIBITED"})
          </span>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, 1fr)",
              gap: "8px",
              marginTop: "8px",
            }}
          >
            <button
              type="button"
              disabled={!isArmed}
              onPointerDown={(e) => startHoldButton("GENTLE_LEFT", e)}
              onPointerUp={releaseHoldButton}
              onPointerCancel={releaseHoldButton}
              onContextMenu={(e) => e.preventDefault()}
              style={{ userSelect: "none", touchAction: "none" }}
              className={`control-btn ${heldButton === "GENTLE_LEFT" ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Hold for Gentle Left (Left slow, Right fast — or hold W+A)" : "Arm rover first"}
            >
              &#8598; GENTLE LEFT
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onPointerDown={(e) => startHoldButton("FORWARD", e)}
              onPointerUp={releaseHoldButton}
              onPointerCancel={releaseHoldButton}
              onContextMenu={(e) => e.preventDefault()}
              style={{ userSelect: "none", touchAction: "none" }}
              className={`control-btn ${heldButton === "FORWARD" ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Hold to Drive All 6 Motors Forward" : "Arm rover first"}
            >
              &#9650; FORWARD
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onPointerDown={(e) => startHoldButton("GENTLE_RIGHT", e)}
              onPointerUp={releaseHoldButton}
              onPointerCancel={releaseHoldButton}
              onContextMenu={(e) => e.preventDefault()}
              style={{ userSelect: "none", touchAction: "none" }}
              className={`control-btn ${heldButton === "GENTLE_RIGHT" ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Hold for Gentle Right (Left fast, Right slow — or hold W+D)" : "Arm rover first"}
            >
              &#8599; GENTLE RIGHT
            </button>

            <button
              type="button"
              disabled={!isArmed}
              onPointerDown={(e) => startHoldButton("PIVOT_LEFT", e)}
              onPointerUp={releaseHoldButton}
              onPointerCancel={releaseHoldButton}
              onContextMenu={(e) => e.preventDefault()}
              style={{ userSelect: "none", touchAction: "none" }}
              className={`control-btn ${heldButton === "PIVOT_LEFT" ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Hold to Pivot Left (Left 3 STOP, Right 3 FWD)" : "Arm rover first"}
            >
              &#8634; PIVOT LEFT
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onPointerDown={(e) => startHoldButton("REVERSE", e)}
              onPointerUp={releaseHoldButton}
              onPointerCancel={releaseHoldButton}
              onContextMenu={(e) => e.preventDefault()}
              style={{ userSelect: "none", touchAction: "none" }}
              className={`control-btn ${heldButton === "REVERSE" ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Hold to Drive All 6 Motors Reverse" : "Arm rover first"}
            >
              &#9660; REVERSE
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onPointerDown={(e) => startHoldButton("PIVOT_RIGHT", e)}
              onPointerUp={releaseHoldButton}
              onPointerCancel={releaseHoldButton}
              onContextMenu={(e) => e.preventDefault()}
              style={{ userSelect: "none", touchAction: "none" }}
              className={`control-btn ${heldButton === "PIVOT_RIGHT" ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Hold to Pivot Right (Left 3 FWD, Right 3 STOP)" : "Arm rover first"}
            >
              &#8635; PIVOT RIGHT
            </button>
          </div>

          <button
            type="button"
            disabled={!isArmed}
            onClick={emergencyStopMotors}
            className={`control-btn stop-btn ${!isArmed ? "disabled" : ""}`}
            style={{ width: "100%", marginTop: "8px", padding: "10px" }}
            title="Immediately Stop All 6 Drive Motors"
          >
            STOP ALL 6 MOTORS
          </button>
        </div>
      </div>
    </div>
  );
};

export const DrivingTab = LocomotionControl;
