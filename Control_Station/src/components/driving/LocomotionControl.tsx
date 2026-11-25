import React from "react";
import { RoverTopDown, type RoverWheelMetrics } from "./RoverTopDown";
import { WasdIndicator } from "./WasdIndicator";
import type { RoverWheelEncoders, RoverWheelStates } from "../../services/rovertelemetry";

interface LocomotionControlProps {
  activeKeys: string[];
  isArmed?: boolean;
  wheelRpms?: RoverWheelMetrics;
  wheelEncoders?: RoverWheelEncoders;
  wheelStates?: RoverWheelStates;
  roverSpeed?: number;
  batteryVoltage?: number;
  onSendDriveIntent?: (intent: "FORWARD" | "REVERSE" | "LEFT" | "RIGHT" | "STOP") => void;
}

export const LocomotionControl: React.FC<LocomotionControlProps> = ({
  activeKeys,
  isArmed = false,
  wheelRpms,
  wheelEncoders,
  wheelStates,
  roverSpeed = 0.0,
  batteryVoltage: _batteryVoltage,
  onSendDriveIntent,
}) => {

  return (
    <div className="workspace-panel locomotion-workspace">
      <div className="workspace-header">
        <div className="title-group">
          <span className="workspace-tag">WORKSPACE 01</span>
          <h2>LOCOMOTION CONTROL (6-WHEEL DRIVE)</h2>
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
            TRANSMISSION INHIBITED (NO MOTORS ATTACHED)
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
          />
          <WasdIndicator
            activeKeys={activeKeys}
            isArmed={isArmed}
            onSendDriveIntent={onSendDriveIntent}
          />
        </div>

        {/* 6-Wheel Live Telemetry Bar */}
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
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>FL WHEEL</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: wheelRpms?.fl !== undefined ? "#58a6ff" : "var(--text-muted)" }}>
              {wheelRpms?.fl !== undefined ? `${wheelRpms.fl} rpm` : "NOT CONNECTED"}
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>
              {wheelEncoders?.fl !== undefined ? `${wheelEncoders.fl} ticks` : "N/A"}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>ML WHEEL</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: wheelRpms?.ml !== undefined ? "#58a6ff" : "var(--text-muted)" }}>
              {wheelRpms?.ml !== undefined ? `${wheelRpms.ml} rpm` : "NOT CONNECTED"}
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>
              {wheelEncoders?.ml !== undefined ? `${wheelEncoders.ml} ticks` : "N/A"}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>RL WHEEL</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: wheelRpms?.rl !== undefined ? "#58a6ff" : "var(--text-muted)" }}>
              {wheelRpms?.rl !== undefined ? `${wheelRpms.rl} rpm` : "NOT CONNECTED"}
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>
              {wheelEncoders?.rl !== undefined ? `${wheelEncoders.rl} ticks` : "N/A"}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>FR WHEEL</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: wheelRpms?.fr !== undefined ? "#58a6ff" : "var(--text-muted)" }}>
              {wheelRpms?.fr !== undefined ? `${wheelRpms.fr} rpm` : "NOT CONNECTED"}
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>
              {wheelEncoders?.fr !== undefined ? `${wheelEncoders.fr} ticks` : "N/A"}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>MR WHEEL</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: wheelRpms?.mr !== undefined ? "#58a6ff" : "var(--text-muted)" }}>
              {wheelRpms?.mr !== undefined ? `${wheelRpms.mr} rpm` : "NOT CONNECTED"}
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>
              {wheelEncoders?.mr !== undefined ? `${wheelEncoders.mr} ticks` : "N/A"}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>RR WHEEL</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: wheelRpms?.rr !== undefined ? "#58a6ff" : "var(--text-muted)" }}>
              {wheelRpms?.rr !== undefined ? `${wheelRpms.rr} rpm` : "NOT CONNECTED"}
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>
              {wheelEncoders?.rr !== undefined ? `${wheelEncoders.rr} ticks` : "N/A"}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>SPEED</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: "var(--text-muted)" }}>
              N/A
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>No Sensor</div>
          </div>
          <div>
            <div style={{ fontSize: "9px", color: "var(--text-secondary)" }}>BATTERY</div>
            <div style={{ fontSize: "11px", fontWeight: "bold", color: "var(--text-muted)" }}>
              N/A
            </div>
            <div style={{ fontSize: "8px", color: "var(--text-muted)" }}>No Sensor</div>
          </div>
        </div>

        {/* High-Level Drive Intent Controls */}
        <div className="drive-actions-panel" style={{ marginTop: "16px" }}>
          <span className="panel-sub-label">
            DIRECT DRIVE ACTIONS ({isArmed ? "ARMED • ACTIVE" : "DISARMED • INHIBITED"})
          </span>
          <div className="drive-btn-grid">
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => onSendDriveIntent?.("FORWARD")}
              className={`control-btn ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Drive Forward" : "Arm rover first"}
            >
              FORWARD
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => onSendDriveIntent?.("REVERSE")}
              className={`control-btn ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Drive Reverse" : "Arm rover first"}
            >
              REVERSE
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => onSendDriveIntent?.("LEFT")}
              className={`control-btn ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Steer Left" : "Arm rover first"}
            >
              PIVOT LEFT
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => onSendDriveIntent?.("RIGHT")}
              className={`control-btn ${!isArmed ? "disabled" : ""}`}
              title={isArmed ? "Steer Right" : "Arm rover first"}
            >
              PIVOT RIGHT
            </button>
            <button
              type="button"
              disabled={!isArmed}
              onClick={() => onSendDriveIntent?.("STOP")}
              className={`control-btn stop-btn ${!isArmed ? "disabled" : ""}`}
              title="Stop Drive Motors"
            >
              STOP ALL MOTORS
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const DrivingTab = LocomotionControl;
