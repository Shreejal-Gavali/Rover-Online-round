import "./App.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConnectionAndLogService } from "./services/rovertelemetry";
import { useKeyboardDrive, computeSidePowers, STEERING_LIMIT_DEG, type DriveIntent } from "./hooks/useKeyboardDrive";
import { useKeyboardArm } from "./hooks/useKeyboardArm";
import { Header } from "./components/common/Header";
import { MissionStrip } from "./components/common/MissionStrip";
import { LoadingScreen } from "./components/common/LoadingScreen";
import { LocomotionControl } from "./components/driving/LocomotionControl";
import { ArmControl } from "./components/arm/ArmControl";
import { EventLog } from "./components/diagnostics/EventLog";
import { TelemetryChart } from "./components/diagnostics/TelemetryChart";

const MAX_HISTORY_POINTS = 32;

function App() {
  const {
    operatorWsStatus,
    pi5GatewayStatus,
    esp32ArmStatus,
    esp32LocomotionStatus,
    overallStatus,
    armingState,
    activeFault,
    operationMode,
    mission,
    confirmedMode,
    steerCommandedDeg,
    sendMissionCommand,
    latencyMs,
    wheelRpms,
    wheelEncoders,
    wheelStates,
    roverSpeed,
    batteryVoltage,
    armRover,
    disarmRover,
    clearFault,
    setOperationMode,
    sendDriveCommand,
    sendArmCommand,
    events,
    addEvent,
    clearEvents,
  } = useConnectionAndLogService();

  const isArmed = armingState === "ARMED";
  const [driveSpeed, setDriveSpeed] = useState(0.8);
  const [bootDone, setBootDone] = useState(false);
  const [isWindowFocused, setIsWindowFocused] = useState<boolean>(() =>
    typeof document !== "undefined" ? !document.hidden && document.hasFocus() : true
  );

  useEffect(() => {
    const syncFocus = () => {
      setIsWindowFocused(!document.hidden && document.hasFocus());
    };
    const handleBlur = () => setIsWindowFocused(false);
    window.addEventListener("focus", syncFocus);
    window.addEventListener("blur", handleBlur);
    document.addEventListener("visibilitychange", syncFocus);
    return () => {
      window.removeEventListener("focus", syncFocus);
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("visibilitychange", syncFocus);
    };
  }, []);

  const isAutonomyLocked = operationMode === "AUTONOMY";
  const isManualControlActive = !isAutonomyLocked && isWindowFocused;

  useEffect(() => {
    if ((isAutonomyLocked || !isWindowFocused) && isArmed && operatorWsStatus === "CONNECTED") {
      void sendDriveCommand("STOP", 0);
      void sendArmCommand([
        { actuator_id: "a1", target_value: 0, unit: "stop" },
        { actuator_id: "a2", target_value: 0, unit: "stop" },
        { actuator_id: "a3", target_value: 0, unit: "stop" },
      ]);
    }
  }, [isAutonomyLocked, isWindowFocused, isArmed, operatorWsStatus, sendDriveCommand, sendArmCommand]);

  const handleLoaderComplete = useCallback(() => {
    setBootDone(true);
  }, []);

  const { activeKeys, activeMix } = useKeyboardDrive({
    isTabActive: isManualControlActive,
    isArmed,
    speedLimit: driveSpeed,
    steeringLimit: STEERING_LIMIT_DEG,
    onDriveIntent: sendDriveCommand,
    onLogEvent: addEvent,
  });

  const { keyboardActions } = useKeyboardArm({
    isTabActive: isManualControlActive,
    isArmed,
    onSendArmCommand: sendArmCommand,
    onLogEvent: addEvent,
  });

  const [perfHistory, setPerfHistory] = useState<{
    leftPct: number[];
    rightPct: number[];
    steerAbs: number[];
    armPct: number[];
  }>(() => ({
    leftPct: Array(16).fill(0),
    rightPct: Array(16).fill(0),
    steerAbs: Array(16).fill(0),
    armPct: Array(16).fill(0),
  }));

  const sampleRef = useRef({ leftPct: 0, rightPct: 0, steerAbs: 0, armPct: 0 });

  useEffect(() => {
    const intent: DriveIntent = activeMix
      ? activeMix.label === "STOP"
        ? "STOP"
        : activeMix.linearThrottle > 0
        ? "FORWARD"
        : activeMix.linearThrottle < 0
        ? "REVERSE"
        : activeMix.angularThrottle < 0
        ? "LEFT"
        : activeMix.angularThrottle > 0
        ? "RIGHT"
        : "STOP"
      : "STOP";
    const powers = computeSidePowers(
      intent,
      activeMix?.linearThrottle ?? 0,
      activeMix?.angularThrottle ?? 0
    );
    const activeArmCount = (["a1", "a2", "a3"] as const).filter(
      (k) => keyboardActions[k] !== "STOP"
    ).length;

    sampleRef.current = {
      leftPct: Math.round(Math.abs(powers.left) * 100),
      rightPct: Math.round(Math.abs(powers.right) * 100),
      steerAbs: Math.abs(activeMix?.steeringAngleDeg ?? 0),
      armPct: Math.round((activeArmCount / 3) * 100),
    };
  }, [activeMix, keyboardActions]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const s = sampleRef.current;
      setPerfHistory((prev) => ({
        leftPct: [...prev.leftPct.slice(-(MAX_HISTORY_POINTS - 1)), s.leftPct],
        rightPct: [...prev.rightPct.slice(-(MAX_HISTORY_POINTS - 1)), s.rightPct],
        steerAbs: [...prev.steerAbs.slice(-(MAX_HISTORY_POINTS - 1)), s.steerAbs],
        armPct: [...prev.armPct.slice(-(MAX_HISTORY_POINTS - 1)), s.armPct],
      }));
    }, 650);
    return () => window.clearInterval(timer);
  }, []);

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
          operationMode={operationMode}
          latencyMs={latencyMs}
          onToggleOperationMode={setOperationMode}
          onArm={armRover}
          onDisarm={disarmRover}
          onClearFault={clearFault}
          onStop={() => {
            void sendDriveCommand("STOP", 0);
            // "operator_stop": the gateway sends one STOP that also clears the
            // Mega's power latch (window-blur all-stops never clear it).
            void sendArmCommand([
              { actuator_id: "a1", target_value: 0, unit: "operator_stop" },
              { actuator_id: "a2", target_value: 0, unit: "operator_stop" },
              { actuator_id: "a3", target_value: 0, unit: "operator_stop" },
            ]);
          }}
        />
        <MissionStrip
          mission={mission}
          confirmedMode={confirmedMode}
          onMissionCommand={(cmd, round) => void sendMissionCommand(cmd, round)}
        />
        {isAutonomyLocked && (
          <div className="cs-safety-banner cs-banner-autonomy" role="status">
            AUTONOMY ACTIVE — HANDS-FREE LOCK ENGAGED (MANUAL DRIVE &amp; ARM CONTROLS DISABLED)
          </div>
        )}
        {!isAutonomyLocked && !isWindowFocused && (
          <div className="cs-safety-banner cs-banner-focus" role="status">
            WINDOW UNFOCUSED — CONTROLS PAUSED (CLICK WINDOW TO RESUME KEYBOARD DRIVE)
          </div>
        )}
      </div>

      {/* PANEL 2 (LEFT) & PANEL 3 (RIGHT) */}
      <main className="workspaces-container four-panel-middle">
        <div className="cs-drop-panel drop-2 panel-fill">
          <LocomotionControl
            activeKeys={activeKeys}
            activeMix={activeMix}
            isArmed={isArmed && !isAutonomyLocked}
            esp32LocomotionStatus={esp32LocomotionStatus}
            speedLimit={driveSpeed}
            onChangeSpeedLimit={setDriveSpeed}
            steeringAngleLimit={STEERING_LIMIT_DEG}
            steerCommandedDeg={steerCommandedDeg}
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
            isArmed={isArmed && !isAutonomyLocked}
            esp32ArmStatus={esp32ArmStatus}
            activeFault={activeFault}
            keyboardActions={keyboardActions}
            onSendArmCommand={sendArmCommand}
          />
        </div>
      </main>

      {/* PANEL 4: BOTTOM FULL-WIDTH LOGS + PERFORMANCE GRAPHS */}
      <section className="cs-drop-panel drop-4 bottom-logs-slot" aria-label="System Logs and Performance">
        <div className="bottom-panel-split">
          <EventLog events={events} onClear={clearEvents} />
          <div className="bottom-charts-col">
            <TelemetryChart
              title="DRIVE OUTPUT"
              unit="%"
              minY={0}
              maxY={100}
              height={66}
              series={[
                { label: "L", data: perfHistory.leftPct, color: "#22c55e" },
                { label: "R", data: perfHistory.rightPct, color: "#ffffff" },
              ]}
            />
            <TelemetryChart
              title="STEER & ARM LOAD"
              unit=""
              minY={0}
              maxY={100}
              height={66}
              series={[
                { label: "ARM%", data: perfHistory.armPct, color: "#ffffff" },
                { label: "STEER°", data: perfHistory.steerAbs, color: "#a1a1aa" },
              ]}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

export default App;
