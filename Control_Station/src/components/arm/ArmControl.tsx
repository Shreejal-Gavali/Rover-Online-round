import React, { useState, useEffect } from "react";
import { GripperControls } from "./GripperControls";

interface ArmControlProps {
  isArmed?: boolean;
  armJoints?: {
    baseYaw?: number;
    shoulderPitch?: number;
    elbowPitch?: number;
    wristPitch?: number;
    wristRoll?: number;
    gripper?: number;
  };
  onSendArmCommand?: (targets: Array<{ actuator_id: string; target_value: number; unit?: string }>) => void;
}

export const ArmControl: React.FC<ArmControlProps> = ({
  isArmed = false,
  armJoints,
  onSendArmCommand,
}) => {
  const [jointTargets, setJointTargets] = useState({
    base_yaw: 0,
    shoulder_pitch: 0,
    elbow_pitch: 0,
    wrist_pitch: 0,
    wrist_roll: 0,
  });

  useEffect(() => {
    if (armJoints) {
      setJointTargets((prev) => ({
        base_yaw: armJoints.baseYaw ?? prev.base_yaw,
        shoulder_pitch: armJoints.shoulderPitch ?? prev.shoulder_pitch,
        elbow_pitch: armJoints.elbowPitch ?? prev.elbow_pitch,
        wrist_pitch: armJoints.wristPitch ?? prev.wrist_pitch,
        wrist_roll: armJoints.wristRoll ?? prev.wrist_roll,
      }));
    }
  }, [armJoints]);

  const jointsConfig = [
    { id: "base_yaw", label: "BASE ROTATION (YAW)", min: -180, max: 180, unit: "°" },
    { id: "shoulder_pitch", label: "SHOULDER (PITCH)", min: 0, max: 120, unit: "°" },
    { id: "elbow_pitch", label: "ELBOW (PITCH)", min: 0, max: 150, unit: "°" },
    { id: "wrist_pitch", label: "WRIST (PITCH)", min: -90, max: 90, unit: "°" },
    { id: "wrist_roll", label: "WRIST (ROLL)", min: -180, max: 180, unit: "°" },
  ];

  const handleSliderChange = (jointId: string, value: number) => {
    const config = jointsConfig.find((j) => j.id === jointId);
    const min = config ? config.min : -180;
    const max = config ? config.max : 180;
    const clamped = Math.max(min, Math.min(max, value));
    setJointTargets((prev) => ({ ...prev, [jointId]: clamped }));
    if (isArmed && onSendArmCommand) {
      onSendArmCommand([{ actuator_id: jointId, target_value: clamped, unit: "deg" }]);
    }
  };

  const handleJog = (jointId: string, delta: number) => {
    const config = jointsConfig.find((j) => j.id === jointId);
    const min = config ? config.min : -180;
    const max = config ? config.max : 180;
    const current = (jointTargets as Record<string, number>)[jointId] || 0;
    const nextVal = Math.max(min, Math.min(max, current + delta));
    handleSliderChange(jointId, nextVal);
  };

  const handlePose = (poseName: string) => {
    let targets: Array<{ actuator_id: string; target_value: number; unit: string }> = [];
    if (poseName === "STOWED") {
      targets = [
        { actuator_id: "base_yaw", target_value: 0, unit: "deg" },
        { actuator_id: "shoulder_pitch", target_value: 10, unit: "deg" },
        { actuator_id: "elbow_pitch", target_value: 140, unit: "deg" },
        { actuator_id: "wrist_pitch", target_value: 80, unit: "deg" },
        { actuator_id: "wrist_roll", target_value: 0, unit: "deg" },
      ];
    } else if (poseName === "HOME") {
      targets = [
        { actuator_id: "base_yaw", target_value: 0, unit: "deg" },
        { actuator_id: "shoulder_pitch", target_value: 45, unit: "deg" },
        { actuator_id: "elbow_pitch", target_value: 45, unit: "deg" },
        { actuator_id: "wrist_pitch", target_value: 0, unit: "deg" },
        { actuator_id: "wrist_roll", target_value: 0, unit: "deg" },
      ];
    } else if (poseName === "EXCAVATION") {
      targets = [
        { actuator_id: "base_yaw", target_value: 0, unit: "deg" },
        { actuator_id: "shoulder_pitch", target_value: 80, unit: "deg" },
        { actuator_id: "elbow_pitch", target_value: 30, unit: "deg" },
        { actuator_id: "wrist_pitch", target_value: -20, unit: "deg" },
        { actuator_id: "wrist_roll", target_value: 0, unit: "deg" },
      ];
    } else if (poseName === "DEPOSIT") {
      targets = [
        { actuator_id: "base_yaw", target_value: 90, unit: "deg" },
        { actuator_id: "shoulder_pitch", target_value: 50, unit: "deg" },
        { actuator_id: "elbow_pitch", target_value: 60, unit: "deg" },
        { actuator_id: "wrist_pitch", target_value: 15, unit: "deg" },
        { actuator_id: "wrist_roll", target_value: 0, unit: "deg" },
      ];
    }

    if (isArmed && onSendArmCommand && targets.length > 0) {
      onSendArmCommand(targets);
    }
  };

  return (
    <div className="workspace-panel arm-workspace">
      <div className="workspace-header">
        <div className="title-group">
          <span className="workspace-tag">WORKSPACE 02</span>
          <h2>ARM CONTROL (5-DOF + END EFFECTOR)</h2>
        </div>
        {isArmed ? (
          <span
            className="pill active"
            style={{
              backgroundColor: "#2b2510",
              color: "#e3b341",
              border: "1px solid #594a1b",
            }}
          >
            TRANSMISSION INHIBITED (NO SERVOS ATTACHED)
          </span>
        ) : (
          <span className="pill locked">TRANSMISSION INHIBITED (DISARMED)</span>
        )}
      </div>

      <div className="arm-content">
        {/* Joint position operator controls */}
        <div className="arm-joints-section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
            <span className="panel-sub-label">
              JOINT ACTUATOR COMMANDS ({isArmed ? "ARMED • CLICK OR SLIDE" : "DISARMED • INHIBITED"})
            </span>
            <span style={{ fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
              FEEDBACK: NOT CONNECTED (N/A)
            </span>
          </div>
          <div className="joints-list">
            {jointsConfig.map((joint) => {
              const currentVal = (jointTargets as Record<string, number>)[joint.id] || 0;
              return (
                <div key={joint.id} className="joint-control-row">
                  <div className="joint-info">
                    <span className="joint-name">{joint.label}</span>
                    <span className="joint-meta">
                      TARGET: {currentVal.toFixed(1)}{joint.unit} &bull; RANGE: {joint.min}{joint.unit} to {joint.max}{joint.unit}
                    </span>
                  </div>

                  {/* Clickable Quick Step Buttons + Slider */}
                  <div className="joint-slider-group" style={{ flexWrap: "wrap" }}>
                    <button
                      type="button"
                      disabled={!isArmed}
                      onClick={() => handleJog(joint.id, -15)}
                      className={`jog-btn ${!isArmed ? "disabled" : ""}`}
                      style={{ fontSize: "11px", width: "36px" }}
                      title="Step -15°"
                    >
                      -15°
                    </button>
                    <button
                      type="button"
                      disabled={!isArmed}
                      onClick={() => handleJog(joint.id, -5)}
                      className={`jog-btn ${!isArmed ? "disabled" : ""}`}
                      style={{ fontSize: "11px", width: "32px" }}
                      title="Step -5°"
                    >
                      -5°
                    </button>

                    <input
                      type="range"
                      min={joint.min}
                      max={joint.max}
                      value={currentVal}
                      disabled={!isArmed}
                      onChange={(e) => handleSliderChange(joint.id, Number(e.target.value))}
                      onDragStart={(e) => e.preventDefault()}
                      className={`arm-range-input ${!isArmed ? "disabled" : ""}`}
                      aria-label={`${joint.label} target slider`}
                      style={{ cursor: isArmed ? "pointer" : "not-allowed", userSelect: "none" }}
                    />

                    <button
                      type="button"
                      disabled={!isArmed}
                      onClick={() => handleSliderChange(joint.id, 0)}
                      className={`jog-btn ${!isArmed ? "disabled" : ""}`}
                      style={{ fontSize: "10px", width: "32px" }}
                      title="Center / 0°"
                    >
                      0°
                    </button>
                    <button
                      type="button"
                      disabled={!isArmed}
                      onClick={() => handleJog(joint.id, 5)}
                      className={`jog-btn ${!isArmed ? "disabled" : ""}`}
                      style={{ fontSize: "11px", width: "32px" }}
                      title="Step +5°"
                    >
                      +5°
                    </button>
                    <button
                      type="button"
                      disabled={!isArmed}
                      onClick={() => handleJog(joint.id, 15)}
                      className={`jog-btn ${!isArmed ? "disabled" : ""}`}
                      style={{ fontSize: "11px", width: "36px" }}
                      title="Step +15°"
                    >
                      +15°
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* End effector / Gripper actuation */}
        <GripperControls
          isArmed={isArmed}
          gripperPosition={armJoints?.gripper}
          onSendGripperCommand={(pos) => {
            if (isArmed && onSendArmCommand) {
              onSendArmCommand([{ actuator_id: "gripper", target_value: pos, unit: "%" }]);
            }
          }}
        />

        {/* Prepared arm poses */}
        <div className="arm-poses-panel">
          <span className="panel-sub-label">
            ARM POSE PRESETS ({isArmed ? "ARMED • ACTIVE" : "DISARMED • INHIBITED"})
          </span>
          <div className="pose-btn-grid">
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => handlePose("STOWED")}
              className={`control-btn ${!isArmed ? "disabled" : ""}`}
            >
              STOWED POSE
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => handlePose("HOME")}
              className={`control-btn ${!isArmed ? "disabled" : ""}`}
            >
              HOME POSE
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => handlePose("EXCAVATION")}
              className={`control-btn ${!isArmed ? "disabled" : ""}`}
            >
              EXCAVATION POSE
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => handlePose("DEPOSIT")}
              className={`control-btn ${!isArmed ? "disabled" : ""}`}
            >
              DEPOSIT POSE
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ArmTab = ArmControl;
