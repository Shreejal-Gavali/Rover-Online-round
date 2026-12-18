import React from 'react'
import type { GroundStationState } from '../services/rovertelemetry'
import type { GsTelemetryHistory } from '../hooks/useTelemetryHistory'
import { TelemetryChart } from './TelemetryChart'

interface HostNetworkTabProps {
  state: GroundStationState
  history: GsTelemetryHistory
}

function formatUptime(sec?: number): string {
  if (typeof sec !== 'number' || Number.isNaN(sec)) return '—'
  const s = Math.floor(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rem = s % 60
  return `${h}h ${m}m ${rem}s`
}

export const HostNetworkTab: React.FC<HostNetworkTabProps> = ({ state, history }) => {
  const {
    pi5Status,
    pi5Metrics,
    telemetryAgeSeconds,
    backendWsStatus,
    locomotionStatus,
    armStatus,
    systemMode,
    hardwareDriveAuthorized,
    httpBaseUrl,
    wsUrl,
  } = state

  const cpuUsage = pi5Metrics?.cpu_usage_percent ?? 0
  const ramPct = pi5Metrics?.ram_percent ?? 0
  const diskPct = pi5Metrics?.disk_percent ?? 0

  return (
    <>
      <section className="gs-panel">
        <div className="gs-section-head">
          <h2>Raspberry Pi 5</h2>
          <span className={`gs-status-badge ${pi5Status === 'CONNECTED' ? 'active' : 'muted'}`}>
            <span className={`gs-dot ${pi5Status === 'CONNECTED' ? 'inverted' : 'off'}`} />
            {pi5Status}
          </span>
        </div>

        <div className="gs-grid-4">
          <div className="gs-panel-inset">
            <p className="gs-eyebrow">CPU TEMP</p>
            <div className="gs-metric-big" style={{ marginTop: 8 }}>
              {typeof pi5Metrics?.cpu_temp_c === 'number' ? `${pi5Metrics.cpu_temp_c.toFixed(1)} °C` : '—'}
            </div>
          </div>

          <div className="gs-panel-inset">
            <p className="gs-eyebrow">CPU LOAD</p>
            <div className="gs-metric-big" style={{ marginTop: 8 }}>
              {typeof pi5Metrics?.cpu_usage_percent === 'number' ? `${cpuUsage.toFixed(1)}%` : '—'}
            </div>
            <div className="gs-bar-track">
              <div className="gs-bar-fill" style={{ width: `${Math.min(100, Math.max(0, cpuUsage))}%` }} />
            </div>
          </div>

          <div className="gs-panel-inset">
            <p className="gs-eyebrow">MEMORY</p>
            <div className="gs-metric-big" style={{ marginTop: 8 }}>
              {typeof pi5Metrics?.ram_used_mb === 'number' && typeof pi5Metrics?.ram_total_mb === 'number'
                ? `${Math.round(pi5Metrics.ram_used_mb)} / ${Math.round(pi5Metrics.ram_total_mb)} MB`
                : '—'}
            </div>
            <div className="gs-bar-track">
              <div className="gs-bar-fill dim" style={{ width: `${Math.min(100, Math.max(0, ramPct))}%` }} />
            </div>
            <div className="gs-metric-sub">
              {typeof pi5Metrics?.ram_percent === 'number' ? `${ramPct.toFixed(1)}%` : '—'}
            </div>
          </div>

          <div className="gs-panel-inset">
            <p className="gs-eyebrow">DISK</p>
            <div className="gs-metric-big" style={{ marginTop: 8 }}>
              {typeof pi5Metrics?.disk_used_gb === 'number' && typeof pi5Metrics?.disk_total_gb === 'number'
                ? `${pi5Metrics.disk_used_gb.toFixed(1)} / ${pi5Metrics.disk_total_gb.toFixed(1)} GB`
                : '—'}
            </div>
            <div className="gs-bar-track">
              <div className="gs-bar-fill dim" style={{ width: `${Math.min(100, Math.max(0, diskPct))}%` }} />
            </div>
            <div className="gs-metric-sub">
              {typeof pi5Metrics?.disk_free_gb === 'number' ? `${pi5Metrics.disk_free_gb.toFixed(1)} GB free` : '—'}
            </div>
          </div>
        </div>

        <div className="gs-grid-3" style={{ marginTop: 14 }}>
          <div className="gs-panel-inset">
            <div className="gs-kv-row">
              <span className="gs-kv-label">Uptime</span>
              <span className="gs-kv-val">{formatUptime(pi5Metrics?.uptime_seconds)}</span>
            </div>
          </div>
          <div className="gs-panel-inset">
            <div className="gs-kv-row">
              <span className="gs-kv-label">Health</span>
              <span className="gs-kv-val">{pi5Metrics?.software_health ?? '—'}</span>
            </div>
          </div>
          <div className="gs-panel-inset">
            <div className="gs-kv-row">
              <span className="gs-kv-label">Age</span>
              <span className="gs-kv-val">
                {typeof telemetryAgeSeconds === 'number' ? `${telemetryAgeSeconds.toFixed(2)} s` : '—'}
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="gs-panel">
        <div className="gs-section-head">
          <h3>Raspberry Pi 5 Health Graphs</h3>
          <span className="gs-meta-tag">LIVE METRIC TRENDS</span>
        </div>

        <div className="gs-grid-3">
          <TelemetryChart
            title="CPU TEMPERATURE"
            subtitle="Thermal Zone 0"
            unit="°C"
            minY={20}
            maxY={95}
            threshold={{ value: 75, label: '75°C WARN' }}
            series={[{ label: 'TEMP', data: history.cpuTemp, color: '#ffffff' }]}
          />
          <TelemetryChart
            title="CPU UTILIZATION"
            subtitle="/proc/stat usage"
            unit="%"
            minY={0}
            maxY={100}
            series={[{ label: 'CPU', data: history.cpuUsage, color: '#ffffff' }]}
          />
          <TelemetryChart
            title="MEMORY (RAM)"
            subtitle="System RAM utilization"
            unit="%"
            minY={0}
            maxY={100}
            series={[{ label: 'RAM', data: history.ramPct, color: '#d4d4d8' }]}
          />
        </div>
      </section>

      <section className="gs-panel">
        <div className="gs-section-head">
          <h3>Network Links</h3>
          <span className="gs-meta-tag">Rover-Control</span>
        </div>

        <div className="gs-table-wrap">
          <table className="gs-table">
            <thead>
              <tr>
                <th>Node</th>
                <th>Endpoint</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Ground Station</strong></td>
                <td className="gs-mono">{wsUrl}</td>
                <td className="gs-mono">{backendWsStatus}</td>
              </tr>
              <tr>
                <td><strong>Backend</strong></td>
                <td className="gs-mono">{httpBaseUrl} · {systemMode} · Auth {hardwareDriveAuthorized ? 'ON' : 'OFF'}</td>
                <td className="gs-mono">{backendWsStatus}</td>
              </tr>
              <tr>
                <td><strong>Raspberry Pi 5</strong></td>
                <td className="gs-mono">10.42.0.1 · /ws/rover</td>
                <td className="gs-mono">{pi5Status}</td>
              </tr>
              <tr>
                <td><strong>D-Link DAP-2610 AP</strong></td>
                <td className="gs-mono">10.42.0.2 · IEEE 802.11 Bridge</td>
                <td className="gs-mono">{pi5Status === 'CONNECTED' ? 'ACTIVE' : 'STANDBY'}</td>
              </tr>
              <tr>
                <td><strong>Arduino Mega • Drive</strong></td>
                <td className="gs-mono">USB Serial : 115200 (/dev/ttyACM*)</td>
                <td className="gs-mono">{locomotionStatus}</td>
              </tr>
              <tr>
                <td><strong>Arduino Mega • Arm</strong></td>
                <td className="gs-mono">USB Serial : 115200 (/dev/ttyACM*)</td>
                <td className="gs-mono">{armStatus}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
