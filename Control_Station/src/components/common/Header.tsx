import React from "react";
import type { SystemStatus, DeviceConnectionStatus } from "../../types/status";

interface HeaderProps {
  operatorWsStatus?: DeviceConnectionStatus;
  overallStatus?: SystemStatus;
  gatewayStatus?: DeviceConnectionStatus;
  esp32LocomotionStatus?: DeviceConnectionStatus;
  esp32ArmStatus?: DeviceConnectionStatus;
  armingState?: "DISARMED" | "ARMED" | "FAULT_LATCHED";
  activeFault?: string | null;
  operationMode?: "CONTROLLED" | "AUTONOMY";
  latencyMs?: number | null;
  onToggleOperationMode?: (nextMode: "CONTROLLED" | "AUTONOMY") => void;
  onArm?: () => void;
  onDisarm?: () => void;
  onClearFault?: () => void;
  // Operator STOP: stops drive and arm and clears the Mega's POWER latch
  // (power cut / E-stop or wheel stall). Press it before releasing the E-stop.
  onStop?: () => void;
}

const isOnline = (st?: DeviceConnectionStatus) => st === "CONNECTED";

export const Header: React.FC<HeaderProps> = ({
  operatorWsStatus = "CONNECTING",
  gatewayStatus = "DISCONNECTED",
  esp32LocomotionStatus = "DISCONNECTED",
  esp32ArmStatus = "DISCONNECTED",
  armingState = "DISARMED",
  activeFault,
  operationMode = "CONTROLLED",
  latencyMs = null,
  onToggleOperationMode,
  onArm,
  onDisarm,
  onClearFault,
  onStop,
}) => {
  const isAutonomy = operationMode === "AUTONOMY";
  const rttHealthy = latencyMs !== null && latencyMs < 150;

  return (
    <header className="header-bar top-bar-3col">
      {/* TOP-LEFT: Arming Controls + Controlled/Autonomy Toggle Switch */}
      <div className="top-bar-left">
        <div className="arming-status-group">
          {armingState === "ARMED" ? (
            <span className="arming-pill armed">ARMED</span>
          ) : armingState === "FAULT_LATCHED" ? (
            <span className="arming-pill fault" title={activeFault || "Latched fault"}>
              FAULT
            </span>
          ) : (
            <span className="arming-pill disarmed">DISARMED</span>
          )}

          {armingState === "ARMED" ? (
            <button type="button" onClick={onDisarm} className="header-action-btn disarm">
              DISARM
            </button>
          ) : armingState === "FAULT_LATCHED" ? (
            <button type="button" onClick={onClearFault} className="header-action-btn fault">
              CLEAR FAULT
            </button>
          ) : (
            <button type="button" onClick={onArm} className="header-action-btn arm">
              ARM ROVER
            </button>
          )}
          <button
            type="button"
            onClick={onStop}
            disabled={isAutonomy}
            className="header-action-btn disarm"
            title={
              isAutonomy
                ? "Autonomy: use INHIBIT"
                : "STOP drive and arm; clears the rover's power latch. Press before releasing the E-stop."
            }
          >
            STOP
          </button>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isAutonomy}
          aria-label="Toggle between Controlled and Autonomy mode"
          className={`cs-mode-toggle ${isAutonomy ? "is-autonomy" : "is-controlled"}`}
          onClick={() => onToggleOperationMode?.(isAutonomy ? "CONTROLLED" : "AUTONOMY")}
          title={
            isAutonomy
              ? "AUTONOMY active (hands-free lock). Click to switch to CONTROLLED."
              : "CONTROLLED active (manual). Click to switch to AUTONOMY."
          }
        >
          <span className={`cs-mode-label ${!isAutonomy ? "active" : ""}`}>CTRL</span>
          <span className="cs-toggle-track">
            <span className="cs-toggle-thumb" />
          </span>
          <span className={`cs-mode-label ${isAutonomy ? "active" : ""}`}>AUTO</span>
        </button>
      </div>

      {/* TOP-MID: Title Only */}
      <div className="top-bar-center">
        <h1>ROVER CONTROL STATION</h1>
      </div>

      {/* TOP-RIGHT: All Connectivity Statuses (GS, Pi 5, ESP32 Locomotion, ESP32 Arm) */}
      <div className="top-bar-right" aria-label="Device Connectivity Status">
        <span className={`header-chip ${isOnline(operatorWsStatus) ? "chip-live" : "chip-muted"}`}>
          <span className="chip-dot" />
          GS: {isOnline(operatorWsStatus) ? "ONLINE" : "OFFLINE"}
        </span>

        <span className={`header-chip ${isOnline(gatewayStatus) ? "chip-live" : "chip-muted"}`}>
          <span className="chip-dot" />
          PI 5: {isOnline(gatewayStatus) ? "ONLINE" : "OFFLINE"}
        </span>

        <span className={`header-chip ${isOnline(esp32LocomotionStatus) ? "chip-live" : "chip-muted"}`}>
          <span className="chip-dot" />
          LOCO: {isOnline(esp32LocomotionStatus) ? "ONLINE" : "OFFLINE"}
        </span>

        <span className={`header-chip ${isOnline(esp32ArmStatus) ? "chip-live" : "chip-muted"}`}>
          <span className="chip-dot" />
          ARM: {isOnline(esp32ArmStatus) ? "ONLINE" : "OFFLINE"}
        </span>

        <span
          className={`header-chip cs-rtt-chip ${
            latencyMs === null ? "chip-muted" : rttHealthy ? "chip-live" : "chip-warn"
          }`}
          title="Operator WebSocket Round-Trip Latency"
        >
          <span className="chip-dot" />
          RTT: {latencyMs !== null ? `${latencyMs} ms` : "--"}
        </span>
      </div>
    </header>
  );
};
