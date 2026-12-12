import React, { useState } from 'react'
import type { GroundStationState, MonitorEvent } from '../services/rovertelemetry'

interface LogsTabProps {
  state: GroundStationState
}

function fmtTime(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString()
}

export const LogsTab: React.FC<LogsTabProps> = ({ state }) => {
  const { commandHistory, events, clearEvents } = state
  const [sourceFilter, setSourceFilter] = useState<'ALL' | MonitorEvent['source']>('ALL')
  const [cmdFilter, setCmdFilter] = useState<'ALL' | 'drive' | 'arm'>('ALL')

  const filteredEvents =
    sourceFilter === 'ALL' ? events : events.filter((e) => e.source === sourceFilter)

  const filteredCommands =
    cmdFilter === 'ALL'
      ? commandHistory
      : commandHistory.filter((c) => c.target_subsystem === cmdFilter)

  return (
    <>
      <section className="gs-panel">
        <div className="gs-section-head">
          <h3>Command History ({filteredCommands.length})</h3>
          <div className="gs-filter-group">
            {(['ALL', 'drive', 'arm'] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={`gs-filter-btn ${cmdFilter === f ? 'active' : ''}`}
                onClick={() => setCmdFilter(f)}
              >
                {f.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {filteredCommands.length === 0 ? (
          <p className="gs-metric-sub">No commands.</p>
        ) : (
          <div className="gs-table-wrap">
            <table className="gs-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Target</th>
                  <th>Payload</th>
                  <th>State</th>
                  <th>Latency</th>
                </tr>
              </thead>
              <tbody>
                {filteredCommands.map((cmd) => (
                  <tr key={cmd.cmd_id}>
                    <td className="gs-mono">{fmtTime(cmd.created_at)}</td>
                    <td className="gs-mono">{cmd.target_subsystem.toUpperCase()}</td>
                    <td className="gs-mono" style={{ maxWidth: 380, wordBreak: 'break-word' }}>
                      {cmd.payload_text}
                    </td>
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
      </section>

      <section className="gs-panel">
        <div className="gs-section-head">
          <h3>System Events ({filteredEvents.length})</h3>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="gs-filter-group">
              {(['ALL', 'SAFETY', 'LOCOMOTION', 'ARM', 'PI5_GATEWAY', 'BACKEND_WS'] as const).map(
                (src) => (
                  <button
                    key={src}
                    type="button"
                    className={`gs-filter-btn ${sourceFilter === src ? 'active' : ''}`}
                    onClick={() => setSourceFilter(src)}
                  >
                    {src}
                  </button>
                ),
              )}
            </div>
            <button type="button" className="gs-filter-btn" onClick={clearEvents}>
              CLEAR
            </button>
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <p className="gs-metric-sub">No events.</p>
        ) : (
          <div className="gs-table-wrap">
            <table className="gs-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Level</th>
                  <th>Source</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {filteredEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="gs-mono">{fmtTime(ev.timestamp)}</td>
                    <td className="gs-mono">{ev.severity}</td>
                    <td className="gs-mono">{ev.source}</td>
                    <td>{ev.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
