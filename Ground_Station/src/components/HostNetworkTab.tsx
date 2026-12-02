import React from 'react'
import type { GroundStationState } from '../services/rovertelemetry'

interface HostNetworkTabProps {
  state: GroundStationState
}

function formatUptime(sec?: number): string {
  if (typeof sec !== 'number' || Number.isNaN(sec)) return '—'
  const s = Math.floor(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rem = s % 60
  return `${h}h ${m}m ${rem}s`
}

export const HostNetworkTab: React.FC<HostNetworkTabProps> = ({ state }) => {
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
      {/* 1. Pi 5 System Resource Metrics */}
      <section className="gs-panel">
        <div className="gs-section-head">
          <div>
            <p className="gs-eyebrow">01 / RASPBERRY PI 5 LINUX KERNEL TELEMETRY</p>
            <h2>Host Compute, Memory &amp; Storage</h2>
          </div>
          <span className={`gs-status-badge ${pi5Status === 'CONNECTED' ? 'active' : 'muted'}`}>
            <span className={`gs-dot ${pi5Status === 'CONNECTED' ? 'inverted' : 'off'}`} />
            PI 5 GATEWAY: {pi5Status}
          </span>
        </div>

        <div className="gs-grid-4">
          <div className="gs-panel-inset">
            <p className="gs-eyebrow">CPU TEMPERATURE</p>
            <div className="gs-metric-big" style={{ marginTop: 8 }}>
              {typeof pi5Metrics?.cpu_temp_c === 'number' ? `${pi5Metrics.cpu_temp_c.toFixed(1)} °C` : '—'}
            </div>
            <div className="gs-metric-sub">/sys/class/thermal/thermal_zone0</div>
          </div>

          <div className="gs-panel-inset">
            <p className="gs-eyebrow">CPU UTILIZATION</p>
            <div className="gs-metric-big" style={{ marginTop: 8 }}>
              {typeof pi5Metrics?.cpu_usage_percent === 'number' ? `${cpuUsage.toFixed(1)}%` : '—'}
            </div>
            <div className="gs-bar-track">
              <div className="gs-bar-fill" style={{ width: `${Math.min(100, Math.max(0, cpuUsage))}%` }} />
            </div>
          </div>

          <div className="gs-panel-inset">
            <p className="gs-eyebrow">MEMORY (RAM)</p>
            <div className="gs-metric-big" style={{ marginTop: 8 }}>
              {typeof pi5Metrics?.ram_used_mb === 'number' && typeof pi5Metrics?.ram_total_mb === 'number'
                ? `${Math.round(pi5Metrics.ram_used_mb)} / ${Math.round(pi5Metrics.ram_total_mb)} MB`
                : '—'}
            </div>
            <div className="gs-bar-track">
              <div className="gs-bar-fill dim" style={{ width: `${Math.min(100, Math.max(0, ramPct))}%` }} />
            </div>
            <div className="gs-metric-sub">
              {typeof pi5Metrics?.ram_percent === 'number' ? `${ramPct.toFixed(1)}% used` : '/proc/meminfo'}
            </div>
          </div>

          <div className="gs-panel-inset">
            <p className="gs-eyebrow">DISK STORAGE (/)</p>
            <div className="gs-metric-big" style={{ marginTop: 8 }}>
              {typeof pi5Metrics?.disk_used_gb === 'number' && typeof pi5Metrics?.disk_total_gb === 'number'
                ? `${pi5Metrics.disk_used_gb.toFixed(1)} / ${pi5Metrics.disk_total_gb.toFixed(1)} GB`
                : '—'}
            </div>
            <div className="gs-bar-track">
              <div className="gs-bar-fill dim" style={{ width: `${Math.min(100, Math.max(0, diskPct))}%` }} />
            </div>
            <div className="gs-metric-sub">
              {typeof pi5Metrics?.disk_free_gb === 'number' ? `${pi5Metrics.disk_free_gb.toFixed(1)} GB free` : 'shutil.disk_usage'}
            </div>
          </div>
        </div>

        <div className="gs-grid-3" style={{ marginTop: 14 }}>
          <div className="gs-panel-inset">
            <div className="gs-kv-row">
              <span className="gs-kv-label">Pi 5 Host Uptime</span>
              <span className="gs-kv-val">{formatUptime(pi5Metrics?.uptime_seconds)}</span>
            </div>
          </div>
          <div className="gs-panel-inset">
            <div className="gs-kv-row">
              <span className="gs-kv-label">Gateway Software Health</span>
              <span className="gs-kv-val">{pi5Metrics?.software_health ?? '—'}</span>
            </div>
          </div>
          <div className="gs-panel-inset">
            <div className="gs-kv-row">
              <span className="gs-kv-label">Telemetry Freshness Age</span>
              <span className="gs-kv-val">
                {typeof telemetryAgeSeconds === 'number' ? `${telemetryAgeSeconds.toFixed(2)} s` : '—'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Network & Safety Architecture Map */}
      <section className="gs-panel">
        <div className="gs-section-head">
          <div>
            <p className="gs-eyebrow">02 / NETWORK TOPOLOGY &amp; TRANSPORT LINKS</p>
            <h3>System Communication Matrix</h3>
          </div>
          <span className="gs-meta-tag">SSID: Rover-Control</span>
        </div>

        <div className="gs-table-wrap">
          <table className="gs-table">
            <thead>
              <tr>
                <th>Node</th>
                <th>Role</th>
                <th>Transport / Endpoint</th>
                <th>Link State</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Ground Station UI</strong></td>
                <td>Passive Monitoring Only</td>
                <td className="gs-mono">{wsUrl}</td>
                <td className="gs-mono">{backendWsStatus}</td>
              </tr>
              <tr>
                <td><strong>Windows Backend</strong></td>
                <td>FastAPI State, Safety &amp; SQLite</td>
                <td className="gs-mono">{httpBaseUrl} (Mode: {systemMode} • Auth: {String(hardwareDriveAuthorized)})</td>
                <td className="gs-mono">{backendWsStatus}</td>
              </tr>
              <tr>
                <td><strong>Raspberry Pi 5 Gateway</strong></td>
                <td>Wi-Fi AP (10.42.0.1) &amp; UDP Bridge</td>
                <td className="gs-mono">/ws/rover (Ubuntu 24.04)</td>
                <td className="gs-mono">{pi5Status}</td>
              </tr>
              <tr>
                <td><strong>ESP32 Locomotion</strong></td>
                <td>6-Motor Differential Drive</td>
                <td className="gs-mono">10.42.0.122 : UDP 4210</td>
                <td className="gs-mono">{locomotionStatus}</td>
              </tr>
              <tr>
                <td><strong>ESP32 Arm</strong></td>
                <td>3-Actuator Linear Arm</td>
                <td className="gs-mono">10.42.0.x (DHCP) : UDP 4211</td>
                <td className="gs-mono">{armStatus}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
