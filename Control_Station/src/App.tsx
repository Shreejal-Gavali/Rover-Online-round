import "./App.css";
import { useCallback, useState } from "react";
import { useConnectionAndLogService } from "./services/rovertelemetry";
import { useKeyboardDrive } from "./hooks/useKeyboardDrive";
import { useKeyboardArm } from "./hooks/useKeyboardArm";
import { Header } from "./components/common/Header";
import { LoadingScreen } from "./components/common/LoadingScreen";
import { LocomotionControl } from "./components/driving/LocomotionControl";
import { ArmControl } from "./components/arm/ArmControl";
import { EventLog } from "./components/diagnostics/EventLog";

function App() {
  const {
    operatorWsStatus,
    pi5GatewayStatus,
    esp32ArmStatus,
    esp32LocomotionStatus,
    overallStatus,
    armingState,
    activeFault,
    wheelRpms,
    wheelEncoders,
    wheelStates,
    roverSpeed,
    batteryVoltage,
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
  const [steeringAngleLimit, setSteeringAngleLimit] = useState(45);
  const [bootDone, setBootDone] = useState(false);

  const handleLoaderComplete = useCallback(() => {
    setBootDone(true);
  }, []);

  const { activeKeys, activeMix } = useKeyboardDrive({
    isTabActive: true,
    isArmed,
    speedLimit: driveSpeed,
    steeringLimit: steeringAngleLimit,
    onDriveIntent: sendDriveCommand,
    onLogEvent: addEvent,
  });

  const { keyboardActions } = useKeyboardArm({
    isTabActive: true,
    isArmed,
    onSendArmCommand: sendArmCommand,
    onLogEvent: addEvent,
  });

  return (
    <div className={`app-shell four-panel-shell ${bootDone ? "is-revealed" : "is-waiting"}`}>
      <LoadingScreen onComplete={handleLoaderComplete} />

      {/* PANEL 1: TOP TAB */}
      <div className="cs-drop-panel drop-1">
        <Header
          operatorWsStatus={operatorWsStatus}
          overallStatus={overallStatus}
          gatewayStatus={pi5GatewayStatus}
          esp32LocomotionStatus={esp32LocomotionStatus}
          esp32ArmStatus={esp32ArmStatus}
          armingState={armingState}
          activeFault={activeFault}
          onArm={armRover}
          onDisarm={disarmRover}
          onClearFault={clearFault}
        />
      </div>

      {/* PANEL 2 (LEFT) & PANEL 3 (RIGHT) */}
      <main className="workspaces-container four-panel-middle">
        <div className="cs-drop-panel drop-2 panel-fill">
          <LocomotionControl
            activeKeys={activeKeys}
            activeMix={activeMix}
            isArmed={isArmed}
            esp32LocomotionStatus={esp32LocomotionStatus}
            speedLimit={driveSpeed}
            onChangeSpeedLimit={setDriveSpeed}
            steeringAngleLimit={steeringAngleLimit}
            onChangeSteeringAngleLimit={setSteeringAngleLimit}
            wheelRpms={wheelRpms}
            wheelEncoders={wheelEncoders}
            wheelStates={wheelStates}
            roverSpeed={roverSpeed}
            batteryVoltage={batteryVoltage}
            onSendDriveIntent={sendDriveCommand}
          />
        </div>

        <div className="cs-drop-panel drop-3 panel-fill">
          <ArmControl
            isArmed={isArmed}
            esp32ArmStatus={esp32ArmStatus}
            activeFault={activeFault}
            keyboardActions={keyboardActions}
            onSendArmCommand={sendArmCommand}
          />
        </div>
      </main>

      {/* PANEL 4: BOTTOM FULL-WIDTH LOGS TAB */}
      <section className="cs-drop-panel drop-4 bottom-logs-slot" aria-label="System Logs">
        <EventLog events={events} onClear={clearEvents} />
      </section>
    </div>
  );
}

export default App;
