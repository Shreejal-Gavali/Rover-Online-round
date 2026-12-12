import React, { useState } from "react";
import type { RoverWheelMetrics } from "./RoverTopDown";
import type { DeviceConnectionStatus } from "../../types/status";

interface Rover3DProps {
  wheelRpms?: RoverWheelMetrics;
  wheelEncoders?: RoverWheelMetrics;
  wheelStates?: Record<string, string>;
  speed?: number;
  activeDirection?: string | null;
  esp32LocomotionStatus?: DeviceConnectionStatus;
  leftPower?: number;
  rightPower?: number;
  steerAngleDeg?: number;
  steerLimitDeg?: number;
}

interface WheelDef {
  id: string;
  label: string;
  side: "left" | "right";
  front?: boolean;
  posStyle: React.CSSProperties;
}

const CHASSIS_WHEELS: WheelDef[] = [
  { id: "FL", label: "FL", side: "left", front: true, posStyle: { top: "10%", left: "-22px" } },
  { id: "ML", label: "ML", side: "left", posStyle: { top: "45%", left: "-24px" } },
  { id: "RL", label: "RL", side: "left", posStyle: { top: "80%", left: "-22px" } },
  { id: "FR", label: "FR", side: "right", front: true, posStyle: { top: "10%", right: "-22px" } },
  { id: "MR", label: "MR", side: "right", posStyle: { top: "45%", right: "-24px" } },
  { id: "RR", label: "RR", side: "right", posStyle: { top: "80%", right: "-22px" } },
];

export const Rover3D: React.FC<Rover3DProps> = ({
  wheelRpms,
  wheelStates,
  activeDirection,
  esp32LocomotionStatus = "DISCONNECTED",
  leftPower = 0,
  rightPower = 0,
  steerAngleDeg = 0,
}) => {
  const isConnected = esp32LocomotionStatus === "CONNECTED";
  const [orbitYaw, setOrbitYaw] = useState(-24);
  const [orbitPitch, setOrbitPitch] = useState(54);

  const getSidePower = (wheelId: string): number => {
    return wheelId.endsWith("L") ? leftPower : rightPower;
  };

  const getWheelTone = (wheelId: string): "fault" | "fwd" | "slow" | "rev" | "idle" => {
    const key = wheelId.toLowerCase();
    const st = wheelStates?.[key];
    if (st === "FAULT") return "fault";
    const pwr = getSidePower(wheelId);
    if (pwr > 0.5) return "fwd";
    if (pwr > 0.01) return "slow";
    if (pwr < -0.01) return "rev";
    if (st === "RUNNING" || activeDirection) return "fwd";
    return "idle";
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setOrbitYaw(-24 + nx * 24);
    setOrbitPitch(54 - ny * 14);
  };

  const handleMouseLeave = () => {
    setOrbitYaw(-24);
    setOrbitPitch(54);
  };

  const visualWheelTilt = Math.max(-35, Math.min(35, steerAngleDeg * 0.65));

  return (
    <div
      className="rover-3d-card"
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      aria-label="Interactive 3D view of 6-wheel rocker-bogie rover"
    >
      <div className="rover-3d-viewport">
        <div
          className="rover-3d-stage"
          style={{
            transform: `rotateX(${orbitPitch.toFixed(1)}deg) rotateZ(${orbitYaw.toFixed(1)}deg)`,
          }}
        >
          {/* 3D Terrain Grid Floor */}
          <div className="rover-3d-floor" />

          {/* Ground Contact Shadow */}
          <div className="rover-3d-shadow" />

          {/* Forward Heading Arrow on Deck Floor */}
          <div className="rover-3d-heading">
            <span className="rover-3d-arrow" />
          </div>

          {/* 3D Rocker-Bogie Suspension Arms */}
          <div className="rover-3d-bogie left" />
          <div className="rover-3d-bogie right" />

          {/* Front Servo Ackermann Steering Bar */}
          <div className="rover-3d-steer-bar">
            <div
              className="rover-3d-servo-pod"
              style={{
                borderColor: steerAngleDeg !== 0 ? "#22c55e" : "#ffffff",
                transform: `translate(-50%, -50%) translateZ(14px) rotateZ(${visualWheelTilt}deg)`,
              }}
            >
              <span className="rover-3d-servo-needle" />
            </div>
          </div>

          {/* Extruded 3D Rover Chassis Box */}
          <div className="rover-3d-chassis">
            <div className="chassis-face chassis-top">
              <div className="chassis-solar-panel" />
              <div className="chassis-solar-panel" />
              <div className="chassis-mast">
                <div className="chassis-cam-head" />
              </div>
            </div>
            <div className="chassis-face chassis-front" />
            <div className="chassis-face chassis-back" />
            <div className="chassis-face chassis-left" />
            <div className="chassis-face chassis-right" />
          </div>

          {/* 6 3D Wheels */}
          {CHASSIS_WHEELS.map((w) => {
            const tone = getWheelTone(w.id);
            const pwr = getSidePower(w.id);
            const isMoving = Math.abs(pwr) > 0.01 || tone === "fwd";
            const rpm = wheelRpms?.[w.id.toLowerCase() as keyof RoverWheelMetrics];

            return (
              <div
                key={w.id}
                className={`rover-3d-wheel tone-${tone} ${isMoving ? "is-spinning" : ""} ${pwr < -0.01 ? "is-reverse" : ""}`}
                style={{
                  ...w.posStyle,
                  transform: `translateY(-50%) translateZ(10px) rotateZ(${w.front ? visualWheelTilt : 0}deg)`,
                }}
              >
                <div className="wheel-tread-strip" />
                <span className="wheel-id-tag font-mono">
                  {rpm !== undefined ? `${rpm}` : w.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Concise Bottom Status Strip inside 3D Card */}
      <div className="rover-3d-footer font-mono">
        <span style={{ color: isConnected ? "#22c55e" : "#ef4444", fontWeight: 700 }}>
          {isConnected ? "6 MOTORS READY" : "NOT CONNECTED"}
        </span>
        <span style={{ color: steerAngleDeg !== 0 ? "#22c55e" : "#e4e4e7", fontWeight: 700 }}>
          SERVO: {steerAngleDeg > 0 ? `+${steerAngleDeg}°` : `${steerAngleDeg}°`}
        </span>
      </div>
    </div>
  );
};
