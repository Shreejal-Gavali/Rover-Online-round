import React from 'react'
import type { GroundStationState, LinkStatus } from '../services/rovertelemetry'
import type { GsTelemetryHistory } from '../hooks/useTelemetryHistory'
import { TelemetryChart } from './TelemetryChart'
import { CameraFeedPanel } from './CameraFeedPanel'
import { STEER_CORNERS, formatSteerDeg } from '../services/steerCommanded'

interface OverviewTabProps {
  state: GroundStationState
  history: GsTelemetryHistory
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

export const OverviewTab: React.FC<OverviewTabProps> = ({ state, history, onSelectTab }) => {
  const {
    pi5Status,
    locomotionStatus,
    armStatus,
    armingState,
    systemMode,
    hardwareDriveAuthorized,
    activeFault,
    modeContext,
    pi5Metrics,
    telemetryAgeSeconds,
    locomotionHeartbeatSeq,
    armHeartbeatSeq,
    commandedDrive,
    steerCommandedDeg,
    commandedArm,
    commandHistory,
    events,
  } = state

  const isAutonomyActive =
    Boolean(modeContext?.autonomy_active) ||
    modeContext?.selected_mode === 'autonomous' ||
    modeContext?.confirmed_mode === 'autonomous'

  const controlModeLabel = isAutonomyActive ? 'AUTONOMY' : 'CONTROLLED'
  const confirmedModeDetail = modeContext?.confirmed_mode
    ? modeContext.confirmed_mode.toUpperCase()
    : 'STANDBY'

  return (
    <>
      {/* HERO ROW: Full-Width Live Camera Feed Above + 4 Status Cards Below */}
      <section className="gs-overview-hero">
        <CameraFeedPanel pi5Status={pi5Status} />

        <div className="gs-hero-stats">
          <div className="gs-panel">
            <p className="gs-eyebrow">ARMING</p>
            <div className="gs-metric-big" style={{ marginTop: 6 }}>{armingState}</div>
            <div className="gs-metric-sub">{activeFault ?? 'Nominal'}</div>
          </div>

          <div className="gs-panel">
            <p className="gs-eyebrow">MODE</p>
            <div className="gs-metric-big" style={{ marginTop: 6 }}>{systemMode}</div>
            <div className="gs-metric-sub">
              Drive Auth: {hardwareDriveAuthorized ? 'ON' : 'OFF'}
            </div>
          </div>

          <div className={`gs-panel ${isAutonomyActive ? 'gs-card-autonomy' : ''}`}>
            <p className="gs-eyebrow">CONTROL</p>
            <div className="gs-metric-big" style={{ marginTop: 6, fontSize: 18 }}>{controlModeLabel}</div>
            <div className="gs-metric-sub">
              {isAutonomyActive ? 'Hands-Free Active' : confirmedModeDetail} • Steer cmd:{' '}
              {STEER_CORNERS.map((c, i) => `${c} ${formatSteerDeg(steerCommandedDeg, i)}`).join(' ')}
            </div>
          </div>

          <div className="gs-panel">
            <p className="gs-eyebrow">PI 5 HOST</p>
            <div className="gs-metric-big" style={{ marginTop: 6 }}>
              {typeof pi5Metrics?.cpu_temp_c === 'number' ? `${pi5Metrics.cpu_temp_c.toFixed(1)} °C` : '—'}
            </div>
            <div className="gs-metric-sub">
              CPU {typeof pi5Metrics?.cpu_usage_percent === 'number' ? `${pi5Metrics.cpu_usage_percent.toFixed(1)}%` : '—'} • RAM {typeof pi5Metrics?.ram_percent === 'number' ? `${pi5Metrics.ram_percent.toFixed(0)}%` : '—'}
            </div>
          </div>
        </div>
      </section>

      <section className="gs-panel">
        <div className="gs-section-head">
          <h2>System Nodes</h2>
        </div>

        <div className="gs-grid-3">
          <div className="gs-panel-inset">
            <div className="gs-card-head">
              <span className="gs-card-title">Raspberry Pi 5</span>
              <span className={`gs-status-badge ${pi5Status === 'CONNECTED' ? 'active' : 'muted'}`}>
                <span className={`gs-dot ${pi5Status === 'CONNECTED' ? 'inverted' : linkDotClass(pi5Status)}`} />
                {pi5Status}
              </span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Endpoint</span>
              <span className="gs-kv-val">10.42.0.1</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Age</span>
              <span className="gs-kv-val">
                {typeof telemetryAgeSeconds === 'number' ? `${telemetryAgeSeconds.toFixed(1)} s` : '—'}
              </span>
            </div>
          </div>

          <div className="gs-panel-inset">
            <div className="gs-card-head">
              <span className="gs-card-title">Arduino Mega • Drive</span>
              <span className={`gs-status-badge ${locomotionStatus === 'CONNECTED' ? 'active' : 'muted'}`}>
                <span className={`gs-dot ${locomotionStatus === 'CONNECTED' ? 'inverted' : linkDotClass(locomotionStatus)}`} />
                {locomotionStatus}
              </span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Endpoint</span>
              <span className="gs-kv-val">USB Serial : 115200</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Seq</span>
              <span className="gs-kv-val">{locomotionHeartbeatSeq ?? '—'}</span>
            </div>
          </div>

          <div className="gs-panel-inset">
            <div className="gs-card-head">
              <span className="gs-card-title">Arduino Mega • Arm</span>
              <span className={`gs-status-badge ${armStatus === 'CONNECTED' ? 'active' : 'muted'}`}>
                <span className={`gs-dot ${armStatus === 'CONNECTED' ? 'inverted' : linkDotClass(armStatus)}`} />
                {armStatus}
              </span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Endpoint</span>
              <span className="gs-kv-val">USB Serial : 115200</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Seq</span>
              <span className="gs-kv-val">{armHeartbeatSeq ?? '—'}</span>
            </div>
          </div>
        </div>
      </section>

      <section className="gs-grid-2">
        <div className="gs-panel">
          <div className="gs-section-head">
            <h3>Locomotion</h3>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('locomotion')}>
              OPEN
            </button>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">Command</span>
            <span className="gs-kv-val">{commandedDrive.label}</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">Left (FL / ML / RL)</span>
            <span className="gs-kv-val">{commandedDrive.leftPercent}% ({commandedDrive.leftPwm})</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">Right (FR / MR / RR)</span>
            <span className="gs-kv-val">{commandedDrive.rightPercent}% ({commandedDrive.rightPwm})</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">Steering (commanded)</span>
            <span className="gs-kv-val">
              {STEER_CORNERS.map((c, i) => `${c} ${formatSteerDeg(steerCommandedDeg, i)}`).join(' • ')}
            </span>
          </div>
        </div>

        <div className="gs-panel">
          <div className="gs-section-head">
            <h3>Robotic Arm</h3>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('arm')}>
              OPEN
            </button>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">A1 • Base</span>
            <span className="gs-kv-val">{commandedArm.a1.action}</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">A2 • Elbow</span>
            <span className="gs-kv-val">{commandedArm.a2.action}</span>
          </div>
          <div className="gs-kv-row">
            <span className="gs-kv-label">A3 • Bucket</span>
            <span className="gs-kv-val">{commandedArm.a3.action}</span>
          </div>
        </div>
      </section>

