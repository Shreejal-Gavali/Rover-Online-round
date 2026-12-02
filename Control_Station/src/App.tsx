import "./App.css";
import { useConnectionAndLogService } from "./services/rovertelemetry";
import { useKeyboardDrive } from "./hooks/useKeyboardDrive";
import { useState } from "react";
import { Header } from "./components/common/Header";
import { StatusBadge } from "./components/common/StatusBadge";
import { LocomotionControl } from "./components/driving/LocomotionControl";
import { ArmControl } from "./components/arm/ArmControl";
import { EventLog } from "./components/diagnostics/EventLog";
import { PiMonitoringPanel } from "./components/diagnostics/PiMonitoringPanel";

function App() {
  const {
    operatorWsStatus,
    pi5GatewayStatus,
    esp32ArmStatus,
    esp32LocomotionStatus,
    dataLoggerStatus,
    overallStatus,
    pi5SystemMetrics,
    armingState,
    activeFault,
    wheelRpms,
    wheelEncoders,
    wheelStates,
    roverSpeed,
    batteryVoltage,
    dataLoggerReadings,
    armRover,
    disarmRover,
    clearFault,
    sendDriveCommand,
    sendArmCommand,
    events,
    addEvent,
    clearEvents,
  } = useConnectionAndLogService();

  const isArmed = armingState === "ARMED";
  const [driveSpeed, setDriveSpeed] = useState(0.8);

  const { activeKeys, activeMix } = useKeyboardDrive({
    isTabActive: true,
    isArmed,
    speedLimit: driveSpeed,
    onDriveIntent: sendDriveCommand,
    onLogEvent: addEvent,
  });

  return (
    <div className="app-shell">
      {/* 1. Header with Software Arm/Disarm Safety Controls */}
      <Header
        operatorWsStatus={operatorWsStatus}
        overallStatus={overallStatus}
        gatewayStatus={pi5GatewayStatus}
        armingState={armingState}
        activeFault={activeFault}
        onArm={armRover}
        onDisarm={disarmRover}
        onClearFault={clearFault}
      />

      {/* 2. Device Connectivity Section (4 Independent Boards/Adapters) */}
      <section className="connectivity-section" aria-label="Device Connectivity">
        <div
          className="connectivity-grid"
          style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}
        >
          {/* Card 1: Pi 5 Gateway */}
          <div className="connectivity-card">
            <div className="connectivity-card-header">
              <span className="connectivity-card-title">Raspberry Pi 5 Gateway</span>
              <StatusBadge status={pi5GatewayStatus} />
            </div>
            <span className="connectivity-card-detail">Direct Link &bull; ws://10.42.0.136:8000/ws/rover</span>
          </div>

          {/* Card 2: ESP32 Locomotion */}
          <div className="connectivity-card">
            <div className="connectivity-card-header">
              <span className="connectivity-card-title">ESP32 Locomotion (6-Wheel)</span>
              <StatusBadge
                status={esp32LocomotionStatus}
                label={esp32LocomotionStatus === "CONNECTED" ? "CONNECTED" : "NOT CONNECTED"}
              />
            </div>
            <span className="connectivity-card-detail">
              6 Drive Motors (3 Left / 3 Right) &bull;{" "}
              {esp32LocomotionStatus === "CONNECTED" ? "UDP:4210 Active" : "Waiting for Heartbeat"}
            </span>
          </div>

          {/* Card 3: ESP32 Arm */}
          <div className="connectivity-card">
            <div className="connectivity-card-header">
              <span className="connectivity-card-title">ESP32 Arm (3 Linear Actuators)</span>
              <StatusBadge
                status={esp32ArmStatus}
                label={esp32ArmStatus === "CONNECTED" ? "CONNECTED" : "NOT CONNECTED"}
              />
            </div>
            <span className="connectivity-card-detail">3x 12V Linear Actuators &bull; Hold-to-Run (Main Arm, Elbow, Bucket)</span>
          </div>

          {/* Card 4: Data Logger */}
          <div className="connectivity-card">
            <div className="connectivity-card-header">
              <span className="connectivity-card-title">Data Logger / Env Sensors</span>
              <StatusBadge
                status={dataLoggerStatus}
                label={dataLoggerStatus === "CONNECTED" ? "CONNECTED" : "NOT CONNECTED"}
              />
            </div>
            <span className="connectivity-card-detail">
              {dataLoggerStatus === "CONNECTED" && typeof dataLoggerReadings.temp === "number" && !isNaN(dataLoggerReadings.temp)
                ? `${dataLoggerReadings.temp.toFixed(1)}°C • ${typeof dataLoggerReadings.humidity === "number" && !isNaN(dataLoggerReadings.humidity) ? dataLoggerReadings.humidity.toFixed(0) : "--"}% RH`
                : "Environmental Telemetry • Hardware Not Attached"}
            </span>
          </div>
        </div>
      </section>

      {/* 3. Dedicated Raspberry Pi 5 Host Health & Telemetry Panel */}
      <section className="pi-monitoring-section" aria-label="Raspberry Pi 5 Host Monitor">
        <PiMonitoringPanel
          gatewayStatus={pi5GatewayStatus}
          metrics={pi5SystemMetrics}
        />
      </section>

      {/* 4. Two Side-by-Side Workspaces */}
      <main className="workspaces-container">
        <LocomotionControl
          activeKeys={activeKeys}
          activeMix={activeMix}
          isArmed={isArmed}
          esp32LocomotionStatus={esp32LocomotionStatus}
          speedLimit={driveSpeed}
          onChangeSpeedLimit={setDriveSpeed}
          wheelRpms={wheelRpms}
          wheelEncoders={wheelEncoders}
          wheelStates={wheelStates}
          roverSpeed={roverSpeed}
          batteryVoltage={batteryVoltage}
          onSendDriveIntent={sendDriveCommand}
        />
        <ArmControl
          isArmed={isArmed}
          esp32ArmStatus={esp32ArmStatus}
          activeFault={activeFault}
          onSendArmCommand={sendArmCommand}
        />
      </main>

      {/* 5. System Logs Section */}
      <section className="system-logs-section" aria-label="System Logs">
        <EventLog events={events} onClear={clearEvents} />
      </section>
    </div>
  );
}

export default App;
