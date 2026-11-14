import "./App.css";
import { useConnectionAndLogService } from "./services/rovertelemetry";
import { useKeyboardDrive } from "./hooks/useKeyboardDrive";
import { Header } from "./components/common/Header";
import { StatusBadge } from "./components/common/StatusBadge";
import { LocomotionControl } from "./components/driving/LocomotionControl";
import { ArmControl } from "./components/arm/ArmControl";
import { EventLog } from "./components/diagnostics/EventLog";

function App() {
  const {
    pi5GatewayStatus,
    esp32ArmStatus,
    esp32LocomotionStatus,
    overallStatus,
    events,
    addEvent,
    clearEvents,
  } = useConnectionAndLogService();

  const { activeKeys } = useKeyboardDrive({
    isTabActive: true,
    onLogEvent: addEvent,
  });

  return (
    <div className="app-shell">
      {/* 1. Compact Header */}
      <Header overallStatus={overallStatus} />

      {/* 2. Small Connectivity Section */}
      <section className="connectivity-section" aria-label="Device Connectivity">
        <div className="connectivity-grid">
          <div className="connectivity-card">
            <div className="connectivity-card-header">
              <span className="connectivity-card-title">Raspberry Pi 5 Gateway</span>
              <StatusBadge status={pi5GatewayStatus} />
            </div>
            <span className="connectivity-card-detail">Direct Link &bull; WebSocket / HTTP</span>
          </div>

          <div className="connectivity-card">
            <div className="connectivity-card-header">
              <span className="connectivity-card-title">ESP32 Arm</span>
              <StatusBadge status={esp32ArmStatus} />
            </div>
            <span className="connectivity-card-detail">USB Serial Link via Gateway &bull; Independent Link</span>
          </div>

          <div className="connectivity-card">
            <div className="connectivity-card-header">
              <span className="connectivity-card-title">ESP32 Locomotion</span>
              <StatusBadge status={esp32LocomotionStatus} />
            </div>
            <span className="connectivity-card-detail">USB Serial Link via Gateway &bull; Independent Link</span>
          </div>
        </div>
      </section>

      {/* 3. Two Permanently Visible Side-by-Side Workspaces */}
      <main className="workspaces-container">
        <LocomotionControl activeKeys={activeKeys} />
        <ArmControl />
      </main>

      {/* 4. System Logs Section */}
      <section className="system-logs-section" aria-label="System Logs">
        <EventLog events={events} onClear={clearEvents} />
      </section>
    </div>
  );
}

export default App;