      <section className="gs-grid-2">
        <div className="gs-panel">
          <div className="gs-section-head">
            <h3>Recent Commands ({commandHistory.length})</h3>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('logs')}>
              ALL
            </button>
          </div>
          {commandHistory.length === 0 ? (
            <p className="gs-metric-sub">No commands.</p>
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
            <h3>Events ({events.length})</h3>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('logs')}>
              ALL
            </button>
          </div>
          {events.length === 0 ? (
            <p className="gs-metric-sub">No events.</p>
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
      <section className="gs-grid-2">
        <div className="gs-panel">
          <div className="gs-section-head">
            <h3>Overall Drive Performance</h3>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('locomotion')}>
              LOCOMOTION
            </button>
          </div>
          <TelemetryChart
            title="WHEEL BANK POWER (LEFT vs RIGHT)"
            unit="%"
            minY={0}
            maxY={100}
            height={120}
            series={[
              { label: 'LEFT', data: history.leftPct, color: '#ffffff' },
              { label: 'RIGHT', data: history.rightPct, color: '#a1a1aa', dashed: true },
            ]}
          />
        </div>

        <div className="gs-panel">
          <div className="gs-section-head">
            <h3>System &amp; Arm Load</h3>
            <button type="button" className="gs-filter-btn" onClick={() => onSelectTab('host')}>
              PI 5 HEALTH
            </button>
          </div>
          <TelemetryChart
            title="CPU LOAD & ARM ACTUATION"
            unit="%"
            minY={0}
            maxY={100}
            height={120}
            series={[
              { label: 'PI CPU', data: history.cpuUsage, color: '#ffffff' },
              { label: 'ARM', data: history.armPct, color: '#a1a1aa', dashed: true },
            ]}
          />
        </div>
      </section>
    </>
  )
}
