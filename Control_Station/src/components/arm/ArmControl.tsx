import React from "react";
import { GripperControls } from "./GripperControls";

export const ArmControl: React.FC = () => {
  const joints = [
    { id: "base-yaw", label: "BASE ROTATION (YAW)", range: "±180°", target: "0°" },
    { id: "shoulder-pitch", label: "SHOULDER (PITCH)", range: "0° - 120°", target: "0°" },
    { id: "elbow-pitch", label: "ELBOW (PITCH)", range: "0° - 150°", target: "0°" },
    { id: "wrist-pitch", label: "WRIST (PITCH)", range: "±90°", target: "0°" },
    { id: "wrist-roll", label: "WRIST (ROLL)", range: "±180°", target: "0°" },
  ];

  return (
    <div className="workspace-panel arm-workspace">
      <div className="workspace-header">
        <div className="title-group">
          <span className="workspace-tag">WORKSPACE 02</span>
          <h2>ARM CONTROL</h2>
        </div>
        <span className="pill locked">TRANSMISSION DISABLED</span>
      </div>

      <div className="arm-content">
        {/* Joint position operator controls */}
        <div className="arm-joints-section">
          <span className="panel-sub-label">JOINT ACTUATOR COMMANDS (PREPARED &bull; DISABLED)</span>
          <div className="joints-list">
            {joints.map((joint) => (
              <div key={joint.id} className="joint-control-row">
                <div className="joint-info">
                  <span className="joint-name">{joint.label}</span>
                  <span className="joint-meta">TARGET: {joint.target} ({joint.range})</span>
                </div>
                <div className="joint-slider-group">
                  <button type="button" disabled className="jog-btn disabled">-</button>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value="50"
                    disabled
                    className="arm-range-input disabled"
                    aria-label={`${joint.label} target slider`}
                  />
                  <button type="button" disabled className="jog-btn disabled">+</button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* End effector / Gripper actuation */}
        <GripperControls />

        {/* Prepared arm poses */}
        <div className="arm-poses-panel">
          <span className="panel-sub-label">ARM POSE PRESETS (PREPARED &bull; DISABLED)</span>
          <div className="pose-btn-grid">
            <button type="button" disabled className="control-btn disabled">
              STOWED POSE
            </button>
            <button type="button" disabled className="control-btn disabled">
              HOME POSE
            </button>
            <button type="button" disabled className="control-btn disabled">
              EXCAVATION POSE
            </button>
            <button type="button" disabled className="control-btn disabled">
              DEPOSIT POSE
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ArmTab = ArmControl;

