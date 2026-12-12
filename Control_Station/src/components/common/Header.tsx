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
  onArm?: () => void;
  onDisarm?: () => void;
  onClearFault?: () => void;
}

const isOnline = (st?: DeviceConnectionStatus) => st === "CONNECTED";

export const Header: React.FC<HeaderProps> = ({
  operatorWsStatus = "CONNECTING",
  gatewayStatus = "DISCONNECTED",
  esp32LocomotionStatus = "DISCONNECTED",
  esp32ArmStatus = "DISCONNECTED",
  armingState = "DISARMED",
  activeFault,
  onArm,
  onDisarm,
  onClearFault,
}) => {
  return (
    <header className="header-bar top-bar-3col">
      {/* TOP-LEFT: Arming Controls */}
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
        </div>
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
      </div>
    </header>
  );
};
