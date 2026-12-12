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
    : '—'

  const onlineNodesCount = [
    state.pi5Status === 'CONNECTED',
    state.locomotionStatus === 'CONNECTED',
    state.armStatus === 'CONNECTED',
  ].filter(Boolean).length

  const tabs: Array<{ id: TabId; label: string; badge: string }> = [
    { id: 'overview', label: 'OVERVIEW', badge: `${onlineNodesCount}/3` },
    {
      id: 'locomotion',
      label: 'LOCOMOTION',
      badge: state.commandedDrive.active ? state.commandedDrive.intent : state.locomotionStatus,
    },
    {
      id: 'arm',
      label: 'ARM',
      badge:
        state.commandedArm.a1.active ||
        state.commandedArm.a2.active ||
        state.commandedArm.a3.active
          ? 'ACTIVE'
          : state.armStatus,
    },
    {
      id: 'host',
      label: 'HOST & NETWORK',
      badge:
        typeof state.pi5Metrics?.cpu_temp_c === 'number'
          ? `${state.pi5Metrics.cpu_temp_c.toFixed(0)}°C`
          : state.pi5Status,
    },
    {
      id: 'logs',
      label: 'LOGS',
      badge: `${state.commandHistory.length}`,
    },
  ]

  return (
    <div className="gs-shell">
      <header className="gs-topbar">
        <div className="gs-brand">
          <div className="gs-brand-mark">GS</div>
          <div>
            <h1>ROVER GROUND STATION</h1>
            <p>MONITORING ONLY</p>
          </div>
        </div>

        <div className="gs-topbar-pills">
          <span className={`gs-pill ${state.backendWsStatus === 'CONNECTED' ? 'solid' : 'muted'}`}>
            <span className={`gs-dot ${state.backendWsStatus === 'CONNECTED' ? 'inverted' : 'off'}`} />
            BACKEND {state.backendWsStatus}
          </span>

          <span className={`gs-pill ${state.pi5Status === 'CONNECTED' ? '' : 'muted'}`}>
            <span className={`gs-dot ${state.pi5Status === 'CONNECTED' ? 'on' : state.pi5Status === 'STALE' ? 'stale' : 'off'}`} />
            PI 5 {state.pi5Status}
          </span>

          <span className={`gs-pill ${state.armingState === 'ARMED' ? 'solid' : ''}`}>
            {state.armingState}
          </span>

          <span className="gs-pill">{state.systemMode}</span>

          <span className="gs-pill muted">{lastUpdateLabel}</span>
        </div>
      </header>

      <div className="gs-tabbar-wrap">
        <nav className="gs-tabbar" aria-label="Ground Station Tabs">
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

      <main className="gs-main">
        {state.activeFault && (
          <div className="gs-banner" style={{ borderColor: '#ffffff', color: '#ffffff' }}>
            <strong>SAFETY FAULT: {state.activeFault}</strong>
          </div>
        )}

        {activeTab === 'overview' && <OverviewTab state={state} onSelectTab={setActiveTab} />}
        {activeTab === 'locomotion' && <LocomotionTab state={state} />}
        {activeTab === 'arm' && <ArmTab state={state} />}
        {activeTab === 'host' && <HostNetworkTab state={state} />}
        {activeTab === 'logs' && <LogsTab state={state} />}
      </main>
    </div>
  )
}

export default App
