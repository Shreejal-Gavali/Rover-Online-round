import { useState } from 'react'
import './App.css'
import { useGroundStationTelemetry } from './services/rovertelemetry'
import { OverviewTab } from './components/OverviewTab'
import { LocomotionTab } from './components/LocomotionTab'
import { ArmTab } from './components/ArmTab'
import { HostNetworkTab } from './components/HostNetworkTab'
import { LogsTab } from './components/LogsTab'

type TabId = 'overview' | 'locomotion' | 'arm' | 'host' | 'logs'

function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview')
  const state = useGroundStationTelemetry()

  const lastUpdateLabel = state.lastMessageTime
    ? new Date(state.lastMessageTime).toLocaleTimeString()
    : 'AWAITING DATA'

  const onlineNodesCount = [
    state.pi5Status === 'CONNECTED',
    state.locomotionStatus === 'CONNECTED',
    state.armStatus === 'CONNECTED',
  ].filter(Boolean).length

  const tabs: Array<{ id: TabId; label: string; badge: string }> = [
    { id: 'overview', label: 'OVERVIEW', badge: `${onlineNodesCount}/3 LIVE` },
    {
      id: 'locomotion',
      label: 'LOCOMOTION (6-WHEEL)',
      badge: state.commandedDrive.active ? state.commandedDrive.intent : state.locomotionStatus,
    },
    {
      id: 'arm',
      label: 'ROBOTIC ARM (3 ACTUATORS)',
      badge:
        state.commandedArm.a1.active ||
        state.commandedArm.a2.active ||
        state.commandedArm.a3.active
          ? 'ACTIVE'
          : state.armStatus,
    },
    {
      id: 'host',
      label: 'PI 5 & NETWORK',
      badge:
        typeof state.pi5Metrics?.cpu_temp_c === 'number'
          ? `${state.pi5Metrics.cpu_temp_c.toFixed(0)}°C`
          : state.pi5Status,
    },
    {
      id: 'logs',
      label: 'LOGS & COMMANDS',
      badge: `${state.commandHistory.length}`,
    },
  ]

  return (
    <div className="gs-shell">
      {/* Persistent Top Status Header */}
      <header className="gs-topbar">
        <div className="gs-brand">
          <div className="gs-brand-mark">GS</div>
          <div>
            <h1>ROVER GROUND STATION</h1>
            <p>MONITORING INTERFACE • READ-ONLY TELEMETRY (ZERO ACTUATION)</p>
          </div>
        </div>

        <div className="gs-topbar-pills">
          <span className={`gs-pill ${state.backendWsStatus === 'CONNECTED' ? 'solid' : 'muted'}`}>
            <span className={`gs-dot ${state.backendWsStatus === 'CONNECTED' ? 'inverted' : 'off'}`} />
            BACKEND: {state.backendWsStatus}
          </span>

          <span className={`gs-pill ${state.pi5Status === 'CONNECTED' ? '' : 'muted'}`}>
            <span className={`gs-dot ${state.pi5Status === 'CONNECTED' ? 'on' : state.pi5Status === 'STALE' ? 'stale' : 'off'}`} />
            PI 5: {state.pi5Status}
          </span>

          <span className={`gs-pill ${state.armingState === 'ARMED' ? 'solid' : ''}`}>
            ARMING: {state.armingState}
          </span>

          <span className="gs-pill">
            MODE: {state.systemMode}
          </span>

          <span className="gs-pill muted">
            SYNC: {lastUpdateLabel}
          </span>
        </div>
      </header>

      {/* Systematic Tab Navigation */}
      <div className="gs-tabbar-wrap">
        <nav className="gs-tabbar" aria-label="Ground Station Monitoring Tabs">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`gs-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <span>{tab.label}</span>
              <span className="gs-tab-badge">{tab.badge}</span>
            </button>
          ))}
        </nav>
      </div>

      {/* Active Tab Content */}
      <main className="gs-main">
        {state.activeFault && (
          <div className="gs-banner" style={{ borderColor: '#ffffff', color: '#ffffff' }}>
            <strong>ACTIVE SAFETY FAULT: {state.activeFault}</strong>
            <span className="gs-mono">FAULT CLEARING MUST BE PERFORMED FROM CONTROL STATION</span>
          </div>
        )}

        {activeTab === 'overview' && <OverviewTab state={state} onSelectTab={setActiveTab} />}
        {activeTab === 'locomotion' && <LocomotionTab state={state} />}
        {activeTab === 'arm' && <ArmTab state={state} />}
        {activeTab === 'host' && <HostNetworkTab state={state} />}
        {activeTab === 'logs' && <LogsTab state={state} />}

        <section className="gs-banner">
          <div>
            <strong style={{ color: '#ffffff' }}>GROUND STATION / MONITORING ONLY</strong>
            <span style={{ marginLeft: 10 }}>
              All rover driving, arm actuation, arming/disarming, and video integration live exclusively in Control Station (CS).
            </span>
          </div>
          <span className="gs-mono">{state.wsUrl}</span>
        </section>
      </main>

      <footer className="gs-footer">
        <span>ROVER GROUND STATION (GS) • MONOCHROME TELEMETRY CONSOLE</span>
        <span>BACKEND: {state.httpBaseUrl} • SOURCE: {state.dataSource.toUpperCase()}</span>
      </footer>
    </div>
  )
}

export default App
