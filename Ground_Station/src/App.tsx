import { useCallback, useState } from 'react'
import './App.css'
import { useGroundStationTelemetry } from './services/rovertelemetry'
import { useTelemetryHistory } from './hooks/useTelemetryHistory'
import { OverviewTab } from './components/OverviewTab'
import { LocomotionTab } from './components/LocomotionTab'
import { ArmTab } from './components/ArmTab'
import { HostNetworkTab } from './components/HostNetworkTab'
import { LogsTab } from './components/LogsTab'
import { LoadingScreen } from './components/LoadingScreen'
import { MissionTimer } from './components/MissionTimer'

type TabId = 'overview' | 'locomotion' | 'arm' | 'host' | 'logs'

function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview')
  const [bootDone, setBootDone] = useState(false)
  const state = useGroundStationTelemetry()
  const history = useTelemetryHistory(state)

  const handleLoaderComplete = useCallback(() => {
    setBootDone(true)
  }, [])

  const lastUpdateLabel = state.lastMessageTime
    ? new Date(state.lastMessageTime).toLocaleTimeString()
    : '—'

  const isAutonomyActive =
    Boolean(state.modeContext?.autonomy_active) ||
    state.modeContext?.selected_mode === 'autonomous' ||
    state.modeContext?.confirmed_mode === 'autonomous'

  const rttLabel = state.latencyMs !== null ? `RTT ${state.latencyMs} MS` : 'RTT --'

  const onlineNodesCount = [
    state.pi5Status === 'CONNECTED',
    state.locomotionStatus === 'CONNECTED',
    state.armStatus === 'CONNECTED',
  ].filter(Boolean).length

  const shortStatus = (st: typeof state.pi5Status) =>
    st === 'CONNECTED'
      ? 'ON'
      : st === 'STALE'
      ? 'STALE'
      : st === 'CONNECTING'
      ? 'INIT'
      : st === 'RECONNECTING'
      ? 'RETRY'
      : 'OFF'

  const tabs: Array<{ id: TabId; label: string; badge: string }> = [
    { id: 'overview', label: 'OVERVIEW', badge: `${onlineNodesCount}/3` },
    {
      id: 'locomotion',
      label: 'LOCOMOTION',
      badge: state.commandedDrive.active ? state.commandedDrive.intent : shortStatus(state.locomotionStatus),
    },
    {
      id: 'arm',
      label: 'ARM',
      badge:
        state.commandedArm.a1.active ||
        state.commandedArm.a2.active ||
        state.commandedArm.a3.active
          ? 'ACTIVE'
          : shortStatus(state.armStatus),
    },
    {
      id: 'host',
      label: 'HOST & NET',
      badge:
        typeof state.pi5Metrics?.cpu_temp_c === 'number'
          ? `${state.pi5Metrics.cpu_temp_c.toFixed(0)}°C`
          : shortStatus(state.pi5Status),
    },
    {
      id: 'logs',
      label: 'LOGS',
      badge: `${state.commandHistory.length}`,
    },
  ]

  return (
    <div className={`gs-shell ${bootDone ? 'is-revealed' : 'is-waiting'}`}>
      <LoadingScreen onComplete={handleLoaderComplete} />
      <header className="gs-topbar gs-drop-panel gs-drop-1">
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

          <span className={`gs-pill ${isAutonomyActive ? 'autonomy' : ''}`}>
            <span className={`gs-dot ${isAutonomyActive ? 'on' : 'off'}`} />
            {isAutonomyActive ? 'AUTONOMY (HANDS-FREE)' : 'CONTROLLED'}
          </span>

          <span className="gs-pill">{state.systemMode}</span>

          <span className="gs-pill muted">{rttLabel}</span>

          <span className="gs-pill muted">{lastUpdateLabel}</span>
        </div>
      </header>

      <div className="gs-tabbar-wrap gs-drop-panel gs-drop-2">
        <div className="gs-tabbar-inner">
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

          <MissionTimer />
        </div>
      </div>

      <main key={activeTab} className="gs-main">
        {state.activeFault && (
          <div className="gs-banner" style={{ borderColor: '#ffffff', color: '#ffffff' }}>
            <strong>SAFETY FAULT: {state.activeFault}</strong>
          </div>
        )}

        {activeTab === 'overview' && <OverviewTab state={state} history={history} onSelectTab={setActiveTab} />}
        {activeTab === 'locomotion' && <LocomotionTab state={state} history={history} />}
        {activeTab === 'arm' && <ArmTab state={state} history={history} />}
        {activeTab === 'host' && <HostNetworkTab state={state} history={history} />}
        {activeTab === 'logs' && <LogsTab state={state} />}
      </main>
    </div>
  )
}

export default App
