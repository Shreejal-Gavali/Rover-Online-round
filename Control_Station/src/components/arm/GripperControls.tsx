import React, { useState, useEffect } from "react";

interface GripperControlsProps {
  isArmed?: boolean;
  gripperPosition?: number;
  onSendGripperCommand?: (position: number) => void;
}

export const GripperControls: React.FC<GripperControlsProps> = ({
  isArmed = false,
  gripperPosition = 0,
  onSendGripperCommand,
}) => {
  const [targetPos, setTargetPos] = useState<number>(gripperPosition);

  useEffect(() => {
    if (gripperPosition !== undefined) {
      setTargetPos(gripperPosition);
    }
  }, [gripperPosition]);

  const handleChange = (val: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    setTargetPos(clamped);
    if (isArmed && onSendGripperCommand) {
      onSendGripperCommand(clamped);
    }
  };

  const handleJog = (delta: number) => {
    handleChange(targetPos + delta);
  };

  return (
    <div className="gripper-control-panel arm-poses-panel">
      <div className="workspace-header" style={{ padding: "0 0 10px 0", borderBottom: "1px solid var(--border-subtle)" }}>
        <div>
          <span className="panel-sub-label">END EFFECTOR CONTROL</span>
          <h3 style={{ margin: 0, fontSize: "12px", color: "var(--text-primary)", letterSpacing: "0.8px" }}>
            BUCKET / GRIPPER ACTUATION ({isArmed ? "ARMED • ACTIVE" : "DISARMED • INHIBITED"})
          </h3>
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
            TRANSMISSION INHIBITED (NO HARDWARE)
          </span>
        ) : (
          <span className="pill locked">TRANSMISSION DISABLED</span>
        )}
      </div>

      <div className="gripper-body" style={{ marginTop: "12px", display: "flex", flexDirection: "column", gap: "12px" }}>
        {/* Preset quick click buttons */}
        <div className="pose-btn-grid" style={{ gridTemplateColumns: "repeat(5, 1fr)", gap: "6px" }}>
          <button
            type="button"
            disabled={!isArmed}
            onClick={() => handleChange(0)}
            className={`control-btn ${!isArmed ? "disabled" : ""}`}
            style={{ padding: "8px 4px", fontSize: "10px" }}
            title={isArmed ? "Close bucket completely (0%)" : "Arm rover first"}
          >
            CLOSE (0%)
          </button>
          <button
            type="button"
            disabled={!isArmed}
            onClick={() => handleChange(25)}
            className={`control-btn ${!isArmed ? "disabled" : ""}`}
            style={{ padding: "8px 4px", fontSize: "10px" }}
            title={isArmed ? "Set bucket aperture to 25%" : "Arm rover first"}
          >
            25%
          </button>
          <button
            type="button"
            disabled={!isArmed}
            onClick={() => handleChange(50)}
            className={`control-btn ${!isArmed ? "disabled" : ""}`}
            style={{ padding: "8px 4px", fontSize: "10px" }}
            title={isArmed ? "Half open bucket (50%)" : "Arm rover first"}
          >
            HALF (50%)
          </button>
          <button
            type="button"
            disabled={!isArmed}
            onClick={() => handleChange(75)}
            className={`control-btn ${!isArmed ? "disabled" : ""}`}
            style={{ padding: "8px 4px", fontSize: "10px" }}
            title={isArmed ? "Set bucket aperture to 75%" : "Arm rover first"}
          >
            75%
          </button>
          <button
            type="button"
            disabled={!isArmed}
            onClick={() => handleChange(100)}
            className={`control-btn ${!isArmed ? "disabled" : ""}`}
            style={{ padding: "8px 4px", fontSize: "10px" }}
            title={isArmed ? "Open bucket completely (100%)" : "Arm rover first"}
          >
            OPEN (100%)
          </button>
        </div>

        {/* Fine-grained slider + jog buttons */}
        <div className="joint-control-row" style={{ marginTop: "4px" }}>
          <div className="joint-info">
            <span className="joint-name">BUCKET APERTURE TARGET</span>
            <span className="joint-meta">
              TARGET: {targetPos}% &bull; FEEDBACK: NOT CONNECTED (N/A)
            </span>
          </div>
          <div className="joint-slider-group" style={{ flexWrap: "wrap" }}>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => handleJog(-25)}
              className={`jog-btn ${!isArmed ? "disabled" : ""}`}
              style={{ fontSize: "11px", width: "36px" }}
              title="Step -25%"
            >
              -25%
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => handleJog(-10)}
              className={`jog-btn ${!isArmed ? "disabled" : ""}`}
              style={{ fontSize: "11px", width: "32px" }}
              title="Step -10%"
            >
              -10%
            </button>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={targetPos}
              disabled={!isArmed}
              onChange={(e) => handleChange(Number(e.target.value))}
              onDragStart={(e) => e.preventDefault()}
              className={`arm-range-input ${!isArmed ? "disabled" : ""}`}
              aria-label="Bucket aperture slider"
              style={{ cursor: isArmed ? "pointer" : "not-allowed", userSelect: "none" }}
            />
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => handleJog(10)}
              className={`jog-btn ${!isArmed ? "disabled" : ""}`}
              style={{ fontSize: "11px", width: "32px" }}
              title="Step +10%"
            >
              +10%
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => handleJog(25)}
              className={`jog-btn ${!isArmed ? "disabled" : ""}`}
              style={{ fontSize: "11px", width: "36px" }}
              title="Step +25%"
            >
              +25%
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
