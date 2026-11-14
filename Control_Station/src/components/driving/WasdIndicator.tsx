import React from "react";

interface WasdIndicatorProps {
  activeKeys: string[];
}

export const WasdIndicator: React.FC<WasdIndicatorProps> = ({ activeKeys }) => {
  const isKeyActive = (key: string) => activeKeys.includes(key);

  return (
    <div className="wasd-indicator-panel">
      <div className="wasd-header">
        <span className="panel-sub-label">KEYBOARD TELEOPERATION (WASD)</span>
        <span className="pill locked">TRANSMISSION DISABLED</span>
      </div>

      <div className="wasd-layout">
        {/* Top Row: W */}
        <div className="wasd-row top-row">
          <div className={`wasd-key ${isKeyActive("w") ? "active" : ""}`}>
            <span className="key-char">W</span>
            <span className="key-direction">FWD</span>
          </div>
        </div>

        {/* Bottom Row: A, S, D */}
        <div className="wasd-row bottom-row">
          <div className={`wasd-key ${isKeyActive("a") ? "active" : ""}`}>
            <span className="key-char">A</span>
            <span className="key-direction">LEFT</span>
          </div>
          <div className={`wasd-key ${isKeyActive("s") ? "active" : ""}`}>
            <span className="key-char">S</span>
            <span className="key-direction">REV</span>
          </div>
          <div className={`wasd-key ${isKeyActive("d") ? "active" : ""}`}>
            <span className="key-char">D</span>
            <span className="key-direction">RIGHT</span>
          </div>
        </div>
      </div>

      <div className="wasd-status-bar">
        <div className="status-item">
          <span className="label">COMMAND STATE:</span>
          <strong className="text-disabled">INHIBITED (LOCAL OBSERVATION ONLY)</strong>
        </div>
        <div className="status-item">
          <span className="label">ACTIVE KEYS:</span>
          <strong className="font-mono">
            {activeKeys.length > 0
              ? activeKeys.map((k) => k.toUpperCase()).join(" + ")
              : "NONE (IDLE)"}
          </strong>
        </div>
      </div>
    </div>
  );
};
