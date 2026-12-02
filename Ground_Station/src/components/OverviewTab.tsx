import React from 'react'
import type { GroundStationState, LinkStatus } from '../services/rovertelemetry'

interface OverviewTabProps {
  state: GroundStationState
  onSelectTab: (tab: 'overview' | 'locomotion' | 'arm' | 'host' | 'logs') => void
}

function linkDotClass(status: LinkStatus): string {
  if (status === 'CONNECTED') return 'on'
  if (status === 'STALE' || status === 'CONNECTING' || status === 'RECONNECTING') return 'stale'
  return 'off'
}

function fmtTime(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString()
}

export const OverviewTab: React.FC<OverviewTabProps> = ({ state, onSelectTab }) => {
  const {
    pi5Status,
    locomotionStatus,
    armStatus,
    armingState,
    systemMode,
    hardwareDriveAuthorized,
    activeFault,
    modeContext,
    dataSource,
    pi5Metrics,
    telemetryAgeSeconds,
    locomotionHeartbeatSeq,
    armHeartbeatSeq,
    commandedDrive,
    commandedArm,
    commandHistory,
    events,
  } = state

  const selectedMode = modeContext?.selected_mode
    ? modeContext.selected_mode.toUpperCase()
    : 'NOT REPORTED'
  const confirmedMode = modeContext?.confirmed_mode
    ? modeContext.confirmed_mode.toUpperCase()
    : 'NOT CONFIRMED'

  return (
    <>
      {/* 1. Device Link Cards (3 Active Hardware Nodes — No Video, No Data Logger) */}
      <section className="gs-panel">
        <div className="gs-section-head">
          <div>
            <p className="gs-eyebrow">01 / HARDWARE CONNECTIVITY</p>
            <h2>Active System Nodes</h2>
          </div>
          <span className="gs-meta-tag">DATA SOURCE: {dataSource.toUpperCase()}</span>
        </div>

        <div className="gs-grid-3">
          <div className="gs-panel-inset">
            <div className="gs-card-head">
              <span className="gs-card-title">Raspberry Pi 5 Gateway</span>
              <span className={`gs-status-badge ${pi5Status === 'CONNECTED' ? 'active' : 'muted'}`}>
                <span className={`gs-dot ${pi5Status === 'CONNECTED' ? 'inverted' : linkDotClass(pi5Status)}`} />
                {pi5Status}
              </span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Host IP / Role</span>
              <span className="gs-kv-val">10.42.0.1 • AP + Bridge</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Telemetry Age</span>
              <span className="gs-kv-val">
                {typeof telemetryAgeSeconds === 'number' ? `${telemetryAgeSeconds.toFixed(1)} s` : '—'}
              </span>
            </div>
          </div>

          <div className="gs-panel-inset">
            <div className="gs-card-head">
              <span className="gs-card-title">ESP32 Locomotion (6-Wheel)</span>
              <span className={`gs-status-badge ${locomotionStatus === 'CONNECTED' ? 'active' : 'muted'}`}>
                <span className={`gs-dot ${locomotionStatus === 'CONNECTED' ? 'inverted' : linkDotClass(locomotionStatus)}`} />
                {locomotionStatus}
              </span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Endpoint</span>
              <span className="gs-kv-val">10.42.0.122 : UDP 4210</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Heartbeat Seq</span>
              <span className="gs-kv-val">{locomotionHeartbeatSeq ?? '—'}</span>
            </div>
          </div>

          <div className="gs-panel-inset">
            <div className="gs-card-head">
              <span className="gs-card-title">ESP32 Arm (3 Actuators)</span>
              <span className={`gs-status-badge ${armStatus === 'CONNECTED' ? 'active' : 'muted'}`}>
                <span className={`gs-dot ${armStatus === 'CONNECTED' ? 'inverted' : linkDotClass(armStatus)}`} />
                {armStatus}
              </span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Endpoint</span>
              <span className="gs-kv-val">10.42.0.x (DHCP) : UDP 4211</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Heartbeat Seq</span>
              <span className="gs-kv-val">{armHeartbeatSeq ?? '—'}</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Safety & Mode Context */}
      <section className="gs-grid-4">
        <div className="gs-panel">
          <p className="gs-eyebrow">SOFTWARE ARMING</p>
          <div className="gs-metric-big" style={{ marginTop: 8 }}>{armingState}</div>
          <div className="gs-metric-sub">
            {activeFault ? `Fault: ${activeFault}` : 'No latched fault'}
          </div>
        </div>

        <div className="gs-panel">
          <p className="gs-eyebrow">SYSTEM MODE</p>
          <div className="gs-metric-big" style={{ marginTop: 8 }}>{systemMode}</div>
          <div className="gs-metric-sub">
            HW Drive Auth: {hardwareDriveAuthorized ? 'ENABLED' : 'LOCKED'}
          </div>
        </div>

        <div className="gs-panel">
          <p className="gs-eyebrow">CONTROL MODE CONTEXT</p>
          <div className="gs-metric-big" style={{ marginTop: 8, fontSize: 18 }}>{confirmedMode}</div>
          <div className="gs-metric-sub">Selected: {selectedMode}</div>
        </div>

        <div className="gs-panel">
          <p className="gs-eyebrow">PI 5 HOST HEALTH</p>
          <div className="gs-metric-big" style={{ marginTop: 8 }}>
            {typeof pi5Metrics?.cpu_temp_c === 'number' ? `${pi5Metrics.cpu_temp_c.toFixed(1)} °C` : '—'}
          </div>
          <div className="gs-metric-sub">
            CPU {typeof pi5Metrics?.cpu_usage_percent === 'number' ? `${pi5Metrics.cpu_usage_percent.toFixed(1)}%` : '—'} • RAM {typeof pi5Metrics?.ram_percent === 'number' ? `${pi5Metrics.ram_percent.toFixed(0)}%` : '—'}
          </div>
        </div>
      </section>

      {/* 3. Subsystem Live Summaries */}
      <section className="gs-grid-2">
        <div className="gs-panel">
          <div className="gs-section-head">
            <div>
              <p className="gs-eyebrow">SUBSYSTEM 01 • COMMANDED OUTPUT</p>
              <h3>6-Wheel Locomotion Summary</h3>
            </div>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('locomotion')}>
              OPEN TAB →
            </button>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">Active Command</span>
            <span className="gs-kv-val">{commandedDrive.label}</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">Left Side (FL + ML + RL)</span>
            <span className="gs-kv-val">{commandedDrive.leftPercent}% ({commandedDrive.leftPwm} PWM)</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">Right Side (FR + MR + RR)</span>
            <span className="gs-kv-val">{commandedDrive.rightPercent}% ({commandedDrive.rightPwm} PWM)</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">Wheel Speed Sensors</span>
            <span className="gs-kv-val">{Object.keys(state.wheelRpms).length > 0 ? 'LIVE TELEMETRY' : 'NO SENSOR FEEDBACK'}</span>
          </div>
        </div>

        <div className="gs-panel">
          <div className="gs-section-head">
            <div>
              <p className="gs-eyebrow">SUBSYSTEM 02 • COMMANDED OUTPUT</p>
              <h3>Robotic Arm Summary (3 Actuators)</h3>
            </div>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('arm')}>
              OPEN TAB →
            </button>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">A1 • Base Actuator (U/J)</span>
            <span className="gs-kv-val">{commandedArm.a1.action}</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">A2 • Elbow Actuator (I/K)</span>
            <span className="gs-kv-val">{commandedArm.a2.action}</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">A3 • Bucket Actuator (O/L)</span>
            <span className="gs-kv-val">{commandedArm.a3.action}</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">Position / Limit Feedback</span>
            <span className="gs-kv-val">UNCALIBRATED (HOLD-TO-RUN)</span>
          </div>
        </div>
      </section>

      {/* 4. Recent Activity */}
      <section className="gs-grid-2">
        <div className="gs-panel">
          <div className="gs-section-head">
            <div>
              <p className="gs-eyebrow">RECENT DISPATCHES</p>
              <h3>Latest Commands ({commandHistory.length})</h3>
            </div>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('logs')}>
              VIEW ALL →
            </button>
          </div>
          {commandHistory.length === 0 ? (
            <p className="gs-metric-sub">No commands recorded yet in Backend SQLite.</p>
          ) : (
            <div className="gs-table-wrap">
              <table className="gs-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Target</th>
                    <th>State</th>
                    <th>Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {commandHistory.slice(0, 5).map((cmd) => (
                    <tr key={cmd.cmd_id}>
                      <td className="gs-mono">{fmtTime(cmd.created_at)}</td>
                      <td className="gs-mono">{cmd.target_subsystem.toUpperCase()}</td>
                      <td className="gs-mono">{cmd.final_lifecycle_state}</td>
                      <td className="gs-mono">
                        {typeof cmd.round_trip_latency_ms === 'number'
                          ? `${cmd.round_trip_latency_ms.toFixed(1)} ms`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="gs-panel">
          <div className="gs-section-head">
            <div>
              <p className="gs-eyebrow">MONITOR STREAM</p>
              <h3>Recent System Events ({events.length})</h3>
            </div>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('logs')}>
              VIEW ALL →
            </button>
          </div>
          {events.length === 0 ? (
            <p className="gs-metric-sub">Waiting for connection or state transitions.</p>
          ) : (
            <div className="gs-table-wrap">
              <table className="gs-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Source</th>
                    <th>Message</th>
                  </tr>
                </thead>
                <tbody>
                  {events.slice(0, 5).map((ev) => (
                    <tr key={ev.id}>
                      <td className="gs-mono">{fmtTime(ev.timestamp)}</td>
                      <td className="gs-mono">{ev.source}</td>
                      <td>{ev.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </>
  )
}
