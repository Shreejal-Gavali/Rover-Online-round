import React from "react";
import type { SystemStatus, DeviceConnectionStatus } from "../../types/status";
import { StatusBadge } from "./StatusBadge";

interface HeaderProps {
  operatorWsStatus?: DeviceConnectionStatus;
  overallStatus: SystemStatus;
  gatewayStatus?: DeviceConnectionStatus;
  armingState?: "DISARMED" | "ARMED" | "FAULT_LATCHED";
  activeFault?: string | null;
  onArm?: () => void;
  onDisarm?: () => void;
  onClearFault?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  operatorWsStatus = "CONNECTING",
  overallStatus,
  gatewayStatus = "DISCONNECTED",
  armingState = "DISARMED",
  activeFault,
  onArm,
  onDisarm,
  onClearFault,
}) => {
  return (
    <header className="header-bar compact-header">
      <div className="header-brand">
        <div className="brand-logo">R</div>
        <div className="brand-text">
          <h1>ROVER CONTROL STATION</h1>
          <p className="subtext">6-WHEEL AUTONOMOUS HYBRID ROCKER-BOGIE</p>
        </div>
      </div>

      <div className="header-controls-area" style={{ display: "flex", alignItems: "center", gap: "12px" }}>
        {/* Operator Station WebSocket Link to Backend */}
        <div className="system-mode-badge" style={{ display: "flex", alignItems: "center" }}>
          <span
            style={{
              backgroundColor: "#161b22",
              color: "#58a6ff",
              border: "1px solid #30363d",
              borderRadius: "4px",
              padding: "3px 10px",
              fontSize: "11px",
              fontWeight: "bold",
              letterSpacing: "0.8px",
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}
            title="Operator WebSocket session to Windows Backend (ws://127.0.0.1:8000/ws/operator)"
          >
            <span
              style={{
                width: "8px",
                height: "8px",
                borderRadius: "50%",
                backgroundColor:
                  operatorWsStatus === "CONNECTED"
                    ? "#3fb950"
                    : operatorWsStatus === "CONNECTING" || operatorWsStatus === "RECONNECTING"
                    ? "#e3b341"
                    : "#f85149",
                display: "inline-block",
              }}
            />
            STATION LINK: {operatorWsStatus}
          </span>
        </div>

        {/* Real Hardware Gateway Indicator */}
        <div className="system-mode-badge" style={{ display: "flex", alignItems: "center" }}>
          <span
            style={{
              backgroundColor: "#161b22",
              color: "#8b949e",
              border: "1px solid #30363d",
              borderRadius: "4px",
              padding: "3px 10px",
              fontSize: "11px",
              fontWeight: "bold",
              letterSpacing: "0.8px",
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}
            title="Real Raspberry Pi 5 Gateway Link (ws://10.42.0.136:8000/ws/rover). Simulation completely removed."
          >
            <span
              style={{
                width: "8px",
                height: "8px",
                borderRadius: "50%",
                backgroundColor:
                  gatewayStatus === "CONNECTED"
                    ? "#3fb950"
                    : gatewayStatus === "STALE"
                    ? "#e3b341"
                    : "#8b949e",
                display: "inline-block",
              }}
            />
            📡 PI 5 GATEWAY {gatewayStatus === "CONNECTED" ? "(LIVE)" : "(HARDWARE MODE)"}
          </span>
        </div>

        {/* Software Arming State & Gate */}
        <div className="arming-status-group" style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span className="header-label" style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
            ARMING STATE:
          </span>
          {armingState === "ARMED" ? (
            <span
              style={{
                backgroundColor: "#163a23",
                color: "#3fb950",
                border: "1px solid #238636",
                borderRadius: "4px",
                padding: "3px 10px",
                fontSize: "11px",
                fontWeight: "bold",
                letterSpacing: "0.8px",
              }}
            >
              ● ARMED (ACTIVE)
            </span>
          ) : armingState === "FAULT_LATCHED" ? (
            <span
              style={{
                backgroundColor: "#3a1619",
                color: "#f85149",
                border: "1px solid #da3633",
                borderRadius: "4px",
                padding: "3px 10px",
                fontSize: "11px",
                fontWeight: "bold",
                letterSpacing: "0.8px",
              }}
              title={activeFault || "Latched fault"}
            >
              ⚠ FAULT LATCHED
            </span>
          ) : (
            <span
              style={{
                backgroundColor: "#3a2b16",
                color: "#e3b341",
                border: "1px solid #9e6a03",
                borderRadius: "4px",
                padding: "3px 10px",
                fontSize: "11px",
                fontWeight: "bold",
                letterSpacing: "0.8px",
              }}
            >
              ○ DISARMED (SAFE)
            </span>
          )}

          {/* Action button */}
          {armingState === "ARMED" ? (
            <button
              type="button"
              onClick={onDisarm}
              style={{
                backgroundColor: "#21262d",
                color: "#f85149",
                border: "1px solid #30363d",
                borderRadius: "4px",
                padding: "4px 12px",
                fontSize: "11px",
                fontWeight: "bold",
                cursor: "pointer",
              }}
            >
              DISARM
            </button>
          ) : armingState === "FAULT_LATCHED" ? (
            <button
              type="button"
              onClick={onClearFault}
              style={{
                backgroundColor: "#da3633",
                color: "#ffffff",
                border: "none",
                borderRadius: "4px",
                padding: "4px 12px",
                fontSize: "11px",
                fontWeight: "bold",
                cursor: "pointer",
              }}
            >
              CLEAR FAULT
            </button>
          ) : (
            <button
              type="button"
              onClick={onArm}
              style={{
                backgroundColor: "#238636",
                color: "#ffffff",
                border: "none",
                borderRadius: "4px",
                padding: "4px 12px",
                fontSize: "11px",
                fontWeight: "bold",
                cursor: "pointer",
              }}
            >
              ARM ROVER
            </button>
          )}
        </div>

        <div className="header-status-area">
          <span className="header-label">OVERALL CONNECTION</span>
          <StatusBadge status={overallStatus} size="medium" />
        </div>
      </div>
    </header>
  );
};
