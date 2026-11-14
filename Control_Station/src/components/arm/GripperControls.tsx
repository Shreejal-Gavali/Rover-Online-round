import React from "react";

export const GripperControls: React.FC = () => {
  return (
    <div className="gripper-control-panel">
      <div className="gripper-header">
        <div>
          <span className="panel-sub-label">END EFFECTOR CONTROL</span>
          <h3>BUCKET / GRIPPER ACTUATION</h3>
        </div>
        <span className="pill locked">TRANSMISSION DISABLED</span>
      </div>

      <div className="gripper-body">
        <div className="gripper-actions">
          <button
            type="button"
            disabled
            className="control-btn disabled"
            title="Bucket Open (Transmission Disabled)"
          >
            BUCKET OPEN
          </button>
          <button
            type="button"
            disabled
            className="control-btn disabled"
            title="Bucket Close (Transmission Disabled)"
          >
            BUCKET CLOSE
          </button>
        </div>

        <div className="gripper-slider-wrapper">
          <div className="slider-label-bar">
            <span className="slider-label">GRIPPER POSITION TARGET:</span>
            <span className="slider-val text-disabled">0% (LOCKED)</span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value="0"
            disabled
            className="arm-range-input disabled"
            aria-label="Gripper position target slider (disabled)"
          />
        </div>
      </div>
    </div>
  );
};
