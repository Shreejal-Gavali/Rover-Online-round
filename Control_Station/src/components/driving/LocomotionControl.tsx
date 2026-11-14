import React from "react";
import { RoverTopDown } from "./RoverTopDown";
import { WasdIndicator } from "./WasdIndicator";

interface LocomotionControlProps {
  activeKeys: string[];
}

export const LocomotionControl: React.FC<LocomotionControlProps> = ({ activeKeys }) => {
  return (
    <div className="workspace-panel locomotion-workspace">
      <div className="workspace-header">
        <div className="title-group">
          <span className="workspace-tag">WORKSPACE 01</span>
          <h2>LOCOMOTION CONTROL</h2>
        </div>
        <span className="pill locked">TRANSMISSION DISABLED</span>
      </div>

      <div className="locomotion-content">
        <div className="locomotion-top-row">
          <RoverTopDown />
          <WasdIndicator activeKeys={activeKeys} />
        </div>

        {/* Structurally ready drive mode controls (transmission inhibited) */}
        <div className="drive-actions-panel">
          <span className="panel-sub-label">DIRECT DRIVE ACTIONS (PREPARED &bull; DISABLED)</span>
          <div className="drive-btn-grid">
            <button type="button" disabled className="control-btn disabled" title="Forward (Inhibited)">
              FORWARD
            </button>
            <button type="button" disabled className="control-btn disabled" title="Reverse (Inhibited)">
              REVERSE
            </button>
            <button type="button" disabled className="control-btn disabled" title="Pivot Left (Inhibited)">
              PIVOT LEFT
            </button>
            <button type="button" disabled className="control-btn disabled" title="Pivot Right (Inhibited)">
              PIVOT RIGHT
            </button>
            <button type="button" disabled className="control-btn stop-btn disabled" title="Emergency Stop">
              STOP ALL MOTORS
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const DrivingTab = LocomotionControl;

