import React, { useState } from "react";
import { Rover3D } from "./Rover3D";
import type { RoverWheelMetrics } from "./RoverTopDown";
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

  const effectiveMix = wasdHoldMix || activeMix;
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
    if (pct < 1) return { text: "IDLE (0%)", color: "var(--text-secondary)" };
    if (power > 0.5) return { text: `FWD ${pct}%`, color: "#22c55e" };
    if (power > 0) return { text: `SLOW ${pct}%`, color: "#ffffff" };
    return { text: `REV ${pct}%`, color: "#d4d4d8" };
  };

  const leftMotors: Array<{ key: keyof RoverWheelMetrics; label: string; power: number }> = [
    { key: "fl", label: "FL MOTOR", power: sidePowers.left },
    { key: "ml", label: "ML MOTOR", power: sidePowers.left },
    { key: "rl", label: "RL MOTOR", power: sidePowers.left },
  ];

  const rightMotors: Array<{ key: keyof RoverWheelMetrics; label: string; power: number }> = [
    { key: "fr", label: "FR MOTOR", power: sidePowers.right },
    { key: "mr", label: "MR MOTOR", power: sidePowers.right },
    { key: "rr", label: "RR MOTOR", power: sidePowers.right },
  ];

  const pwmPreview = Math.round(255 * speedLimit);
  void _batteryVoltage;

  const renderMotorRow = (w: { key: keyof RoverWheelMetrics; label: string; power: number }) => {
    const rpmVal = wheelRpms?.[w.key];
    const encVal = wheelEncoders?.[w.key];
    const liveCmd = formatWheelStateLabel(w.power);

    return (
      <div key={w.key} className="motor-node-row">
        <div className="motor-node-id">
          <span
            className="motor-status-dot"
            style={{ backgroundColor: isLocoConnected ? "#22c55e" : "#ef4444" }}
          />
          <span className="motor-node-label">{w.label}</span>
        </div>

        <div className="motor-node-metrics font-mono">
          <span
            className="motor-node-state"
            style={{
              color:
                rpmVal !== undefined
                  ? "#ffffff"
                  : isLocoConnected
                  ? liveCmd.color
                  : "#ef4444",
            }}
          >
            {rpmVal !== undefined ? `${rpmVal} RPM` : isLocoConnected ? liveCmd.text : "OFFLINE"}
          </span>
          {encVal !== undefined && <span className="motor-node-enc">{encVal}</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="workspace-panel locomotion-workspace">
      <div className="workspace-header">
        <h2>LOCOMOTION</h2>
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

      <div className="locomotion-content">
        {/* LEFT: 3D Rover | RIGHT: WASD */}
        <div className="locomotion-top-row">
          <Rover3D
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

        {/* Throttle & Steering stacked one below another */}
        <div className="locomotion-sliders-stack">
          <div className="loco-control-strip">
            <span className="panel-sub-label">THROTTLE</span>
            <div className="loco-slider-wrap">
              <input
                type="range"
                min={30}
                max={100}
                step={5}
                value={Math.round(speedLimit * 100)}
                onChange={(e) => onChangeSpeedLimit?.(Number(e.target.value) / 100)}
                style={{ flex: 1, accentColor: "#ffffff", cursor: "pointer" }}
                aria-label="Drive motor speed percentage"
              />
              <span className="loco-readout font-mono">
                {Math.round(speedLimit * 100)}% ({pwmPreview} PWM)
              </span>
            </div>
          </div>

          <div className="loco-control-strip">
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <span className="panel-sub-label">STEERING</span>
              <strong
                className="font-mono"
                style={{ fontSize: "14px", color: effectiveSteerDeg === 0 ? "#ffffff" : "#22c55e" }}
              >
                {effectiveSteerDeg > 0 ? `+${effectiveSteerDeg}° R` : effectiveSteerDeg < 0 ? `${effectiveSteerDeg}° L` : "0°"}
              </strong>
            </div>

            <div className="steer-pill-group" role="group" aria-label="Servo steering angle limit">
              {SERVO_ANGLE_LIMITS.map((deg) => {
                const selected = steeringAngleLimit === deg;
                return (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => onChangeSteeringAngleLimit?.(deg)}
                    style={{
                      padding: "6px 14px",
                      fontSize: "13px",
                      fontWeight: 700,
                      borderRadius: "5px",
                      cursor: "pointer",
                      border: selected ? "1px solid #ffffff" : "1px solid var(--border-subtle)",
                      backgroundColor: selected ? "#ffffff" : "var(--bg-surface)",
                      color: selected ? "#060607" : "var(--text-secondary)",
                      transition: "all 0.15s ease",
                    }}
                  >
                    &plusmn;{deg}&deg;
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 6 Motor Connections: 3 Left, 3 Right */}
        <div className="motors-split-grid">
          <div className="motors-bank-card">
            <div className="motors-bank-header font-mono">
              <span>LEFT BANK (3)</span>
              <span style={{ color: sidePowers.left !== 0 ? "#22c55e" : "var(--text-secondary)" }}>
                {Math.round(sidePowers.left * 100)}%
              </span>
            </div>
            <div className="motors-bank-list">{leftMotors.map(renderMotorRow)}</div>
          </div>

          <div className="motors-bank-card">
            <div className="motors-bank-header font-mono">
              <span>RIGHT BANK (3)</span>
              <span style={{ color: sidePowers.right !== 0 ? "#22c55e" : "var(--text-secondary)" }}>
                {Math.round(sidePowers.right * 100)}%
              </span>
            </div>
            <div className="motors-bank-list">{rightMotors.map(renderMotorRow)}</div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const DrivingTab = LocomotionControl;
